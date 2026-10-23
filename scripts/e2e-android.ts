// node scripts/e2e-android.ts [--apk <path>] [--build]
//
// Krida's Android app on an emulator or phone (adb), against the QA app (`npm run qa -- up`). It installs a debug APK
// that opens http://localhost:5551, forwards the QA app's ports to the device, and drives the WebView through
// Playwright's Android support. --build makes that APK first (JDK 17+ and the Android SDK). Checks:
// - insets: the WebView fills the screen and the page keeps clear of the status bar once, not twice (36584e2);
// - Play: the app goes into player mode and turns sideways, and stays in it while a new stream replaces the old one,
//   as between episodes (fd10115);
// - Back closes the sheet on top and stays in the player; Back again leaves, and the phone turns upright.
// Screenshots go in .artifacts/android/. With more than one device attached, set ANDROID_SERIAL to the one to use.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { _android } from "playwright-core";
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

const adb = (...args: string[]) => execFileSync("adb", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trim();
const state = spawnSync("adb", ["get-state"], { encoding: "utf8" });
if (state.error) throw new Error(`adb didn't run (${state.error.message}): put the Android SDK's platform-tools on PATH`);
if (state.stdout.trim() !== "device")
  throw new Error(`No single device: ${state.stderr.trim() || "adb devices lists none"}. Start one, or set ANDROID_SERIAL`);
if (process.argv.includes("--build")) {
  // Node runs a .bat only through a shell, and an agent's cmd.exe (NoDefaultCurrentDirectoryInExePath) only by path.
  const windows = process.platform === "win32";
  const r = spawnSync(windows ? ".\\gradlew.bat" : "./gradlew", ["--no-daemon", "assembleDebug", `-PkridaUrl=${APP_URL}`],
    { cwd: "android", stdio: "inherit", shell: windows });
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
// A fresh device explains full screen once, in a dialog that takes the next Back presses.
adb("shell", "settings", "put", "secure", "immersive_mode_confirmations", "confirmed");
adb("logcat", "-c");
adb("shell", "am", "start", "-W", "-n", `${PACKAGE}/.MainActivity`);

const devices = await _android.devices();
const device = devices.find((d) => d.serial() === (process.env.ANDROID_SERIAL ?? d.serial()));
if (!device) throw new Error(`Playwright sees no device ${process.env.ANDROID_SERIAL ?? ""}; is the adb server running?`);
const page = await (await device.webView({ pkg: PACKAGE })).page();
const { check, finish } = checks(page);
const shot = (name: string) => writeFileSync(`${out}/${name}.png`, execFileSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 64 * 1024 * 1024 }));

/** What MainActivity.setPlayer was told, in order, from its log. */
const playerMode = () => adb("logcat", "-d", "-s", "Krida:I").split("\n").map((l) => /player (on|off)/.exec(l)?.[1]).filter(Boolean);
const orientation = () => page.evaluate(() => screen.orientation.type);
const until = async (what: () => Promise<boolean> | boolean, ms: number) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await what()) return true;
  return false;
};
const inPlayer = () => /\/watch\//.test(new URL(page.url()).pathname);
// A tap toggles the player's controls, so tap only while they're hidden.
const showControls = async () => {
  const button = page.getByRole("button", { name: "Change source" });
  for (let tries = 0; !(await button.isVisible()); tries++) {
    if (tries === 5) throw new Error("The player's controls didn't show after 5 taps");
    await page.mouse.click(10, 10);
    await until(() => button.isVisible(), 3000);
  }
  await button.click();
};
/** Waits for the video to show a frame (readyState 2), and if it doesn't, says how far it got. */
const videoShowsAFrame = async (stream: string) => {
  try {
    await page.waitForFunction(() => (document.querySelector("video")?.readyState ?? 0) >= 2, null, { timeout: 60_000 });
  } catch {
    const video = await page.evaluate(() => {
      const v = document.querySelector("video");
      return v && { readyState: v.readyState, networkState: v.networkState, error: v.error?.message ?? null };
    });
    throw new Error(`The ${stream} didn't show a frame within 60 s: ${video ? JSON.stringify(video) : "no <video> on the page"}`);
  }
};

await signIn(page, APP_URL, s.profiles[0]!);
await page.getByRole("link", { name: "Krida home" }).waitFor({ timeout: 60_000 });
shot("home");

const physical = /(\d+)x(\d+)/.exec(adb("shell", "wm", "size"))!.slice(1).map(Number) as [number, number];
const view = await page.evaluate(() => {
  const css = getComputedStyle(document.documentElement);
  const inset = (side: string) => parseFloat(css.getPropertyValue(`--android-inset-${side}`)) || 0;
  const logo = document.querySelector('a[aria-label="Krida home"]')!.getBoundingClientRect();
  return { w: innerWidth * devicePixelRatio, h: innerHeight * devicePixelRatio, top: inset("top"), logoTop: logo.top };
});
check("the WebView fills the screen", Math.abs(view.h - Math.max(...physical)) <= 4 && Math.abs(view.w - Math.min(...physical)) <= 4,
  `${view.w}x${view.h} page, ${physical.join("x")} screen`);
check("the app tells the page the status bar's height", view.top > 0, `--android-inset-top ${view.top}px`);
check("the top of the page clears the status bar once", view.logoTop >= view.top && view.logoTop < view.top * 2, `wordmark at ${view.logoTop}px, status bar ${view.top}px`);

const { movies } = JSON.parse(readFileSync("scripts/regress/titles.json", "utf8")) as { movies: { id: string; name: string }[] };
// Inside the app, as a link would: a reload cuts off the dev server's requests, and Vite covers the page with "aborted".
await page.evaluate((path) => {
  history.pushState(null, "", path);
  dispatchEvent(new PopStateEvent("popstate"));
}, `/title/movie/${movies[0]!.id}`);
await page.getByRole("heading", { level: 1 }).first().waitFor({ timeout: 60_000 });
await page.getByRole("button", { name: "Play", exact: true }).first().click();
await page.waitForURL(/\/watch\//, { timeout: 60_000 });
check("Play puts the app in player mode", await until(() => playerMode().at(-1) === "on", 5000), playerMode().join(", "));
check("the phone turns sideways", await until(async () => (await orientation()).startsWith("landscape"), 15_000), await orientation());
await videoShowsAFrame("first stream");
shot("player");

await showControls();
const sheet = page.getByRole("dialog", { name: "Choose a source" });
await sheet.waitFor();
shot("player-sheet");
adb("shell", "input", "keyevent", "KEYCODE_BACK");
check("Back closes the sheet", await until(async () => !(await sheet.isVisible()), 3000));
check("and stays in the player", inPlayer());

// A new stream replaces the old one, as between episodes: the player is built again, the room isn't.
const before = playerMode().length;
await showControls();
await sheet.waitFor();
await sheet.getByRole("button", { name: /720p/ }).first().click();
await videoShowsAFrame("720p stream");
await new Promise((r) => setTimeout(r, 1000));
check("a new stream keeps the app in player mode", !playerMode().slice(before).includes("off"), playerMode().slice(before).join(", ") || "no change");
check("and sideways", (await orientation()).startsWith("landscape"), await orientation());
shot("player-new-stream");

adb("shell", "input", "keyevent", "KEYCODE_BACK");
check("Back leaves the player", await until(() => !inPlayer(), 5000), page.url());
check("leaving ends player mode", await until(() => playerMode().at(-1) === "off", 5000), playerMode().join(", "));
check("and turns the phone upright", await until(async () => (await orientation()).startsWith("portrait"), 15_000), await orientation());
shot("after-leaving");

for (const d of devices) await d.close();
for (const [device] of ports) spawnSync("adb", ["reverse", "--remove", `tcp:${device}`]);
finish();
// Playwright's adb connection can outlive every device's close; the results are printed, so leave.
process.exit();
