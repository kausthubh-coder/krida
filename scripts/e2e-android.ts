// node scripts/e2e-android.ts [--apk <path>] [--build]
//
// Krida's Android app on an emulator or phone (adb), against the QA app (`npm run qa -- up`). It installs a debug APK
// that opens http://localhost:5551, forwards the QA app's ports to the device, and drives the WebView over Chrome
// DevTools. --build makes that APK first (JDK 17+ and the Android SDK). Checks:
// - insets: the WebView fills the screen and the page keeps clear of the status bar once, not twice (36584e2);
// - Play: the app turns sideways from the press, before any <video> exists, through the wait for the stream (fd10115);
// - Back closes the sheet on top and stays in the player; Back again leaves, and the phone turns upright.
// Screenshots go in .artifacts/android/.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { checks, qaSession, signIn } from "./lib/qa.ts";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
};
const APP_URL = "http://localhost:5551";
const PACKAGE = "tv.krida.app";
const apk = arg("--apk") ?? "android/app/build/outputs/apk/debug/app-debug.apk";
const out = ".artifacts/android";
mkdirSync(out, { recursive: true });

const adb = (...args: string[]) => execFileSync("adb", args, { encoding: "utf8" }).trim();
if (spawnSync("adb", ["get-state"], { encoding: "utf8" }).stdout.trim() !== "device")
  throw new Error("No device: start an emulator or plug in a phone (adb devices lists none)");
if (process.argv.includes("--build")) {
  const r = spawnSync("./gradlew", ["--no-daemon", "assembleDebug", `-PkridaUrl=${APP_URL}`], { cwd: "android", stdio: "inherit" });
  if (r.status !== 0) throw new Error("gradlew assembleDebug failed");
}
if (!existsSync(apk)) throw new Error(`No APK at ${apk}: run with --build, or build android/ with -PkridaUrl=${APP_URL}`);

const s = qaSession();
const port = (url: string) => new URL(url).port;
const ports = [[port(APP_URL), port(s.url)], ...[s.convexUrl, s.siteUrl, s.providersUrl].filter((u): u is string => !!u).map((u) => [port(u), port(u)])];
for (const [device, host] of ports) adb("reverse", `tcp:${device}`, `tcp:${host}`);

spawnSync("adb", ["uninstall", PACKAGE]);
adb("install", "-r", apk);
adb("shell", "settings", "put", "system", "accelerometer_rotation", "0");
adb("shell", "am", "start", "-W", "-n", `${PACKAGE}/.MainActivity`);
let pid = "";
for (let i = 0; i < 50 && !pid; i++) {
  pid = spawnSync("adb", ["shell", "pidof", PACKAGE], { encoding: "utf8" }).stdout.trim();
  if (!pid) await new Promise((r) => setTimeout(r, 200));
}
adb("forward", "tcp:9339", `localabstract:webview_devtools_remote_${pid}`);
const browser = await chromium.connectOverCDP("http://127.0.0.1:9339");
const page = browser.contexts()[0]!.pages()[0]!;
const { check, finish } = checks(page);
const shot = (name: string) => writeFileSync(`${out}/${name}.png`, execFileSync("adb", ["exec-out", "screencap", "-p"]));

const methods = [...readFileSync("android/app/src/main/java/tv/krida/app/Bridge.kt", "utf8").matchAll(/@JavascriptInterface\s+fun (\w+)\(/g)].map((m) => m[1]!);
await page.addInitScript(recordBridgeCalls, methods);
function recordBridgeCalls(names: string[]) {
  const real = (window as unknown as { KridaAndroid?: Record<string, (...a: unknown[]) => unknown> }).KridaAndroid;
  const log: { method: string; args: unknown[]; video: boolean; path: string }[] = [];
  (window as unknown as { bridgeLog: typeof log }).bridgeLog = log;
  if (!real) return;
  const wrapped = Object.fromEntries(names.map((name) => [name, (...args: unknown[]) => {
    log.push({ method: name, args, video: !!document.querySelector("video"), path: location.pathname });
    return real[name]!(...args);
  }]));
  Object.defineProperty(window, "KridaAndroid", { value: wrapped, configurable: true });
}
const calls = () => page.evaluate(() => (window as unknown as { bridgeLog: { method: string; args: unknown[]; video: boolean; path: string }[] }).bridgeLog);
const orientation = () => page.evaluate(() => screen.orientation.type);
const until = async (what: () => Promise<boolean>, ms: number) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await what()) return true;
  return false;
};

await signIn(page, APP_URL, s.profiles[0]!);
await page.getByRole("link", { name: "Krida home" }).waitFor({ timeout: 60_000 });
await page.reload({ waitUntil: "domcontentloaded" });
await page.getByRole("link", { name: "Krida home" }).waitFor({ timeout: 60_000 });
shot("home");

const physical = /(\d+)x(\d+)/.exec(adb("shell", "wm", "size"))!.slice(1).map(Number) as [number, number];
const view = await page.evaluate(() => {
  const css = getComputedStyle(document.documentElement);
  const inset = (side: string) => parseFloat(css.getPropertyValue(`--android-inset-${side}`)) || 0;
  const logo = document.querySelector('a[aria-label="Krida home"]')!.getBoundingClientRect();
  return { w: innerWidth * devicePixelRatio, h: innerHeight * devicePixelRatio, top: inset("top"), bottom: inset("bottom"), logoTop: logo.top };
});
check("the WebView fills the screen", Math.abs(view.h - Math.max(...physical)) <= 2 && Math.abs(view.w - Math.min(...physical)) <= 2,
  `${view.w}x${view.h} page, ${physical.join("x")} screen`);
check("the app tells the page the status bar's height", view.top > 0, `--android-inset-top ${view.top}px`);
check("the top of the page clears the status bar once", view.logoTop >= view.top && view.logoTop < view.top * 2, `wordmark at ${view.logoTop}px, status bar ${view.top}px`);

const { movies } = JSON.parse(readFileSync("scripts/regress/titles.json", "utf8")) as { movies: { id: string; name: string }[] };
await page.goto(`${APP_URL}/title/movie/${movies[0]!.id}`, { waitUntil: "domcontentloaded" });
await page.getByRole("heading", { level: 1 }).first().waitFor({ timeout: 60_000 });
await page.getByRole("button", { name: "Play", exact: true }).first().click();
await page.waitForURL(/\/watch\//, { timeout: 60_000 });
const playerOn = (await calls()).find((c) => c.method === "setPlayer" && c.args[0] === true);
check("the app is told to watch as Play opens the room", !!playerOn, JSON.stringify(playerOn ?? "no setPlayer(true)"));
check("watching starts before the stream's <video> exists", playerOn?.video === false);
check("the phone turns sideways", await until(async () => (await orientation()).startsWith("landscape"), 5000), await orientation());
await page.waitForFunction(() => (document.querySelector("video")?.readyState ?? 0) >= 2, null, { timeout: 60_000 });
check("still sideways once the stream plays", (await orientation()).startsWith("landscape"));
check("watching isn't switched off between the wait and the stream", !(await calls()).some((c) => c.method === "setPlayer" && c.args[0] === false));
shot("player");

await page.mouse.click(10, 10);
await page.getByRole("button", { name: "Change source" }).click();
const sheet = page.getByRole("dialog", { name: "Choose a source" });
await sheet.waitFor();
shot("player-sheet");
adb("shell", "input", "keyevent", "KEYCODE_BACK");
check("Back closes the sheet", await until(async () => !(await sheet.isVisible()), 3000));
check("and stays in the player", /\/watch\//.test(new URL(page.url()).pathname));
adb("shell", "input", "keyevent", "KEYCODE_BACK");
check("Back again leaves the player", await until(async () => !/\/watch\//.test(new URL(page.url()).pathname), 5000), page.url());
check("leaving turns the phone upright", await until(async () => (await orientation()).startsWith("portrait"), 5000), await orientation());
check("the app is told watching is over", (await calls()).some((c) => c.method === "setPlayer" && c.args[0] === false));
shot("after-leaving");

await browser.close();
for (const [device] of ports) spawnSync("adb", ["reverse", "--remove", `tcp:${device}`]);
spawnSync("adb", ["forward", "--remove", "tcp:9339"]);
finish();
