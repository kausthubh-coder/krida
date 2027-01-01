// Public profiles: turned on in Settings → Privacy, the page fills itself in from scores and opens signed out with no
// links into Krida. Its owner edits it, and it makes a picture to share. A friend gets to it from Home and sees their own
// scores beside it, a phone fits it, an empty one says so, a chat app gets a preview of the link, and turning it off closes it.
// Needs the QA app (npm run qa -- up).
// Usage: node scripts/e2e-public-profile.ts [base] [outDir]
import { mkdir } from "node:fs/promises";
import type { Page } from "playwright-core";
import { launchBrowser } from "./lib/browser.ts";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api.js";
import { baseUrl, checks, convexSignIn, convexUrls, qaProfiles, signIn } from "./lib/qa.ts";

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

  // Two films they didn't like, and nothing chosen by an earlier run.
  const client = new ConvexHttpClient(convexUrls().url);
  const { token } = await convexSignIn(client, one);
  const device = await client.mutation(api.accounts.login, { email: one.email!, password: one.password, label: "QA script" });
  const disliked = [["tt1131734", "Jennifer's Body", 3], ["tt0120791", "Practical Magic", 2]] as const;
  for (const [id, name, rating] of disliked) await client.mutation(api.ratings.save, { token, item: { id, type: "movie", name }, rating });
  await client.mutation(api.publicProfiles.setPublic, { token, on: true });
  await client.mutation(api.publicProfiles.setShowcase, { token, bio: null, top: null, recommends: null, misses: null });
  await client.mutation(api.publicProfiles.setPublic, { token, on: false });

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
  await heading(visitor, "Top four", 2).waitFor();
  check("a visitor sees it without signing in", true);
  check("a visitor's posters lead nowhere", (await visitor.locator('a[href^="/title/"]').count()) === 0);
  check("no dock for a visitor", (await visitor.getByRole("navigation", { name: "Main" }).count()) === 0);
  await shot(visitor, "visitor-desktop");
  await visitor.evaluate(() => scrollTo(0, 900));
  await shot(visitor, "visitor-desktop-grid");
  check("nothing overflows on desktop", !(await overflows(visitor)));

  await owner.getByRole("link", { name: "View profile" }).click();
  await owner.getByRole("button", { name: "Edit page" }).waitFor();
  check("your own page isn't compared with you", (await owner.getByText(/^You and /).count()) === 0);
  check("only its owner can edit it", (await visitor.getByRole("button", { name: "Edit page" }).count()) === 0);
  const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
  const missed = region(visitor, `Not for ${one.name}`);
  check("what they scored low is under Not for them, lowest first", (await missed.locator("p.font-medium").allInnerTexts()).join() === "Practical Magic,Jennifer's Body");
  const recommended = region(visitor, `${one.name} recommends`);
  const four = region(visitor, "Top four");
  const topNames = () => four.getByRole("img").evaluateAll((l) => l.map((i) => i.getAttribute("alt")));
  const before = await topNames();

  await owner.getByRole("button", { name: "Edit page" }).click();
  const editor = owner.getByRole("dialog", { name: "Edit page" });
  await editor.getByLabel("A line about you").fill("I’ll watch anything with a heist in it.");
  const part = (name: string) => editor.getByRole("region", { name, exact: true });
  await part("Top four").getByRole("button", { name: /^Remove / }).first().click();
  await part("Top four").getByRole("button", { name: "Add a title" }).click();
  await part("Top four").getByLabel("Add to Top four").fill("spartacus");
  await part("Top four").getByRole("button", { name: /^Add Spartacus/ }).click();
  await part("Recommends").getByLabel(/^Why you recommend/).first().fill("Go in knowing nothing.");
  await shot(owner, "editor");
  await editor.getByRole("button", { name: "Save" }).click();
  await editor.waitFor({ state: "hidden" });
  await visitor.getByText("I’ll watch anything with a heist in it.").waitFor();
  check("a visitor sees the edit at once", (await recommended.getByText("“Go in knowing nothing.”").count()) === 1);
  const after = await topNames();
  check("the four changed as picked", after.length === 4 && after[3] === "Spartacus" && after[0] === before[1], after.join(", "));
  await owner.evaluate(() => scrollTo(0, 0));
  await shot(owner, "owner-desktop");

  await visitor.evaluate(() => scrollTo(0, 0));
  await visitor.getByRole("button", { name: "Share", exact: true }).click();
  const share = visitor.getByRole("dialog", { name: "Share profile" });
  const picture = share.getByAltText(`${one.name}’s profile as a picture`);
  await picture.waitFor();
  check("the picture is 1080 by 1350", await picture.evaluate((i: HTMLImageElement) => i.decode().then(() => i.naturalWidth === 1080 && i.naturalHeight === 1350)));
  const [download] = await Promise.all([visitor.waitForEvent("download"), share.getByRole("button", { name: "Save picture" }).click()]);
  await download.saveAs(`${out}/share-picture.jpg`);
  await shot(visitor, "share");
  await visitor.keyboard.press("Escape");
  await share.waitFor({ state: "hidden" });
  await visitor.evaluate(() => scrollTo(0, 0));
  await shot(visitor, "visitor-edited");

  const preview = await (await fetch(`${convexUrls().siteUrl}/u/regress-qa-one`)).text();
  check("a chat app gets the name, the line and a picture", preview.includes(`content="${one.name} on Krida"`) && preview.includes("anything with a heist") && preview.includes("og:image"));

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

  // Someone new, with nothing watched: the page says so without scrolling, and has nothing to share yet.
  const removeEmpty = async () => {
    for (const p of await client.query(api.profiles.list, device)) if (p.name === "Empty-QA-x") await client.mutation(api.profiles.manage, { token, profileId: p._id, name: p.name, hue: p.hue, remove: true });
  };
  // A run that stopped halfway leaves it there.
  await removeEmpty();
  const profileId = await client.mutation(api.profiles.addProfile, { token, name: "Empty-QA-x" });
  const fresh = await client.mutation(api.profiles.signIn, { profileId, password: "", ...device });
  if (!fresh.ok) throw new Error(fresh.message);
  await client.mutation(api.publicProfiles.setPublic, { token: fresh.token, on: true });
  for (const [size, width, height] of [["desktop", 1440, 900], ["phone", 390, 844]] as const) {
    const empty = await open(width, height);
    watch(empty, `empty ${size}`);
    await empty.goto(`${base}/u/empty-qa-x`);
    const nothing = empty.getByText("Nothing watched yet");
    await nothing.waitFor();
    const box = await nothing.boundingBox();
    check(`an empty page says so on the first screen (${size})`, !!box && box.y + box.height < height - 100, `${Math.round(box?.y ?? -1)}px down`);
    check(`an empty page has no Share (${size})`, (await empty.getByRole("button", { name: "Share", exact: true }).count()) === 0);
    await shot(empty, `visitor-empty-${size}`);
  }
  await removeEmpty();

  const phone = await open(390, 844);
  watch(phone, "phone");
  await phone.goto(url);
  await heading(phone, "Top four", 2).waitFor();
  await shot(phone, "visitor-phone");
  check("nothing overflows on a phone", !(await overflows(phone)));
  await heading(phone, `${one.name} recommends`, 2).scrollIntoViewIfNeeded();
  await phone.evaluate(() => scrollBy(0, 560));
  await shot(phone, "visitor-phone-picks");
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
