// Public profiles: turned on in Settings → Privacy, the page opens signed out with no links into Krida, a friend gets to
// it from Home and sees their own scores beside it, a phone fits it, and turning it off closes it.
// Needs the QA app (npm run qa -- up).
// Usage: node scripts/e2e-public-profile.ts [base] [outDir]
import { mkdir } from "node:fs/promises";
import type { Page } from "playwright-core";
import { launchBrowser } from "./lib/browser.ts";
import { baseUrl, checks, qaProfiles, signIn } from "./lib/qa.ts";

const [baseArg, out = ".artifacts/public-profile"] = process.argv.slice(2);
const base = baseUrl(baseArg);
const [one, two] = qaProfiles(["Regress-QA-one", "Regress-QA-two"]);
await mkdir(out, { recursive: true });
const browser = await launchBrowser();
try {
  const open = async (width = 1440, height = 900) => {
    const context = await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage();
    page.setDefaultTimeout(12_000);
    return page;
  };
  const owner = await open();
  const { check, finish, watch } = checks(owner);
  const pictures = (page: Page) =>
    page.waitForFunction(() =>
      [...document.querySelectorAll<HTMLImageElement>("main img")]
        .filter((i) => { const r = i.getBoundingClientRect(); return r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight; })
        .every((i) => i.complete)).then(() => page.waitForTimeout(400));
  const shot = async (page: Page, name: string) => { await pictures(page); await page.screenshot({ path: `${out}/${name}.png` }); };
  const overflows = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  const heading = (page: Page, name: string, level = 1) => page.getByRole("heading", { level, name, exact: true });
  const url = `${base}/u/regress-qa-one`;

  await signIn(owner, base, one);
  await owner.goto(`${base}/settings/privacy`);
  const toggle = owner.getByRole("switch", { name: /^Public profile/ });
  await toggle.waitFor();
  // A run that stopped halfway leaves it on.
  if (await toggle.isChecked()) await toggle.click();

  const visitor = await open();
  watch(visitor, "visitor");
  await visitor.goto(url);
  await heading(visitor, "x").or(visitor.getByText("This profile isn’t public")).waitFor();
  check("off by default", await visitor.getByText("This profile isn’t public").isVisible());
  await shot(visitor, "visitor-not-public");

  await shot(owner, "settings-off");
  await toggle.click();
  const link = owner.getByRole("textbox", { name: "Link to your public profile" });
  await link.waitFor();
  check("the switch shows the link", (await link.inputValue()) === url, await link.inputValue());
  await shot(owner, "settings-on");

  // The open tab of someone signed out fills in by itself.
  await heading(visitor, one.name).waitFor();
  await heading(visitor, "Favourites", 2).waitFor();
  check("a visitor sees it without signing in", true);
  check("a visitor's posters lead nowhere", (await visitor.locator('a[href^="/title/"]').count()) === 0);
  check("no dock for a visitor", (await visitor.getByRole("navigation", { name: "Main" }).count()) === 0);
  await shot(visitor, "visitor-desktop");
  await visitor.evaluate(() => scrollTo(0, 900));
  await shot(visitor, "visitor-desktop-grid");
  check("nothing overflows on desktop", !(await overflows(visitor)));

  await owner.getByRole("link", { name: "View profile" }).click();
  await owner.getByRole("button", { name: "Copy link" }).waitFor();
  check("your own page offers its link, not a comparison", (await owner.getByText(/^You and /).count()) === 0);
  await shot(owner, "owner-desktop");

  // The friend scores a few of the same films, some far apart, then opens it from Home.
  const friend = await open();
  watch(friend, "friend");
  await signIn(friend, base, two);
  const titles = await visitor.getByRole("tabpanel").or(visitor.locator("main")).first().getByRole("listitem").locator("p:first-child").allInnerTexts();
  console.log(`${titles.length} titles on the page`);
  await friend.getByRole("link", { name: "See profile" }).first().scrollIntoViewIfNeeded();
  await shot(friend, "friend-home-row");
  await friend.getByRole("link", { name: "See profile" }).first().click();
  await heading(friend, one.name).waitFor();
  const grid = friend.getByRole("region", { name: "All titles" });
  // Films the owner scored: the ones nobody scored have nothing to compare.
  const scored = await grid.getByRole("listitem").filter({ hasText: `${one.name}’s score` }).getByRole("link").evaluateAll((links) =>
    links.map((a) => a.getAttribute("href")!).filter((href) => href.startsWith("/title/movie/")));
  await Promise.all([3, 9, 7, 10, 6, 8].map(async (score, i) => {
    const tab = await friend.context().newPage();
    await tab.goto(`${base}${scored[i]}`);
    await tab.getByRole("button", { name: /^(Rate |Your rating: )/ }).first().click();
    await tab.getByRole("radio", { name: new RegExp(`^${score},`) }).click();
    await tab.getByRole("button", { name: "Save changes", exact: true }).click();
    await tab.getByRole("button", { name: new RegExp(`^Your rating: ${score} out of 10`) }).first().waitFor();
    await tab.close();
  }));
  const line = friend.getByText(/^You and .* agree on \d+ of the \d+ titles/);
  await line.waitFor();
  console.log(await line.innerText());
  check("a friend sees how often you agree", true);
  check("their own score is on the card", (await grid.locator(`a[href="${scored[0]}"]`).innerText()).includes("You gave it 3"));
  await shot(friend, "friend-desktop");
  await friend.getByLabel("Sort by").first().selectOption("apart");
  check("Where you differ shows only what both scored", (await grid.getByText(/^You gave it/).count()) === (await grid.getByRole("listitem").count()));
  await grid.scrollIntoViewIfNeeded();
  await shot(friend, "friend-differ");

  const phone = await open(390, 844);
  watch(phone, "phone");
  await phone.goto(url);
  await heading(phone, "Favourites", 2).waitFor();
  await shot(phone, "visitor-phone");
  check("nothing overflows on a phone", !(await overflows(phone)));
  await heading(phone, "All titles", 2).scrollIntoViewIfNeeded();
  await phone.evaluate(() => scrollBy(0, 500));
  await shot(phone, "visitor-phone-grid");

  await owner.goto(`${base}/settings/privacy`);
  await toggle.click();
  await visitor.getByText("This profile isn’t public").waitFor();
  check("turning it off closes it for someone looking at it", true);
  finish();
} finally {
  await browser.close();
}
