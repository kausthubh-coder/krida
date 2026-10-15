// Episodes in the player: the capsule's Episodes button and its panel (current episode in view, seasons, focus in and
// back, Escape, E), picking an episode, Shift+N, and the controls fitting from 360px to wide screens with Episodes
// folded into More where there's no room. Needs a *-QA-* profile on the dev backend (real TorBox streams).
// Usage: KRIDA_QA_PASSWORD=… node scripts/e2e-episodes.mjs [base] [profile] [outDir]
import { mkdir } from "node:fs/promises";
import { launchBrowser } from "./lib/browser.ts";
import { baseUrl, checks, qaProfiles, signIn } from "./lib/qa.ts";

const [baseArg, name, outDir = ".artifacts/episodes"] = process.argv.slice(2);
const base = baseUrl(baseArg);
const [profile] = qaProfiles([name]);
await mkdir(outDir, { recursive: true });
const SHOW = "/title/series/tt0903747"; // Breaking Bad: five seasons
const br = await launchBrowser();
const page = await (await br.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
const { check, finish } = checks(page);
await signIn(page, base, profile);
await page.goto(base + SHOW);
await page.getByRole("button", { name: /^Play S1 E2,/ }).click();

const episodesButton = page.getByRole("button", { name: "Episodes (E)" });
const panel = page.getByRole("complementary", { name: "Episodes" });
/** Wakes the controls, which hide after a few seconds without the pointer moving. */
const wake = async () => {
  await page.mouse.move(400, 300);
  await page.mouse.move(420, 320);
};
const playing = async (label) => {
  await page.waitForFunction((l) => document.title.includes(l), label, { timeout: 120_000 });
  await episodesButton.waitFor({ state: "attached", timeout: 120_000 });
  await wake();
};

await playing("S1 E2");
check("1280: Episodes sits in the capsule", await episodesButton.isVisible());

// Opening: the episode on now is in view, marked, and can't be picked again.
await episodesButton.click();
await panel.waitFor();
const now = panel.getByRole("listitem").filter({ hasText: "Watching now" });
await now.waitFor();
check("the current episode is in view", await now.isVisible());
check("the current episode can't be picked again", await now.getByRole("button").isDisabled());
check("seasons are tabs", (await panel.getByRole("tab").count()) >= 5);
check("the season on now is selected", (await panel.getByRole("tab", { selected: true }).textContent()) === "Season 1");
// The season strip hides its scrollbar, so a mouse wheel over it brings the seasons past the edge into view.
const seasonTabs = panel.getByRole("tablist", { name: "Seasons" });
const tabsBox = await seasonTabs.boundingBox();
await page.mouse.move(tabsBox.x + tabsBox.width / 2, tabsBox.y + tabsBox.height / 2);
for (let i = 0; i < 10; i++) await page.mouse.wheel(0, 100);
await page.waitForTimeout(300);
check("the wheel scrolls to the last season", await seasonTabs.evaluate((el) => el.scrollLeft > 0 && el.scrollLeft >= el.scrollWidth - el.clientWidth - 1));
for (let i = 0; i < 10; i++) await page.mouse.wheel(0, -100);
check("the button shows the panel is open", (await episodesButton.getAttribute("aria-pressed")) === "true");
await page.screenshot({ path: `${outDir}/episodes-open.png` });

// Closing gives focus back.
await page.keyboard.press("Escape");
await panel.waitFor({ state: "detached" });
check("Escape closes and focus returns to Episodes", await episodesButton.evaluate((el) => el === document.activeElement));

// From the keyboard, focus goes in, to the next episode.
await wake();
await episodesButton.focus();
await page.keyboard.press("Enter");
await panel.waitFor();
await page.waitForTimeout(300);
const focused = await page.evaluate(() => document.activeElement?.textContent ?? "");
check("keyboard focus lands on the next episode", /^\s*3\./.test(focused), focused.slice(0, 40));
await panel.getByRole("button", { name: "Close" }).click();
await panel.waitFor({ state: "detached" });

// E toggles it.
await page.locator("video").focus();
await page.keyboard.press("e");
await panel.waitFor();
await page.keyboard.press("e");
await panel.waitFor({ state: "detached" });
check("E opens and closes Episodes", true);

// Picking another episode: it opens to Play now, starts, and the panel gets out of the way.
await wake();
await episodesButton.click();
const first = panel.getByRole("listitem").filter({ hasText: "Pilot" });
await first.getByRole("button").first().click();
check("an episode opens to Play now", await first.getByRole("button", { name: /Play now/ }).isVisible());
check("and Play after this", await first.getByRole("button", { name: "Play after this" }).isVisible());
await page.screenshot({ path: `${outDir}/episodes-picked.png` });
await first.getByRole("button", { name: /Play now/ }).click();
await panel.waitFor({ state: "detached" });
check("Play now closes the panel", true);
await playing("S1 E1");
check("S1 E1 plays", true);

// Shift+N moves on to the next one.
await page.locator("video").focus();
await page.keyboard.press("Shift+N");
await playing("S1 E2");
check("Shift+N plays S1 E2", true);

// The controls fit at every width, with and without the panel; below 672px Episodes is in More.
for (const [width, height] of [
  [360, 740],
  [390, 844],
  [600, 800],
  [700, 800],
  [800, 800],
  [1024, 768],
  [1280, 800],
]) {
  await page.setViewportSize({ width, height });
  for (const open of width >= 768 ? [false, true] : [false]) {
    if (open) {
      await wake();
      await episodesButton.click();
      await panel.waitFor();
    }
    await wake();
    await page.waitForTimeout(250);
    const fit = await page.evaluate(() => {
      const caps = [...document.querySelectorAll(".refract.rounded-full")].filter((el) => el.querySelector("button"));
      const [left, right] = caps.map((el) => el.getBoundingClientRect());
      return { left: left?.right, right: right?.left, rightEdge: right?.right, width: innerWidth };
    });
    const fits = fit.left !== undefined && fit.right - fit.left >= 8 && fit.rightEdge <= fit.width;
    check(`${width}px${open ? " with the panel" : ""}: capsules fit`, fits, JSON.stringify(fit));
    const inCapsule = await episodesButton.isVisible();
    if (!open) check(`${width}px: Episodes in the capsule from 720px, in More below`, inCapsule === width >= 720, inCapsule ? "in the capsule" : "in More");
    if (open) {
      await page.keyboard.press("Escape");
      await panel.waitFor({ state: "detached" });
    }
  }
  if (width === 390) {
    await page.getByRole("button", { name: "More" }).click();
    await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: "Episodes" }).click();
    await panel.waitFor();
    check("phone: More → Episodes opens the list", await panel.getByRole("listitem").filter({ hasText: "Watching now" }).isVisible());
    await page.screenshot({ path: `${outDir}/episodes-phone.png` });
    await panel.getByRole("button", { name: "Close" }).click();
    await panel.waitFor({ state: "detached" });
  }
}

await br.close();
finish();
