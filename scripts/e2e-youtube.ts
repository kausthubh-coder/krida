// Watch on YouTube, as a person uses it: a film with no copy anywhere offers its YouTube upload on the title page, and
// the player plays it under Krida's own controls. Every control is checked against YouTube's own <video> inside its
// iframe, not Krida's clock: Pause and Play, the skips, Mute, the timeline (pointed at and clicked), the keys and the
// speed. Then two people watch it in a party and stay in step through a pause, a seek and a resume from either side.
// Needs the QA app (`npm run qa -- up`) and TMDB_API_KEY in .env.local or the environment (the backend asks TMDB for
// the film's length and language), and reaches YouTube.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";
import type { Page } from "playwright-core";
import { launchBrowser } from "./lib/browser.ts";
import { checks, qaSession, signIn } from "./lib/qa.ts";
import { setBackendEnv } from "./regress/backend.ts";
import { FAULT_FILE } from "./regress/providers.ts";

const out = ".artifacts/youtube";
mkdirSync(out, { recursive: true });
const s = qaSession();
const [pa, pb] = s.profiles;
const key = process.env.TMDB_API_KEY ?? parseEnv(readFileSync(".env.local", "utf8")).TMDB_API_KEY;
if (!key) throw new Error("Set TMDB_API_KEY (or put it in .env.local): the backend asks TMDB for the film's length.");
await setBackendEnv(".qa/backend", { TMDB_API_KEY: key });
// Every source list comes back empty: nothing on TorBox, nothing to download.
writeFileSync(FAULT_FILE, "no-sources");
const GODAVARI = "tt0813548";
// How far apart two people may drift before the player seeks to catch up (src/features/player/playbackSync.ts).
const DRIFT_S = 2.5;

const browser = await launchBrowser();
const open = async () => {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  page.setDefaultTimeout(15_000);
  // The live site's pages say "no referrer" (vercel.json); Vite's don't. YouTube refuses an embed that doesn't say
  // where it is (error 153), so the pages here say it too, as a meta tag (rewriting the response's header would make
  // Chrome treat the page as public and block the local backend).
  await page.addInitScript(() => {
    if (window !== window.top) return;
    const add = () => {
      const meta = document.createElement("meta");
      meta.name = "referrer";
      meta.content = "no-referrer";
      document.head.prepend(meta);
    };
    if (document.head) add();
    else document.addEventListener("DOMContentLoaded", add);
  });
  return page;
};
const a = await open();
const { check, finish, watch } = checks(a);

/** YouTube's own video, read inside its iframe: what the person actually sees and hears. */
const yt = async (page: Page) => {
  const frame = page.frames().find((f) => f.url().includes("youtube-nocookie.com/embed/"));
  return frame?.evaluate(() => {
    const v = document.querySelector("video");
    return v ? { t: +v.currentTime.toFixed(1), paused: v.paused, muted: v.muted, rate: v.playbackRate } : null;
  }).catch(() => null) ?? null;
};
/** Waits until YouTube's video matches, and says what it was last. */
const ytUntil = async (page: Page, ok: (v: NonNullable<Awaited<ReturnType<typeof yt>>>) => boolean, ms = 10_000) => {
  const end = Date.now() + ms;
  let v = await yt(page);
  while (!(v && ok(v)) && Date.now() < end) {
    await page.waitForTimeout(300);
    v = await yt(page);
  }
  return { ok: !!v && ok(v), v: JSON.stringify(v) };
};
/** The page still answers: a script that never yields (the timeline's preview once did) freezes every control. */
const answers = (page: Page) =>
  Promise.race([page.evaluate(() => true).catch(() => false), new Promise<boolean>((r) => setTimeout(() => r(false), 3000))]);
// Moving the pointer over the picture brings the controls back.
const wake = (page: Page) => page.mouse.move(600 + Math.round(Math.random() * 40), 400);
const press = async (page: Page, name: RegExp) => {
  await wake(page);
  await page.getByRole("button", { name }).first().click();
};
// Start clean: a party from an earlier run would still be open, and a party plays at 1×.
const leaveAnyParty = async (page: Page) => {
  const mine = page.getByRole("button", { name: /^Party,/ }).first();
  if (!(await mine.waitFor({ timeout: 4000 }).then(() => true, () => false))) return;
  await mine.click();
  await page.getByRole("button", { name: "More party options" }).click();
  await page.getByRole("menuitem", { name: "Leave party" }).click();
  await mine.waitFor({ state: "hidden" });
};
const seekBar = async (page: Page) => {
  await wake(page);
  return (await page.getByRole("slider", { name: "Seek" }).boundingBox())!;
};

try {
  await signIn(a, s.url, pa);
  await leaveAnyParty(a);
  await a.goto(`${s.url}/title/movie/${GODAVARI}`);
  const watchOnYouTube = a.getByRole("button", { name: "Watch on YouTube" });
  await watchOnYouTube.waitFor({ timeout: 30_000 });
  await a.screenshot({ path: `${out}/title.png` });
  const title = await a.locator("body").ariaSnapshot();
  writeFileSync(`${out}/title.aria.txt`, title);
  check("the title page names where the upload is", /It’s up in full on YouTube, on /.test(title));

  await watchOnYouTube.click();
  await a.waitForURL(/\/watch\//, { timeout: 15_000 });
  const frame = a.locator('iframe[src*="youtube-nocookie.com/embed/"]');
  await frame.waitFor();
  check("the player is YouTube's, under Krida's controls", (await frame.getAttribute("class"))?.includes("pointer-events-none") ?? false);
  // It starts by itself for whoever pressed it.
  let r = await ytUntil(a, (v) => !v.paused && v.t > 2, 30_000);
  check("YouTube plays it", r.ok, r.v);
  const shown = await a.locator("body").ariaSnapshot();
  check("YouTube didn't refuse it", !/YouTube couldn’t play it|YouTube only lets it play/.test(shown));

  // Pointing at the timeline shows the time there, and everything still answers.
  let bar = await seekBar(a);
  await a.mouse.move(bar.x + bar.width * 0.3, bar.y + bar.height / 2);
  await a.waitForTimeout(1000);
  check("pointing at the timeline leaves the page answering", await answers(a));
  await a.screenshot({ path: `${out}/pointing.png` });
  bar = await seekBar(a);
  await a.mouse.click(bar.x + bar.width * 0.5, bar.y + bar.height / 2);
  check("clicking the timeline leaves the page answering", await answers(a));
  const duration = await a.getByRole("slider", { name: "Seek" }).getAttribute("aria-valuemax").then(Number);
  r = await ytUntil(a, (v) => Math.abs(v.t - duration / 2) < 30);
  check(`clicking the middle of the timeline takes YouTube to the middle (${Math.round(duration / 2)} s)`, r.ok, r.v);

  await press(a, /^Pause/);
  r = await ytUntil(a, (v) => v.paused);
  check("Pause pauses YouTube", r.ok, r.v);
  await a.waitForTimeout(2000);
  const still = await yt(a);
  check("paused, YouTube's time stays put", !!still && still.paused && Math.abs(still.t - JSON.parse(r.v).t) < 0.5, JSON.stringify(still));
  await a.screenshot({ path: `${out}/paused.png` });
  // Paused, a seek, then Play at once: it plays from where the seek went, not from YouTube's time before it.
  bar = await seekBar(a);
  await a.mouse.click(bar.x + bar.width * 0.4, bar.y + bar.height / 2);
  await press(a, /^Play \(/);
  const twoFifths = duration * 0.4;
  r = await ytUntil(a, (v) => !v.paused && v.t > twoFifths && v.t - twoFifths < 15);
  check(`paused, a seek and Play at once plays from there (${Math.round(twoFifths)} s)`, r.ok, r.v);
  await a.waitForTimeout(3000);
  r = await ytUntil(a, (v) => !v.paused && v.t > twoFifths && v.t - twoFifths < 15);
  check("and stays there", r.ok, r.v);

  let before = (await yt(a))!.t;
  await press(a, /^Forward 10/);
  r = await ytUntil(a, (v) => v.t - before >= 9 && v.t - before < 14);
  check("Forward 10 seconds moves YouTube 10 s on", r.ok, `${before} → ${r.v}`);
  before = (await yt(a))!.t;
  await press(a, /^Back 10/);
  r = await ytUntil(a, (v) => before - v.t >= 7 && before - v.t < 11);
  check("Back 10 seconds moves YouTube 10 s back", r.ok, `${before} → ${r.v}`);

  await press(a, /^Mute/);
  r = await ytUntil(a, (v) => v.muted);
  check("Mute mutes YouTube", r.ok, r.v);
  await press(a, /^Unmute/);
  r = await ytUntil(a, (v) => !v.muted);
  check("Unmute unmutes YouTube", r.ok, r.v);

  // Space presses a focused button (keys.ts), and Unmute still has focus; the keys below are pressed from the picture.
  await a.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await wake(a);
  await a.keyboard.press("Space");
  r = await ytUntil(a, (v) => v.paused);
  check("Space pauses YouTube", r.ok, r.v);
  await a.keyboard.press("Space");
  r = await ytUntil(a, (v) => !v.paused);
  check("Space plays YouTube again", r.ok, r.v);
  before = (await yt(a))!.t;
  await a.keyboard.press("ArrowRight");
  r = await ytUntil(a, (v) => v.t - before >= 4);
  check("→ skips YouTube ahead", r.ok, `${before} → ${r.v}`);
  await a.keyboard.press("m");
  r = await ytUntil(a, (v) => v.muted);
  check("M mutes YouTube", r.ok, r.v);
  await a.keyboard.press("m");
  await a.keyboard.press("Shift+Period");
  r = await ytUntil(a, (v) => v.rate > 1);
  check("> speeds YouTube up", r.ok, r.v);
  await a.keyboard.press("Shift+Comma");
  r = await ytUntil(a, (v) => v.rate === 1);
  check("< brings YouTube back to normal speed", r.ok, r.v);
  writeFileSync(`${out}/playing.aria.txt`, await a.locator("body").ariaSnapshot());
  await a.screenshot({ path: `${out}/playing.png` });

  // A party: A asks B to watch with them, and plays Godavari's upload for both.
  await press(a, /^Back$/);
  const b = await open();
  watch(b, "B");
  await signIn(b, s.url, pb);
  await leaveAnyParty(b);
  await a.goto(`${s.url}/`);
  // A's room of their own is still open (Godavari); leaving it, A can start a party.
  await leaveAnyParty(a);
  // B shows up as someone to watch with once their presence reaches A.
  await a.getByRole("button", { name: `Watch with ${pb.name}` }).click({ timeout: 45_000 });
  await a.locator("#party-panel").getByRole("button", { name: `Invite ${pb.name}` }).click();
  await b.getByText("invited you to a party").waitFor({ timeout: 30_000 });
  await b.getByRole("region", { name: /Notifications/ }).getByRole("button", { name: "Join", exact: true }).click();
  await a.getByText(`You and ${pb.name} are here`).waitFor({ timeout: 30_000 });
  await a.goto(`${s.url}/title/movie/${GODAVARI}`);
  // Picking with B there, Suggest leads and Watch on YouTube takes Play now's place.
  await a.getByRole("button", { name: "Watch on YouTube" }).waitFor({ timeout: 30_000 });
  await a.screenshot({ path: `${out}/party-title.png` });
  await a.getByRole("button", { name: "Watch on YouTube" }).click();
  await b.waitForURL(/\/watch\//, { timeout: 30_000 });
  const ra = await ytUntil(a, (v) => !v.paused, 30_000);
  const rb = await ytUntil(b, (v) => !v.paused, 30_000);
  check("in a party, YouTube plays for both", ra.ok && rb.ok, `A ${ra.v} B ${rb.v}`);
  await a.waitForTimeout(4000);
  let va = await yt(a), vb = await yt(b);
  check("both play in step", !!va && !!vb && Math.abs(va.t - vb.t) < DRIFT_S, JSON.stringify({ A: va, B: vb }));
  await b.screenshot({ path: `${out}/party-b.png` });

  await press(a, /^Pause/);
  r = await ytUntil(b, (v) => v.paused);
  check("A pauses: B's YouTube pauses", r.ok, r.v);
  check("B is told A paused", await b.getByText("paused").first().waitFor({ timeout: 10_000 }).then(() => true, () => false));

  bar = await seekBar(a);
  await a.mouse.click(bar.x + bar.width * 0.25, bar.y + bar.height / 2);
  const quarter = duration / 4;
  r = await ytUntil(b, (v) => Math.abs(v.t - quarter) < 30, 15_000);
  check(`A seeks to a quarter: B's YouTube lands there too (${Math.round(quarter)} s)`, r.ok, r.v);
  check("pointing at and clicking the timeline in a party leaves both pages answering", (await answers(a)) && (await answers(b)));

  await press(b, /^Play \(/);
  r = await ytUntil(a, (v) => !v.paused, 15_000);
  check("B plays: A's YouTube plays", r.ok, r.v);
  await a.waitForTimeout(4000);
  va = await yt(a);
  vb = await yt(b);
  // Pressed right after the seek, Play once sent YouTube's last time from before it, and the party started over.
  check(
    "in step after resuming, where A seeked to",
    !!va && !!vb && !va.paused && !vb.paused && Math.abs(va.t - vb.t) < DRIFT_S && va.t > quarter && va.t - quarter < 30,
    JSON.stringify({ A: va, B: vb }),
  );
  await a.screenshot({ path: `${out}/party-a.png` });

  const backToPicking = async () => {
    await press(a, /^Party/);
    await a.getByRole("button", { name: "More party options" }).click();
    await a.getByRole("menuitem", { name: "Back to picking" }).click();
    const ask = a.getByRole("dialog", { name: "Stop for everyone?" });
    if (await ask.waitFor({ timeout: 3000 }).then(() => true, () => false)) await ask.getByRole("button", { name: "Back to picking" }).click();
    await b.waitForURL((url) => url.pathname === "/");
  };
  // Twice more from the title page. It's ready before the picker's player says it's watching, and each page once left
  // pressing play to the other: most starts sat paused for everyone.
  for (const round of [2, 3]) {
    await backToPicking();
    await a.goto(`${s.url}/title/movie/${GODAVARI}`);
    await a.getByRole("button", { name: "Watch on YouTube" }).click({ timeout: 30_000 });
    await b.waitForURL(/\/watch\//, { timeout: 30_000 });
    const sa = await ytUntil(a, (v) => !v.paused, 20_000);
    const sb = await ytUntil(b, (v) => !v.paused, 20_000);
    check(`start ${round}: YouTube plays for both without anyone pressing Play`, sa.ok && sb.ok, `A ${sa.v} B ${sb.v}`);
  }

  // Suggested instead: once both are in, the upload plays, not a TorBox job that finds nothing.
  await backToPicking();
  await a.goto(`${s.url}/title/movie/${GODAVARI}`);
  // The page has found the upload once it offers it.
  await a.getByRole("button", { name: "Watch on YouTube" }).waitFor({ timeout: 30_000 });
  await a.getByRole("button", { name: "Suggest", exact: true }).click();
  const panelB = b.locator("#party-panel");
  if (!(await panelB.isVisible())) await b.getByRole("button", { name: /^Party/ }).first().click();
  await panelB.getByRole("button", { name: "I’m in" }).first().click();
  await Promise.all([a.waitForURL(/\/watch\//, { timeout: 20_000 }), b.waitForURL(/\/watch\//, { timeout: 20_000 })]);
  const ga = await ytUntil(a, (v) => !v.paused, 30_000);
  const gb = await ytUntil(b, (v) => !v.paused, 30_000);
  check("a suggestion both are in for plays the YouTube upload for both", ga.ok && gb.ok, `A ${ga.v} B ${gb.v}`);
  await b.screenshot({ path: `${out}/party-suggested-b.png` });

  // Resumed from Home's Continue watching, which plays from TorBox and doesn't look for an upload: the job finds
  // nothing, and the screen that says so offers the upload instead, for both.
  await backToPicking();
  await b.goto(`${s.url}/`);
  await b.getByRole("button", { name: "Resume Godavari" }).first().click({ timeout: 30_000 });
  await a.waitForURL(/\/watch\//, { timeout: 20_000 });
  await a.getByText("This stream couldn’t start").waitFor({ timeout: 60_000 });
  await a.screenshot({ path: `${out}/party-no-sources-a.png` });
  await a.getByRole("button", { name: "Watch on YouTube" }).click({ timeout: 30_000 });
  const fa = await ytUntil(a, (v) => !v.paused, 30_000);
  const fb = await ytUntil(b, (v) => !v.paused, 30_000);
  check("when nothing plays from TorBox, the screen that says so plays the YouTube upload for both", fa.ok && fb.ok, `A ${fa.v} B ${fb.v}`);

  // Leave the party so the next run starts clean.
  await press(a, /^Party/);
  await a.getByRole("button", { name: "More party options" }).click();
  await a.getByRole("menuitem", { name: "Leave party" }).click();
} finally {
  rmSync(FAULT_FILE, { force: true });
  await browser.close();
}
finish();
