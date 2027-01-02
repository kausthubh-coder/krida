// Small things that went wrong in everyday use of the site:
// - typing on the Search page keeps every letter (the URL catching up used to put an older draft back in the field);
// - an actor with an apostrophe reads right and their page opens (Cinemeta sends "Dylan O&apos;Brien");
// - selecting text in a sheet's field and letting go outside it keeps the sheet open (it used to close, form and all);
// - a title opened by its address starts at its top (it used to start as far down as Home had been).
// Needs the QA app (npm run qa -- up), and Cinemeta and TMDB for the actor.
// Usage: node scripts/e2e-web-details.ts [base] [profile]
import { launchBrowser } from "./lib/browser.ts";
import { baseUrl, checks, qaProfiles, signIn } from "./lib/qa.ts";

const base = baseUrl(process.argv[2]);
const [profile] = qaProfiles([process.argv[3]]);
const browser = await launchBrowser();
const context = await browser.newContext({ viewport: { width: 1280, height: 760 } });
const page = await context.newPage();
const { check, finish } = checks(page);
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

try {
  await signIn(page, base, profile);

  // On a computer four times slower than this one, with the uneven gaps a person leaves around the URL's 300 ms.
  await page.goto(`${base}/search`, { waitUntil: "domcontentloaded" });
  const field = page.getByRole("textbox", { name: "Search titles, people, genres and languages" });
  await field.click();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const text = "the dark knight rises";
  for (const [i, letter] of [...text].entries()) {
    await page.keyboard.press(letter === " " ? "Space" : letter);
    await pause([290, 330, 210, 310, 370, 250][i % 6]);
  }
  await pause(1500);
  const typed = await field.inputValue();
  check("Search keeps every letter typed", typed === text, typed);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  await page.goto(`${base}/search?q=heat`, { waitUntil: "domcontentloaded" });
  await field.fill("dune");
  await page.waitForURL(/q=dune$/);
  await page.getByRole("link", { name: "Krida home" }).first().click();
  await page.waitForURL(`${base}/`);
  await page.goBack();
  await page.waitForURL(/q=dune$/);
  check("Back to a search puts it in the field", (await field.inputValue()) === "dune", await field.inputValue());

  await page.goto(`${base}/title/movie/tt8036976`, { waitUntil: "domcontentloaded" });
  const actor = page.getByRole("link", { name: /Dylan O/ }).first();
  const name = await actor.innerText();
  check("an actor with an apostrophe reads right", name === "Dylan O'Brien", name);
  await actor.click();
  await page.waitForURL(/\/person\//);
  const opened = page.getByRole("heading", { level: 1, name });
  check("and their page opens", await opened.waitFor({ timeout: 15_000 }).then(() => true, () => false));

  await page.goto(`${base}/settings/account`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Change password" }).click();
  const sheet = page.getByRole("dialog", { name: "Change password" });
  const input = sheet.locator("input:visible").first();
  await input.fill("a password being typed");
  await pause(500);
  const box = (await input.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(40, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await pause(600);
  check("selecting text past a sheet's edge keeps it open", await sheet.isVisible());
  if (!(await sheet.isVisible())) await page.getByRole("button", { name: "Change password" }).click();
  await pause(500);
  await page.mouse.click(40, 400);
  check("a press outside still closes it", await sheet.waitFor({ state: "hidden", timeout: 3000 }).then(() => true, () => false));

  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { level: 2 }).nth(3).waitFor();
  await page.evaluate(() => window.scrollTo(0, 1200));
  await pause(500);
  await page.goto(`${base}/title/movie/tt0816692`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { level: 1 }).first().waitFor();
  // Longer than the page waits to grow before it goes back to a kept place.
  await pause(3500);
  const at = await page.evaluate(() => Math.round(window.scrollY));
  check("a title opened by its address starts at its top", at === 0, `${at} px down`);
} finally {
  finish();
  await browser.close();
}
