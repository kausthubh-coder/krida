// Muted trailers on Home: the banner's trailer playing (and pausing for a poster's), a poster resting
// under the pointer widening in place into its trailer without covering its neighbours, a poster at
// the row's end pulling the row along and giving it back, brushing past opening nothing, and phones
// getting neither. Records a video of the desktop run. Uses a disposable dev profile.
// Usage: node scripts/e2e-home-trailers.mjs <base> <profile> <password> <outDir>
import { chromium } from "playwright-core";

const [base, profile, pw, outDir] = process.argv.slice(2);
if (!base || !profile || !pw || !outDir) throw new Error("Usage: e2e-home-trailers.mjs <base> <profile> <password> <outDir>");
const br = await chromium.launch({ channel: "chrome", args: ["--autoplay-policy=no-user-gesture-required"] });
const errors = [];
let failed = false;
const check = (ok, label) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
  if (!ok) failed = true;
};

async function open(width, height, video) {
  const context = await br.newContext({
    viewport: { width, height },
    ...(video && { recordVideo: { dir: outDir, size: { width, height } } }),
  });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 300)));
  await page.goto(base);
  await page.getByRole("button", { name: profile }).click();
  await page.fill("#password", pw);
  await page.keyboard.press("Enter");
  await page.getByRole("link", { name: "Krida home" }).waitFor();
  await page.locator("[data-preview]").first().waitFor({ timeout: 60000 });
  return page;
}

/** Whether the trailer under `root` is advancing: played on over a second. */
async function advancing(page, root) {
  const before = await video(page, root);
  await page.waitForTimeout(1000);
  const after = await video(page, root);
  return after.time > before.time + 0.5 && !after.paused ? after : null;
}

/** The trailer under `root` (IMDb's file, else the <video> inside a YouTube embed): seconds played and whether it's paused. */
async function video(page, root) {
  const file = page.locator(`${root} video`).first();
  if (await file.count()) return file.evaluate((v) => ({ time: v.currentTime, paused: v.paused }));
  const handle = await page.locator(`${root} iframe[src*="youtube-nocookie.com/embed/"]`).first().elementHandle({ timeout: 1000 }).catch(() => null);
  const frame = await handle?.contentFrame();
  if (!frame) return { time: -1, paused: true };
  return frame.evaluate(() => {
    const v = document.querySelector("video");
    return { time: v?.currentTime ?? -1, paused: v?.paused ?? true };
  });
}

const box = (loc) => loc.boundingBox();
const HERO = 'section[aria-label="Featured"]';

// Desktop
{
  const page = await open(1440, 900, true);
  // The banner rotates until a title slide's trailer plays (not "Continue watching").
  // The trailer shows (with its sound button) once it is playing.
  const heroSound = page.locator(HERO).getByRole("button", { name: "Turn sound on" });
  const heroShown = await heroSound.waitFor({ timeout: 45000 }).then(() => true, () => false);
  check(heroShown, "banner trailer shows, with Turn sound on");
  const hero = await advancing(page, HERO);
  console.log("hero:", JSON.stringify(hero));
  check(!!hero, "banner trailer plays");
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${outDir}/hero-trailer.png` });

  // A poster in the first row of posters that aren't anime (Kitsu has few trailers), away from either end.
  const rail = page
    .locator("section", { has: page.locator("[data-preview]"), hasNot: page.getByRole("heading", { name: /anime/i }) })
    .locator("[data-rail]")
    .first();
  // In the middle of the screen, so its posters and their buttons are all on it, wherever the row is on Home.
  await rail.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const cards = rail.locator("[data-preview]");
  const card = cards.nth(1);
  const before = await box(card);
  // Away from every poster: beside the row's heading. (The row's own margin isn't: a row scrolled along for a
  // poster at its end slides its first poster under it on the way back.)
  const park = () => page.mouse.move(8, before.y - 24, { steps: 2 });
  const nextBefore = await box(cards.nth(2));

  // Brushing past opens nothing.
  for (let i = 0; i < 5; i++) {
    const b = await box(cards.nth(i));
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 3, { steps: 3 });
    await page.waitForTimeout(120);
  }
  await park();
  await page.waitForTimeout(1200);
  check((await rail.locator('[data-preview="open"]').count()) === 0, "brushing past opens nothing");

  // Crossing the artwork to its buttons, resting on them, and clicking one opens nothing either.
  // Measured first: a busy page can make measuring outlast the rest that opens a poster.
  const rate = card.locator("[data-card-actions] button").last();
  const r = await box(rate);
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 3, { steps: 3 });
  await page.waitForTimeout(200);
  await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2, { steps: 8 });
  await page.mouse.move(r.x + r.width / 2 + 2, r.y + r.height / 2 + 1);
  await page.waitForTimeout(2000);
  check((await card.getAttribute("data-preview")) === "closed", "resting on a poster's buttons doesn't open it");
  check((await card.locator("iframe, video").count()) === 0, "...or load its trailer");
  await rate.click();
  await page.waitForTimeout(1500);
  check((await card.getAttribute("data-preview")) === "closed", "clicking one doesn't open it");
  await page.keyboard.press("Escape");
  await park();
  await page.waitForTimeout(800);

  // Rest on it: it widens, and the row makes room instead of being covered.
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 3, { steps: 4 });
  await page.mouse.move(before.x + before.width / 2 + 4, before.y + before.height / 3 + 2);
  // How much of it shows on every frame, from the page itself: the card takes its open width at once, and a
  // window over the artwork springs open.
  const widths = await card.evaluate(
    (el) =>
      new Promise((done) => {
        const seen = [];
        const frame = el.querySelector("a > div > div");
        const tick = () => {
          seen.push(Math.round(Math.min(frame.getBoundingClientRect().right, el.getBoundingClientRect().right + 40) - el.getBoundingClientRect().left));
          if (seen.length < 150) requestAnimationFrame(tick);
          else done(seen);
        };
        tick();
      }),
  );
  const moving = widths.filter((w, i) => w !== widths[i - 1]);
  console.log("widths:", moving.join(" "));
  const after = await box(card);
  const ratio = after.width / before.width;
  check(ratio > 2.5 && ratio < 2.8, `poster widens to the backdrop's shape (${ratio.toFixed(2)}x)`);
  check(Math.max(...widths) > after.width + 2, "the spring overshoots a little before settling");
  await page.screenshot({ path: `${outDir}/poster-open.png` });
  check(Math.abs(after.height - before.height) < 2, "row height doesn't change");
  const nextAfter = await box(cards.nth(2));
  check(nextAfter.x >= after.x + after.width, "the next poster moves aside, nothing is covered");
  check(Math.abs(nextAfter.x - nextBefore.x - (after.width - before.width)) < 3, "it moves by exactly the growth");

  const posterShown = await card
    .getByRole("button", { name: "Turn sound on" })
    .waitFor({ timeout: 20000 })
    .then(() => true, () => false);
  check(posterShown, "poster trailer shows, with Turn sound on");
  const poster = await advancing(page, '[data-preview="open"]');
  console.log("poster:", JSON.stringify(poster));
  check(!!poster, "poster trailer plays");
  await page.waitForTimeout(400);
  const heroPaused = await video(page, HERO);
  check(heroPaused.paused, "banner pauses while a poster plays");
  await page.screenshot({ path: `${outDir}/poster-trailer.png` });

  // Slipping off its edge and straight back keeps it open (it waits a moment before closing).
  await page.mouse.move(after.x + after.width / 2, after.y - 16, { steps: 2 });
  await page.waitForTimeout(150);
  await page.mouse.move(after.x + after.width / 2, after.y + after.height / 3, { steps: 2 });
  await page.waitForTimeout(500);
  check((await card.getAttribute("data-preview")) === "open", "slipping off its edge and back keeps it open");

  // Moving on to the next poster opens that one, and the two are never open together.
  const widest = card.evaluate(
    (el) =>
      new Promise((done) => {
        const rail = el.closest("[data-rail]");
        let most = 0;
        const t0 = performance.now();
        const tick = () => {
          most = Math.max(most, rail.querySelectorAll('[data-preview="open"]').length);
          if (performance.now() - t0 < 1500) requestAnimationFrame(tick);
          else done(most);
        };
        tick();
      }),
  );
  const n = await box(cards.nth(2));
  await page.mouse.move(n.x + n.width / 2, n.y + n.height / 3, { steps: 4 });
  await page.mouse.move(n.x + n.width / 2 + 3, n.y + n.height / 3 + 2);
  check((await widest) === 1, "never two posters open at once");
  check((await cards.nth(2).getAttribute("data-preview")) === "open", "the next poster opens quickly");
  await page.mouse.move(after.x + after.width / 2, after.y + after.height / 3, { steps: 4 });
  await page.mouse.move(after.x + after.width / 2 + 3, after.y + after.height / 3 + 2);
  await page.waitForTimeout(1200);

  // Leaving closes it back to a poster, and the banner carries on.
  await park();
  await page.waitForTimeout(900);
  const closed = await box(card);
  check(Math.abs(closed.width - before.width) < 1, "leaving closes it to its poster width");
  check((await rail.locator('[data-preview="open"]').count()) === 0, "no poster left open");

  // The last poster fully on screen: the row scrolls so it opens fully inside, then scrolls back.
  const scroller = await box(rail);
  const count = await cards.count();
  let edge = -1;
  for (let i = 0; i < count; i++) {
    const b = await box(cards.nth(i));
    if (b.x + b.width <= scroller.x + scroller.width - 48) edge = i;
  }
  const startScroll = await rail.evaluate((el) => el.scrollLeft);
  const e = await box(cards.nth(edge));
  await page.mouse.move(e.x + e.width / 2, e.y + e.height / 3, { steps: 4 });
  await page.mouse.move(e.x + e.width / 2 + 4, e.y + e.height / 3 + 2);
  await page.waitForTimeout(1800);
  const opened = await box(cards.nth(edge));
  check(opened.x + opened.width <= scroller.x + scroller.width - 47, "a poster at the row's end opens fully on screen");
  check(opened.x >= scroller.x + 47, "...without leaving the row's left edge");
  const pointerX = e.x + e.width / 2 + 4;
  check(pointerX > opened.x && pointerX < opened.x + opened.width, "...and stays under the pointer");
  await page.screenshot({ path: `${outDir}/poster-edge.png` });
  await park();
  await page.waitForTimeout(1200);
  check(Math.abs((await rail.evaluate((el) => el.scrollLeft)) - startScroll) < 2, "the row scrolls back where it was");
  check((await rail.evaluate((el) => el.style.scrollSnapType)) === "", "snapping is back on");

  await page.context().close();
}

// Phone: no banner trailer, and posters stay posters.
{
  const page = await open(390, 844, false);
  await page.waitForTimeout(6000);
  check((await page.locator(`${HERO} iframe, ${HERO} video`).count()) === 0, "phone: no banner trailer");
  check((await page.locator('[data-preview="open"]').count()) === 0, "phone: no poster opens");
  await page.close();
}

await br.close();
if (errors.length) console.log("page errors:", errors);
check(errors.length === 0, "no page errors");
process.exit(failed ? 1 : 0);
