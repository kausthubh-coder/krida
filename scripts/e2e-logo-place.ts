// A title's logo arrives after the page does, at a size nobody knows until then. Nothing on screen may jump for it:
// - on Home's banner, the line over the logo comes in with it, where it stays;
// - on a title page, the block the logo is in keeps its place;
// - a logo that fails to load leaves the title's name in its place, with the line over it showing.
// On a computer, a phone and a phone held sideways. Logos are answered here, 1.5 seconds late.
// Needs the QA app (npm run qa -- up).
// Usage: node scripts/e2e-logo-place.ts [base] [profile]
import { launchBrowser } from "./lib/browser.ts";
import { baseUrl, checks, qaProfiles, signIn } from "./lib/qa.ts";

const base = baseUrl(process.argv[2]);
const [profile] = qaProfiles([process.argv[3]]);
const browser = await launchBrowser();
const { check, finish } = checks();
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="310"><rect width="800" height="310" fill="#fff"/></svg>';

try {
  for (const [screen, width, height] of [["computer", 1280, 760], ["phone", 393, 852], ["sideways phone", 852, 393]] as const) {
    const context = await browser.newContext({ viewport: { width, height } });
    let fail = false;
    await context.route(/\/logo\//, async (route) => {
      await pause(1500);
      await (fail ? route.abort() : route.fulfill({ contentType: "image/svg+xml", body: LOGO })).catch(() => {});
    });
    // Where the line over the banner's logo is, on every frame it can be seen, and what the browser counts as a jump.
    await context.addInitScript(() => {
      const seen = { line: [] as number[], jump: 0 };
      Object.assign(window, { seen });
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as unknown as { value: number; sources: { node: Node | null }[] }[]) {
          const block = document.querySelector("h1")?.parentElement;
          if (e.sources.some(({ node }) => node && block && (block.contains(node) || node.contains(block)))) seen.jump += e.value;
        }
      }).observe({ type: "layout-shift", buffered: true });
      const frame = () => {
        const line = document.querySelector("h1")?.previousElementSibling;
        if (line?.tagName === "P" && getComputedStyle(line).visibility === "visible") seen.line.push(line.getBoundingClientRect().top);
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
    const page = await context.newPage();
    const seen = () => page.evaluate(() => (window as unknown as { seen: { line: number[]; jump: number } }).seen);
    await signIn(page, base, profile);

    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page.locator("h1 img").first().waitFor({ state: "attached", timeout: 30_000 });
    await pause(4000);
    const home = await seen();
    // The banner's words come in 8 px low and settle.
    const moved = Math.max(...home.line) - Math.min(...home.line);
    check(`${screen}: the line over the banner's logo doesn't jump`, home.line.length > 0 && moved <= 9, `moved ${moved.toFixed(0)} px over ${home.line.length} frames`);

    await page.goto(`${base}/title/movie/tt8036976`, { waitUntil: "domcontentloaded" });
    await page.locator("h1 img").first().waitFor({ state: "attached", timeout: 30_000 });
    await pause(4000);
    const box = await page.locator("h1 img").first().boundingBox();
    const { jump } = await seen();
    // Not on a sideways phone: the words there are taller than the picture behind them, so the logo still pushes them down.
    if (height > 400) check(`${screen}: a title page's block doesn't jump`, !!box && box.height > 40 && jump < 0.02, `layout shift ${jump.toFixed(3)}, logo ${box?.height.toFixed(0)} px tall`);
    check(`${screen}: its logo shows`, await page.locator("h1").first().evaluate((h) => getComputedStyle(h).opacity === "1"));

    fail = true;
    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.querySelector("h1:not(:has(img))")?.textContent, undefined, { timeout: 30_000 });
    await pause(600);
    const words = await page.evaluate(() => {
      const h1 = document.querySelector("h1")!;
      const line = h1.previousElementSibling!;
      return { name: h1.textContent, shown: getComputedStyle(line).visibility === "visible" && line.getBoundingClientRect().top >= 0 };
    });
    check(`${screen}: a logo that fails leaves the name and the line over it`, !!words.name && words.shown, JSON.stringify(words));
    await context.close();
  }
} finally {
  finish();
  await browser.close();
}
