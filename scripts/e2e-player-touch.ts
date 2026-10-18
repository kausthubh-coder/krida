// The player on a phone held sideways: pressing Play goes full screen and turns the phone sideways, a tap shows and
// hides the controls without pausing, Pause, Play and ±10 sit over the middle of the picture, a double tap on a side
// skips 10 seconds (and each tap after adds 10), dragging the left side sets brightness and the right side volume,
// as do the sliders at its edges, swiping down leaves full screen and swiping up the middle comes back, and the lock
// screen knows what's playing. Held upright, the player is drawn sideways and its taps, drags and timeline follow
// it; turned sideways while playing out of full screen, it goes full screen.
// Runs on the QA app (`npm run qa -- up`). The page gets a test video straight from disk, so it plays even where the
// local backend can't reach the stand-in providers: the stand-in's own (H.264), or where the browser can't decode
// H.264 (Playwright's Chromium on a cloud VM) a VP9 one this makes with ffmpeg.
// Usage: node scripts/e2e-player-touch.ts
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import type { Page } from "playwright-core";
import { launchBrowser } from "./lib/browser.ts";
import { checks, qaSession, signIn } from "./lib/qa.ts";

const out = ".artifacts/player-touch";
const { movies } = JSON.parse(readFileSync(new URL("./regress/titles.json", import.meta.url), "utf8")) as Record<string, { id: string; name: string }[]>;
const movie = movies[16]!;
const s = qaSession();
const browser = await launchBrowser();

const probe = await browser.newPage();
const h264 = await probe.evaluate(() => MediaSource.isTypeSupported('video/mp4; codecs="avc1.42E01E,mp4a.40.2"'));
await probe.close();
const MEDIA = h264 ? ".artifacts/regress/media" : `${out}/media`;
if (!h264 && !existsSync(`${MEDIA}/playlist.m3u8`)) {
  mkdirSync(MEDIA, { recursive: true });
  const made = spawnSync("ffmpeg", [
    "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=24:duration=60", "-f", "lavfi", "-i", "sine=frequency=440:duration=60",
    "-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8", "-b:v", "300k", "-c:a", "libopus",
    "-f", "hls", "-hls_time", "6", "-hls_playlist_type", "vod", "-hls_segment_type", "fmp4", "-hls_segment_filename", `${MEDIA}/seg%02d.m4s`, `${MEDIA}/playlist.m3u8`,
  ], { encoding: "utf8" });
  if (made.status !== 0) throw new Error(`ffmpeg couldn't make the VP9 test video: ${made.stderr}`);
}
if (!existsSync(`${MEDIA}/playlist.m3u8`)) throw new Error(`No test video in ${MEDIA}: run \`npm run qa -- up\` first.`);

// What the page asked of the browser: full screen, and which way to hold the screen.
const spy = `
  window.calls = [];
  const request = Element.prototype.requestFullscreen;
  Element.prototype.requestFullscreen = function (options) {
    calls.push("fullscreen");
    return request.call(this, options);
  };
  const exit = Document.prototype.exitFullscreen;
  Document.prototype.exitFullscreen = function () {
    calls.push("exit");
    return exit.call(this);
  };
  if (screen.orientation) {
    screen.orientation.lock = (o) => (calls.push("lock " + o), Promise.resolve());
    screen.orientation.unlock = () => calls.push("unlock");
  }
`;

const cors = { "access-control-allow-origin": "*" };

async function open(viewport: { width: number; height: number }) {
  const context = await browser.newContext({ viewport, screen: viewport, isMobile: true, hasTouch: true, deviceScaleFactor: 2, serviceWorkers: "block" });
  await context.addInitScript(spy);
  await context.route(/\/hls\/playlist\.m3u8/, (route) =>
    route.fulfill({
      headers: cors,
      contentType: "application/vnd.apple.mpegurl",
      body: readFileSync(`${MEDIA}/playlist.m3u8`, "utf8").replace(/^(?!#)(\S+)$/gm, `${s.siteUrl}/test-media/$1`).replace(/URI="(init\.mp4)"/, `URI="${s.siteUrl}/test-media/$1"`),
    }),
  );
  await context.route(/\/test-media\/[\w.]+$/, (route) => {
    const file = route.request().url().split("/").pop()!;
    return route.fulfill({ headers: cors, contentType: file.endsWith(".ts") ? "video/mp2t" : "video/mp4", body: readFileSync(`${MEDIA}/${file}`) });
  });
  const page = await context.newPage();
  await signIn(page, s.url, s.profiles[0]!);
  await page.goto(`${s.url}/title/movie/${movie.id}`);
  await page.getByRole("button", { name: "Play", exact: true }).first().click();
  await page.waitForURL(/\/watch\//);
  await page.waitForFunction(() => {
    const v = document.querySelector("video");
    return !!v && v.readyState >= 3 && !v.paused;
  }, null, { timeout: 60_000 });
  return { context, page };
}

const videoTime = (page: Page) => page.evaluate(() => document.querySelector("video")!.currentTime);
const calls = (page: Page) => page.evaluate(() => (window as unknown as { calls: string[] }).calls.splice(0));
const controlsShown = (page: Page) => page.getByRole("button", { name: "Back", exact: true }).isVisible();

/** A one-finger swipe from (x, y) by dy (and dx), as touch events. */
async function swipe(page: Page, x: number, y: number, dy: number, dx = 0) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (let i = 1; i <= 6; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + (dx * i) / 6, y: y + (dy * i) / 6 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(400);
}

// ----- Sideways: taps, double taps, swipes and the lock screen.
const { context, page } = await open({ width: 844, height: 390 });
const { check, watch, finish } = checks(page);
const w = 844;
const h = 390;
// Side taps go above the middle: the "Skipped intro" pill sits there on the right once the test video's intro skips.
const side = h * 0.3;
// The middle of the picture holds Play and ±10 while the controls show, so a tap there goes below them.
const below = h * 0.75;

const played = await calls(page);
check("pressing Play goes full screen and turns the phone sideways", played.includes("fullscreen") && played.includes("lock landscape"), played.join(", "));
await page.waitForFunction(() => !document.querySelector("video")!.paused);
await page.getByRole("button", { name: "Back", exact: true }).waitFor({ state: "hidden", timeout: 10_000 });
await page.touchscreen.tap(w / 2, below);
await page.waitForTimeout(250);
check("a tap brings the controls back", await controlsShown(page));
await page.screenshot({ path: `${out}/controls.png` });

const paused = () => page.evaluate(() => document.querySelector("video")!.paused);
await page.getByRole("button", { name: "Pause", exact: true }).tap();
await page.waitForTimeout(200);
check("Pause in the middle of the picture pauses", await paused());
await page.screenshot({ path: `${out}/paused.png` });
const atPause = await videoTime(page);
await page.getByRole("button", { name: "Forward 10 seconds", exact: true }).tap();
await page.waitForTimeout(200);
const jumped = (await videoTime(page)) - atPause;
check("Forward 10 seconds beside it skips ahead 10 seconds", Math.abs(jumped - 10) < 0.5, `${jumped.toFixed(1)} s`);
await page.getByRole("button", { name: "Back 10 seconds", exact: true }).tap();
await page.waitForTimeout(200);
await page.getByRole("button", { name: "Play", exact: true }).tap();
await page.waitForTimeout(300);
check("and Play plays again", !(await paused()));

// The sliders at the edges: a finger lands on a level and drags it.
const brightnessSlider = page.getByRole("slider", { name: "Brightness" });
const volumeSlider = page.getByRole("slider", { name: "Volume" });
check("the brightness and volume sliders show with the controls", (await brightnessSlider.isVisible()) && (await volumeSlider.isVisible()));
const bright = (await brightnessSlider.boundingBox())!;
await swipe(page, bright.x + bright.width / 2, bright.y + bright.height * 0.6, -bright.height * 0.6);
const lifted = await page.evaluate(() => document.querySelector("video")!.style.filter);
check("dragging the brightness slider up lifts the picture", /^brightness\(1\.[3-5]\d*\)$/.test(lifted), lifted);
const loud = (await volumeSlider.boundingBox())!;
await swipe(page, loud.x + loud.width / 2, loud.y + loud.height * 0.3, loud.height * 0.7);
const quiet = await page.evaluate(() => document.querySelector("video")!.volume);
check("dragging the volume slider down turns it down", quiet < 0.15, String(quiet));
await page.screenshot({ path: `${out}/sliders.png` });
// Back up, for the drags on the picture below.
await swipe(page, loud.x + loud.width / 2, loud.y + loud.height * 0.6, -loud.height * 0.6);

await page.touchscreen.tap(w / 2, below);
await page.waitForTimeout(250);
check("a tap while they show hides them", !(await controlsShown(page)));
check("and doesn't pause", await page.evaluate(() => !document.querySelector("video")!.paused));

const before = await videoTime(page);
await page.touchscreen.tap(w * 0.85, side);
await page.waitForTimeout(80);
await page.touchscreen.tap(w * 0.85, side);
await page.getByText("10 seconds", { exact: true }).waitFor({ timeout: 2_000 });
check("a double tap on the right says 10 seconds", true);
await page.touchscreen.tap(w * 0.85, side);
await page.getByText("20 seconds", { exact: true }).waitFor({ timeout: 2_000 });
check("a third tap adds 10 more", true);
await page.waitForTimeout(150);
await page.screenshot({ path: `${out}/double-tap-forward.png` });
const ahead = (await videoTime(page)) - before;
check("the video skipped about 20 seconds ahead", ahead > 18 && ahead < 23, `${ahead.toFixed(1)} s`);
await page.waitForTimeout(900);

const fromHere = await videoTime(page);
await page.touchscreen.tap(w * 0.15, side);
await page.waitForTimeout(80);
await page.touchscreen.tap(w * 0.15, side);
await page.getByText("10 seconds", { exact: true }).waitFor({ timeout: 2_000 });
await page.waitForTimeout(150);
await page.screenshot({ path: `${out}/double-tap-back.png` });
const back = fromHere - (await videoTime(page));
check("a double tap on the left skips about 10 seconds back", back > 8 && back < 12, `${back.toFixed(1)} s`);
check("a double tap doesn't pause", await page.evaluate(() => !document.querySelector("video")!.paused));
await page.waitForTimeout(900);
await calls(page);

// Holding and dragging a side: the left third is brightness, the right third volume.
const filter = () => page.evaluate(() => document.querySelector("video")!.style.filter);
await swipe(page, w * 0.15, h * 0.55, -120);
const brighter = await filter();
check("dragging up the left side brightens the picture", /^brightness\(1\.\d+\)$/.test(brighter), brighter);
await page.screenshot({ path: `${out}/drag-brightness.png` });
await swipe(page, w * 0.15, h * 0.2, 250);
const dimmer = await filter();
check("dragging down it dims the picture", /^brightness\(0\.\d+\)$/.test(dimmer), dimmer);
check("a drag on the picture shows its slider", await brightnessSlider.isVisible());
await page.waitForTimeout(800);
check("the slider goes away once the finger lifts", !(await brightnessSlider.isVisible()));
const volumeBefore = await page.evaluate(() => document.querySelector("video")!.volume);
await swipe(page, w * 0.85, h * 0.2, 120);
const volumeAfter = await page.evaluate(() => document.querySelector("video")!.volume);
check("dragging down the right side turns the volume down", volumeAfter < volumeBefore - 0.3, `${volumeBefore} → ${volumeAfter}`);
await page.screenshot({ path: `${out}/drag-volume.png` });
check("a drag doesn't skip or pause", await page.evaluate(() => !document.querySelector("video")!.paused) && !(await page.getByText("10 seconds", { exact: true }).isVisible()));
await swipe(page, w * 0.85, h * 0.8, -250);
await page.waitForTimeout(800);
await calls(page);

await swipe(page, w / 2, h * 0.25, 150);
const down = await calls(page);
check("swiping down leaves full screen and lets the phone turn", down.includes("exit") && down.includes("unlock"), down.join(", "));
await swipe(page, w / 2, h * 0.6, -150);
const up = await calls(page);
check("swiping up goes full screen and turns the phone sideways", up.includes("fullscreen") && up.includes("lock landscape"), up.join(", "));

const session = await page.evaluate(() => ({ title: navigator.mediaSession.metadata?.title, album: navigator.mediaSession.metadata?.album }));
check("the lock screen shows what's playing", session.title === movie.name && session.album === "Krida", JSON.stringify(session));
await context.close();

// ----- Upright: the player is drawn sideways, and taps, drags and the timeline follow it. A phone that can't lock
// the screen's turn (an iPhone, or auto-rotate off) still only plays sideways.
const upright = await open({ width: 390, height: 844 });
watch(upright.page, "upright");
const u = upright.page;
const askedUpright = await calls(u);
check("held upright, Play asks for full screen and landscape too", askedUpright.includes("fullscreen") && askedUpright.includes("lock landscape"), askedUpright.join(", "));
const drawn = await u.evaluate(() => {
  const r = document.querySelector("video")!.getBoundingClientRect();
  return { turned: !!document.querySelector("[data-turned]"), width: r.width, height: r.height };
});
check("held upright, the picture is drawn sideways", drawn.turned && drawn.width === 390 && drawn.height === 844, JSON.stringify(drawn));
// A point in the turned room (across, down, as the picture is drawn) on the screen: its across runs down the screen.
const at = (x: number, y: number) => ({ x: 390 - y * 390, y: x * 844 });
const tapAt = async (x: number, y: number) => {
  const p = at(x, y);
  await u.touchscreen.tap(p.x, p.y);
};
await u.getByRole("button", { name: "Back", exact: true }).waitFor({ state: "hidden", timeout: 10_000 });
await tapAt(0.5, 0.75);
await u.waitForTimeout(250);
check("held upright, a tap brings the controls back", await controlsShown(u));
await u.screenshot({ path: `${out}/upright.png` });
await tapAt(0.5, 0.75);
await u.waitForTimeout(400);
const uprightFrom = await videoTime(u);
await tapAt(0.85, 0.3);
await u.waitForTimeout(80);
await tapAt(0.85, 0.3);
await u.getByText("10 seconds", { exact: true }).waitFor({ timeout: 2_000 });
const uprightAhead = (await videoTime(u)) - uprightFrom;
check("held upright, a double tap on the picture's right skips ahead", uprightAhead > 8 && uprightAhead < 12, `${uprightAhead.toFixed(1)} s`);
await u.waitForTimeout(900);
const p0 = at(0.15, 0.6);
await swipe(u, p0.x, p0.y, 0, 150);
const uprightFilter = await u.evaluate(() => document.querySelector("video")!.style.filter);
check("held upright, dragging up the picture's left brightens it", /^brightness\(1\.\d+\)$/.test(uprightFilter), uprightFilter);
await u.waitForTimeout(800);
await tapAt(0.5, 0.75);
await u.waitForTimeout(250);
const seek = (await u.getByRole("slider", { name: "Seek" }).boundingBox())!;
const length = await u.evaluate(() => document.querySelector("video")!.duration);
await u.touchscreen.tap(seek.x + seek.width / 2, seek.y + seek.height * 0.75);
await u.waitForTimeout(300);
const landed = (await videoTime(u)) / length;
check("held upright, a tap three quarters along the timeline goes there", Math.abs(landed - 0.75) < 0.05, `${(landed * 100).toFixed(0)}%`);

// Out of full screen, then turned sideways while playing: full screen, as YouTube does.
await u.evaluate(() => document.exitFullscreen());
await u.waitForTimeout(300);
await calls(u);
const cdp = await upright.context.newCDPSession(u);
await cdp.send("Emulation.setDeviceMetricsOverride", {
  width: 844, height: 390, deviceScaleFactor: 2, mobile: true, screenWidth: 844, screenHeight: 390,
  screenOrientation: { type: "landscapePrimary", angle: 90 },
});
await u.waitForTimeout(600);
const turned = await calls(u);
check("turning the phone sideways while playing asks for full screen", turned.includes("fullscreen"), turned.join(", ") || "nothing");
check("and the picture is drawn as it is", !(await u.evaluate(() => !!document.querySelector("[data-turned]"))));
await upright.context.close();

await browser.close();
finish();
