// Your place in a film survives leaving it and coming back in a hurry:
// - leaving a playing film with Back, or closing the tab, keeps the exact spot (it used to keep the last 30-second
//   tick, or nothing for a film watched for less);
// - Play pressed on a title page before your place has loaded resumes there (it used to start at 0:00 and save that
//   over it, or start a show from its first episode).
// Plays the stand-in providers' one-minute test video. Needs the QA app: npm run qa -- up.
// Usage: node scripts/e2e-keep-place.ts [base] [profile]
import { readFileSync } from "node:fs";
import { ConvexHttpClient } from "convex/browser";
import type { Page } from "playwright-core";
import { api } from "../convex/_generated/api.js";
import { launchBrowser } from "./lib/browser.ts";
import { baseUrl, checks, convexSignIn, convexUrls, qaProfiles, signIn } from "./lib/qa.ts";

const base = baseUrl(process.argv[2]);
const [profile] = qaProfiles([process.argv[3]]);
const { movies, shows } = JSON.parse(readFileSync(new URL("./regress/titles.json", import.meta.url), "utf8")) as
  Record<"movies" | "shows", { id: string; name: string }[]>;
const { url } = convexUrls();
const client = new ConvexHttpClient(url);
const { token } = await convexSignIn(client, profile);

const film = (i: number) => ({ type: "movie" as const, imdbId: movies[i].id, videoId: movies[i].id, name: movies[i].name });
const kept = async (id: string) => (await client.query(api.progress.forTitle, { token, imdbId: id }))[0]?.position ?? 0;
const time = (page: Page) => page.evaluate(() => document.querySelector("video")?.currentTime ?? 0);
const playingPast = (page: Page, t: number) => page.waitForFunction((at) => { const v = document.querySelector("video"); return !!v && !v.paused && v.currentTime > at; }, t, { timeout: 90_000 });
const playButton = (page: Page) => page.locator("main").getByRole("button", { name: /^(Play|Resume)/ }).first();

const browser = await launchBrowser();
const { check, finish, watch } = checks();
// How long the backend takes to answer, each way: a slow connection, for the presses that beat it.
let lag = 0;
const context = await browser.newContext({ viewport: { width: 1280, height: 760 } });
await context.routeWebSocket((at) => at.host === new URL(url).host, (ws) => {
  const server = ws.connectToServer();
  ws.onMessage((m) => void (lag ? setTimeout(() => server.send(m), lag) : server.send(m)));
  server.onMessage((m) => void (lag ? setTimeout(() => ws.send(m), lag) : ws.send(m)));
});

try {
  let page = await context.newPage();
  watch(page);
  await signIn(page, base, profile);

  const ways: [string, () => Promise<unknown>][] = [
    ["the browser's Back", () => page.evaluate(() => history.back())],
    ["Back in the player", async () => { await page.mouse.move(600, 300); await page.getByRole("button", { name: "Back", exact: true }).click(); }],
    ["closing the tab", () => page.close({ runBeforeUnload: true })],
  ];
  for (const [i, [how, leave]] of ways.entries()) {
    const media = film(30 + i);
    // From the start each time: a run before this one may have left the film finished, or further on.
    await client.mutation(api.progress.save, { token, media, position: 0, duration: 60, final: true });
    await page.goto(`${base}/title/movie/${media.imdbId}`, { waitUntil: "domcontentloaded" });
    await playButton(page).click();
    await playingPast(page, 20);
    const at = await time(page);
    await leave();
    await new Promise((r) => setTimeout(r, 1500));
    const place = await kept(media.imdbId);
    check(`${how} keeps the spot`, Math.abs(place - at) < 2, `left at ${at.toFixed(1)} s, kept ${place.toFixed(1)} s`);
    if (page.isClosed()) watch((page = await context.newPage()));
  }

  lag = 1000;
  const media = film(34);
  await client.mutation(api.progress.save, { token, media, position: 700, duration: 7200, final: true });
  await page.goto(`${base}/title/movie/${media.imdbId}`, { waitUntil: "domcontentloaded" });
  await playButton(page).click();
  await page.waitForURL(/\/watch\//, { timeout: 30_000 });
  const room = await client.query(api.rooms.get, { token, roomId: page.url().split("/watch/")[1] as never });
  // Past the test video's own minute: what counts is where the room was asked to start.
  check("Play pressed before your place loads resumes the film there", room?.playback.position === 700, `the room starts at ${room?.playback.position} s`);

  const show = shows[3];
  const episode = { type: "series" as const, imdbId: show.id, videoId: `${show.id}:1:3`, name: show.name, season: 1, episode: 3 };
  await client.mutation(api.progress.save, { token, media: episode, position: 300, duration: 3000, final: true });
  await page.goto(`${base}/title/series/${show.id}`, { waitUntil: "domcontentloaded" });
  await playButton(page).click();
  await page.waitForURL(/\/watch\//, { timeout: 30_000 });
  const showRoom = await client.query(api.rooms.get, { token, roomId: page.url().split("/watch/")[1] as never });
  check("and a show at the episode you were on", showRoom?.media?.episode === 3, `S${showRoom?.media?.season} E${showRoom?.media?.episode}`);
} finally {
  finish();
  await browser.close();
}
