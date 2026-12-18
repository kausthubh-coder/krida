// Watching alone on the QA app, TorBox never sends a single segment of the copy (its stream server is stuck, as it was
// on 2026-12-17): within a minute the player says this copy isn't arriving and offers another source, instead of
// retrying in silence for six minutes. Plays the stand-in providers' test video, holding every segment forever.
// Needs the QA app: npm run qa -- up.
// Usage: node scripts/e2e-stuck-copy.mjs [base]
import { mkdir } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { launchBrowser } from "./lib/browser.ts";
import { baseUrl, checks, qaProfiles, signIn } from "./lib/qa.ts";

const base = baseUrl(process.argv[2]);
const [pa] = qaProfiles([undefined]);
const { movies } = JSON.parse(readFileSync(new URL("./regress/titles.json", import.meta.url), "utf8"));
const film = movies[37];
const out = ".artifacts/stuck-copy";
await mkdir(out, { recursive: true });

const browser = await launchBrowser();
const page = await (await browser.newContext({ viewport: { width: 1280, height: 760 } })).newPage();
const { check, finish } = checks(page);
const leaveAnyParty = async () => {
  const mine = page.getByRole("button", { name: /^Party,/ }).first();
  if (!(await mine.waitFor({ timeout: 4000 }).then(() => true, () => false))) return;
  await mine.click();
  await page.getByRole("button", { name: "More party options" }).click();
  await page.getByRole("menuitem", { name: "Leave party" }).click();
  await mine.waitFor({ state: "hidden", timeout: 15_000 });
};

try {
  await signIn(page, base, pa);
  await leaveAnyParty();
  // No segment ever answers: the request stays open, as TorBox's stuck server left it.
  let asked = 0;
  await page.route(/seg\d+\.ts/, () => {
    asked++;
  });
  await page.goto(`${base}/title/movie/${film.id}`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { level: 1 }).first().waitFor();
  await page.getByRole("button", { name: "Play", exact: true }).first().click();
  await page.waitForURL(/\/watch\//);
  const started = Date.now();

  const said = page.getByText("TorBox isn’t sending this copy");
  const shown = await said.waitFor({ timeout: 70_000 }).then(() => true, () => false);
  const ms = Date.now() - started;
  await page.screenshot({ path: `${out}/stuck.png` });
  check("segments were asked for and held", asked > 0, `${asked} asked`);
  check("the player says this copy isn't arriving", shown, `${ms} ms`);
  check("it says so within a minute", shown && ms < 60_000, `${ms} ms`);
  check("it offers another source", await page.getByRole("button", { name: "Choose another source" }).isVisible());
} finally {
  finish();
  await browser.close();
}
