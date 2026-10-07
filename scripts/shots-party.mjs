// Screenshots of the party: lobby, then the player with the Party panel and its Episodes view, at
// desktop and phone widths.
// Usage: node scripts/shots-party.mjs <base> <password> <screenshotDir>
import { chromium } from "playwright-core";

const [base, pw, outDir] = process.argv.slice(2);
const br = await chromium.launch({ channel: "chrome" });
for (const [width, height] of [
  [1280, 800],
  [390, 844],
]) {
  const page = await (await br.newContext({ viewport: { width, height } })).newPage();
  page.on("pageerror", (e) => console.log("PAGEERROR", String(e).slice(0, 300)));
  const shot = async (name) => {
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${outDir}/party-${name}-${width}.png` });
    console.log("shot", name, width);
  };
  await page.goto(base);
  await page.getByRole("button", { name: "Kausthubh" }).click();
  await page.fill("#password", pw);
  await page.keyboard.press("Enter");
  await page.getByRole("link", { name: "Krida home" }).waitFor();

  // An empty party from the title page's Watch together icon lands in the lobby once we go back to picking.
  await page.goto(base + "/title/series/tt0903747");
  await page.getByRole("button", { name: "Watch together" }).first().click();
  await page.getByRole("button", { name: /Start (and invite|the party)/ }).click();
  await page.waitForFunction(() => {
    const v = document.querySelector("video");
    return v && v.readyState >= 3 && !v.paused;
  }, null, { timeout: 120000 });
  await page.mouse.move(200, 300);
  await page.mouse.move(220, 320);

  // Player with the Party panel, then its Episodes view.
  await page.getByRole("button", { name: /^Party/ }).click();
  await shot("panel");
  const episodes = page.getByRole("button", { name: "Episodes" });
  if (await episodes.isVisible()) {
    await episodes.click();
    await shot("episodes");
    await page.getByRole("button", { name: "Back to chat" }).click();
  }

  // Back to picking shows the lobby.
  await page.getByRole("button", { name: "More party options" }).click();
  await page.getByRole("menuitem", { name: "Back to picking" }).click();
  await page.getByRole("heading", { name: "What are we watching?" }).waitFor();
  await shot("lobby");
  await page.context().close();
}
await br.close();
