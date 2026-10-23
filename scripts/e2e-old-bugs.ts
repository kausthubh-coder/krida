// Old bugs that came back once and must not again, each driven the way a person meets it:
// - 9505b4a: Browse in the nav's search field did nothing (pressing it folded the field away before the click landed).
// - a4dad31: Enter in the nav opened the Search page on an empty grid while the full query was still on its way,
//   instead of the titles the suggestions showed.
// - 1497fd7: clicking a subtitle in the player's Subtitles menu paused the video (the click went through the menu).
// - ccf62a9: a friend in the party showed as away to someone whose device clock is 20 s fast.
// - 069c4db: the Party panel's menu closed on a click inside it that left focus nowhere (Safari and Firefox on macOS
//   don't focus a clicked button). Linux WebKit and Firefox do focus one, so the click lands on the menu's own edge.
// 618a55c and 137b699 are guarded by e2e-player-touch and e2e-next-fullscreen.
// Runs on the QA app (`npm run qa -- up`, two profiles) in Chromium, then WebKit and Firefox (`node
// node_modules/playwright-core/cli.js install webkit firefox`). The search answers are stand-ins, the last one held back
// 8 s, so the check doesn't need TMDB keys.
// Usage: node scripts/e2e-old-bugs.ts [sha ...]   (no sha runs every section)
import { mkdirSync, readFileSync } from "node:fs";
import { firefox, webkit, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { launchBrowser } from "./lib/browser.ts";
import { checks, qaSession, signIn } from "./lib/qa.ts";

const out = ".artifacts/old-bugs";
mkdirSync(out, { recursive: true });
const { movies } = JSON.parse(readFileSync(new URL("./regress/titles.json", import.meta.url), "utf8")) as { movies: { id: string; name: string }[] };
const movie = movies[16]!;
const s = qaSession();
const [one, two] = s.profiles as [(typeof s.profiles)[0], (typeof s.profiles)[0]];
const { check, finish } = checks();
const desktop = { viewport: { width: 1440, height: 900 }, serviceWorkers: "block" as const };
const picked = process.argv.slice(2);
const runs = (sha: string) => picked.length === 0 || picked.includes(sha);

/** Every text a locator showed, read every `every` ms for `ms`: a value that flickers shows up as more than one. */
async function textsSeenOver(locator: Locator, ms: number, every: number) {
  const seen = new Set<string>();
  for (let t = 0; t < ms; t += every) {
    seen.add((await locator.textContent()) ?? "");
    await new Promise((r) => setTimeout(r, every));
  }
  return seen;
}
const PANEL_TICKS_MS = 12_000;

const firstRoomsMineAnswer = new WeakMap<Page, Promise<boolean>>();

function partyAnswer(page: Page) {
  return new Promise<boolean>((done) => {
    const ids = new Set<number>();
    page.on("websocket", (ws) => {
      ws.on("framesent", (frame) => {
        const message = JSON.parse(String(frame.payload));
        if (message.type !== "ModifyQuerySet") return;
        for (const q of message.modifications) if (q.type === "Add" && q.udfPath === "rooms:mine") ids.add(q.queryId);
      });
      ws.on("framereceived", (frame) => {
        const message = JSON.parse(String(frame.payload));
        if (message.type !== "Transition") return;
        const answer = message.modifications.find((q: { type: string; queryId: number }) => q.type === "QueryUpdated" && ids.has(q.queryId));
        if (answer) done(answer.value !== null);
      });
    });
  });
}

// WebKit reports a ResizeObserver whose callback changes the layout it watches as a page error; people see nothing.
const SETTLING = "ResizeObserver loop completed with undelivered notifications.";

async function opened(browser: Browser | BrowserContext, label: string) {
  const context = "newContext" in browser ? await browser.newContext(desktop) : browser;
  const page = await context.newPage();
  page.on("pageerror", (error) => error.message !== SETTLING && check(`${label}: no page error`, false, error.message));
  firstRoomsMineAnswer.set(page, partyAnswer(page));
  return page;
}

const panel = (page: Page) => page.locator("#party-panel");
const pill = (page: Page) => page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: /^(Watch (together|with)|Party, )|\. Join$/ });

async function outOfParty(page: Page) {
  if (!(await firstRoomsMineAnswer.get(page))) return;
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: /^Party, / }).waitFor();
  if (!(await panel(page).isVisible())) await pill(page).click();
  await leaveParty(page);
}

async function startParty(page: Page) {
  await outOfParty(page);
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: /^Watch (together|with)/ }).click();
  const sheet = page.getByRole("dialog", { name: "Start a watch party" });
  if (await sheet.waitFor({ timeout: 2_000 }).then(() => true, () => false)) await sheet.getByRole("button", { name: /^Start and invite/ }).click();
  await panel(page).waitFor({ timeout: 30_000 });
}

async function leaveParty(page: Page) {
  await panel(page).getByRole("button", { name: "More party options" }).click();
  await page.getByRole("menuitem", { name: "Leave party" }).click();
  await panel(page).waitFor({ state: "detached", timeout: 30_000 });
}

const browser = await launchBrowser();

if (runs("9505b4a")) {
  const page = await opened(browser, "browse");
  await signIn(page, s.url, one);
  await page.getByTitle("Search (/)").click();
  await page.getByRole("link", { name: "Browse genres, languages and trending" }).click();
  const browsed = await page.waitForURL((url) => url.pathname === "/search", { timeout: 5_000 }).then(() => true, () => false);
  check("Browse in the nav's search field opens Search", browsed, new URL(page.url()).pathname);
  await page.context().close();
}

if (runs("a4dad31")) {
  const context = await browser.newContext(desktop);
  const answer = (names: string[]) => ({
    results: names.map((name, i) => ({ id: `tt99000${i}`, type: "series", name, year: "2022" })),
    person: null,
    anime: [],
    genre: null,
  });
  await context.route(/\/api\/search\?/, async (route) => {
    const q = new URL(route.request().url()).searchParams.get("q");
    if (q === "severance") await new Promise((done) => setTimeout(done, 8_000));
    await route.fulfill({ json: answer(q === "severance" ? ["Severance", "Severance: The Lumon Files"] : ["Severance"]) });
  });
  const page = await opened(context, "search");
  await signIn(page, s.url, one);
  const field = page.getByRole("combobox", { name: "Search titles, people, genres and languages" });
  await page.getByTitle("Search (/)").click();
  await field.pressSequentially("sev");
  await page.getByRole("listbox", { name: "Suggestions" }).getByText("Severance", { exact: true }).waitFor({ timeout: 30_000 });
  await field.pressSequentially("erance");
  await field.press("Enter");
  await page.waitForURL((url) => url.pathname === "/search");
  const results = page.getByRole("main").filter({ has: page.getByRole("heading", { name: "Search", level: 1 }) });
  const early = await results.getByRole("link", { name: "Severance 2022 · Show", exact: true }).waitFor({ timeout: 5_000 }).then(() => true, () => false);
  await page.screenshot({ path: `${out}/search-on-enter.png` });
  check("Enter in the nav opens Search on the titles the suggestions showed", early);
  const full = await results.getByRole("link", { name: /^Severance: The Lumon Files/ }).waitFor({ timeout: 30_000 }).then(() => true, () => false);
  check("and the full answer replaces them when it arrives", full);
  await context.close();
}

if (runs("1497fd7")) {
  const MEDIA = ".artifacts/regress/media";
  const cors = { "access-control-allow-origin": "*" };
  const context = await browser.newContext(desktop);
  await context.route(/\/hls\/playlist\.m3u8/, (route) =>
    route.fulfill({
      headers: cors,
      contentType: "application/vnd.apple.mpegurl",
      body: readFileSync(`${MEDIA}/playlist.m3u8`, "utf8").replace(/^(?!#)(\S+)$/gm, `${s.siteUrl}/test-media/$1`),
    }),
  );
  await context.route(/\/test-media\/[\w.]+$/, (route) => {
    const file = route.request().url().split("/").pop()!;
    return route.fulfill({ headers: cors, contentType: "video/mp2t", body: readFileSync(`${MEDIA}/${file}`) });
  });
  const page = await opened(context, "subtitles");
  await signIn(page, s.url, one);
  await outOfParty(page);
  await page.goto(`${s.url}/title/movie/${movie.id}`);
  await page.getByRole("button", { name: "Play", exact: true }).first().click();
  await page.waitForURL(/\/watch\//);
  const playing = () => page.evaluate(() => !!document.querySelector("video") && !document.querySelector("video")!.paused);
  await page.waitForFunction(() => {
    const v = document.querySelector("video");
    return !!v && v.readyState >= 3 && !v.paused;
  }, null, { timeout: 60_000 });
  await page.mouse.move(720, 450);
  await page.getByRole("button", { name: "Subtitles (C)" }).click();
  const menu = page.getByRole("dialog", { name: "Subtitles" });
  const off = (await menu.getByRole("button", { name: /^Off/ }).boundingBox())!;
  await page.mouse.click(off.x + off.width / 2, off.y + off.height / 2);
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${out}/subtitle-picked.png` });
  check("picking a subtitle doesn't pause the video", await playing());
  await context.close();
}

if (runs("ccf62a9")) {
  const ahead = await browser.newContext(desktop);
  await ahead.addInitScript(`{ const now = Date.now; Date.now = () => now() + 20_000; }`);
  const a = await opened(ahead, "clock ahead");
  const b = await opened(browser, "clock right");
  await signIn(a, s.url, one);
  await signIn(b, s.url, two);
  await outOfParty(b);
  await startParty(a);
  await b.getByRole("button", { name: `${one.name} is in a party. Join` }).click({ timeout: 30_000 });
  await panel(b).waitFor({ timeout: 30_000 });
  const here = `You and ${two.name} are here`;
  await panel(a).getByText(here, { exact: true }).waitFor({ timeout: 30_000 }).catch(() => {});
  const seen = await textsSeenOver(panel(a).locator("p[title]").first(), PANEL_TICKS_MS, 500);
  await a.screenshot({ path: `${out}/clock-ahead.png` });
  check("a friend who joined shows as here throughout on a device 20 s fast", seen.size === 1 && seen.has(here), [...seen].join(" / "));
  await leaveParty(b);
  await leaveParty(a);
  await ahead.close();
  await b.context().close();
}
await browser.close();

if (runs("069c4db")) {
  for (const engine of [webkit, firefox]) {
    const other = await engine.launch();
    const page = await opened(other, engine.name());
    await signIn(page, s.url, one);
    await startParty(page);
    const trigger = panel(page).getByRole("button", { name: "More party options" });
    await trigger.click();
    const menu = page.getByRole("menu", { name: "More party options" });
    await menu.getByRole("menuitem", { name: "Leave party" }).waitFor();
    await page.waitForTimeout(300);
    const box = (await menu.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + 2);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/party-menu-${engine.name()}.png` });
    check(`${engine.name()}: the party menu stays open on a click inside it`, (await trigger.getAttribute("aria-expanded")) === "true" && (await menu.isVisible()));
    if ((await trigger.getAttribute("aria-expanded")) !== "true") await trigger.click();
    await page.getByRole("menuitem", { name: "Leave party" }).click();
    await panel(page).waitFor({ state: "detached", timeout: 30_000 });
    await other.close();
  }
}

finish();
