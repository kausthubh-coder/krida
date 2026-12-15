// Test PIN sign-in on desktop and phone, including a revoked device falling back to a password.
// Needs the QA app (npm run qa -- up). Running it again on the same app is fine: each run starts in a fresh browser.
// Usage: node scripts/e2e-pin.ts [base] [profile] [outDir]
import { mkdir } from "node:fs/promises";
import type { Page } from "playwright-core";
import { launchBrowser } from "./lib/browser.ts";
import { baseUrl, checks, qaProfiles } from "./lib/qa.ts";

const [baseArg, name, out = ".artifacts/keyboard-pin"] = process.argv.slice(2);
const base = baseUrl(baseArg);
const [profile] = qaProfiles([name]);
const PIN = "2580";
await mkdir(out, { recursive: true });

const browser = await launchBrowser();
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  const { check, finish } = checks(page);
  const focused = () => page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    // The accessible name, near enough: a label, else the last line of text (an avatar's initial comes first).
    const label = el?.getAttribute("aria-label") ?? el?.innerText.trim().split("\n").at(-1) ?? "";
    return { label: el === document.body ? "" : label, id: el?.id ?? "", visible: !!el?.matches(":focus-visible") };
  });
  const walk = async (key: string, is: (f: Awaited<ReturnType<typeof focused>>) => boolean, most = 20) => {
    for (let i = 0; i < most; i++) {
      if (is(await focused())) return true;
      await page.keyboard.press(key);
    }
    return is(await focused());
  };
  const gate = page.getByRole("heading", { name: "Who’s watching?" });

  // 1. The picker, focus on the avatar.
  await page.goto(base, { waitUntil: "domcontentloaded", timeout: 180_000 });
  const email = page.getByLabel("Email", { exact: true });
  await email.fill(profile.email!, { timeout: 60_000 });
  await page.keyboard.press("Tab");
  check("the password field takes focus", (await focused()).id === "password");
  await page.keyboard.type(profile.password);
  await page.keyboard.press("Enter");
  await gate.waitFor({ timeout: 60_000 });
  check("Tab focuses a profile", await walk("Tab", (f) => f.label === profile.name), JSON.stringify(await focused()));
  const ring = await page.evaluate(() => {
    const avatar = document.activeElement?.querySelector<HTMLElement>("span[aria-hidden]");
    const style = avatar && getComputedStyle(avatar);
    return style ? `${style.outlineStyle} ${style.outlineWidth} ${style.filter}` : "";
  });
  check("the focused avatar shows a ring and a glow", (await focused()).visible && /^solid 3px drop-shadow/.test(ring), ring);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/gate-focus.png` });

  // 2. The password once: the browser keeps a device token.
  await page.keyboard.press("Enter");
  await page.getByRole("link", { name: "Krida home" }).first().waitFor({ timeout: 60_000 });
  const device = await page.evaluate(() => localStorage.getItem("krida.device"));
  check("a password sign-in stores a device token", /^[0-9a-f]{64}$/.test(device ?? ""));

  // 3. Settings → PIN.
  await page.goto(`${base}/settings/pin`);
  await page.getByRole("heading", { level: 1, name: "PIN", exact: true }).waitFor();
  await page.locator("#pin").click();
  await page.keyboard.type(PIN);
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Change PIN" }).waitFor();
  check("Settings says the PIN is on", await page.getByLabel("New PIN", { exact: true }).isVisible());
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/settings-pin.png` });
  await page.getByText(/^PIN (set|changed)/).waitFor({ state: "detached", timeout: 15_000 });

  // 4. Switching profiles keeps this account on the device.
  await page.goto(`${base}/settings/account`);
  await page.getByRole("button", { name: "Switch profile" }).click();
  await gate.waitFor();
  check("switching profiles keeps the device token", (await page.evaluate(() => localStorage.getItem("krida.device"))) === device);

  // 5. Enter a wrong PIN and then the right one with the keyboard.
  await page.goto(base);
  await page.getByRole("button", { name: profile.name, exact: true }).click();
  const pad = page.getByRole("group", { name: "PIN pad" });
  await pad.waitFor();
  check("the profile opens the number pad, not the password", (await page.getByRole("textbox", { name: "Password" }).count()) === 0);
  check("the pad starts on 1", (await focused()).label === "1", JSON.stringify(await focused()));
  const keys = await pad.getByRole("button").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label") ?? (el as HTMLElement).innerText));
  check("the keys are 1 to 9, then Back, 0, Delete", JSON.stringify(keys) === JSON.stringify(["1", "2", "3", "4", "5", "6", "7", "8", "9", "Switch profile", "0", "Delete"]), keys.join(" "));
  check("the pad fits the desktop window", await fits(page));
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/keyboard-pin-pad.png` });

  await page.keyboard.type("1111");
  const wrong = page.getByText("Wrong PIN. Try again.");
  await wrong.waitFor();
  check("the dots shake on a wrong PIN", (await page.locator(".shake").count()) === 1);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/keyboard-pin-wrong.png` });
  check("a wrong PIN leaves focus on the pad", (await focused()).label === "1");

  await page.keyboard.type(PIN);
  await page.getByRole("link", { name: "Krida home" }).first().waitFor({ timeout: 30_000 });
  check("the right PIN lands on Home", new URL(page.url()).pathname === "/", page.url());
  await page.screenshot({ path: `${out}/keyboard-home.png` });

  // 6. The same pad by pointer, on a computer and a phone.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${base}/settings/account`);
  await page.getByRole("button", { name: "Switch profile" }).click();
  await gate.waitFor();
  await page.goto(base);
  await page.getByRole("button", { name: profile.name, exact: true }).click();
  await pad.waitFor();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/desktop-pin-pad.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  check("the pad fits a phone", await fits(page));
  await page.screenshot({ path: `${out}/phone-pin-pad.png` });
  for (const digit of PIN) await pad.getByRole("button", { name: digit, exact: true }).click();
  await page.getByRole("link", { name: "Krida home" }).first().waitFor({ timeout: 30_000 });
  check("tapping the right PIN signs in on a phone", new URL(page.url()).pathname === "/");

  // 7. Sign out, then replay the old device token. The gate checks trust before offering a PIN.
  await page.goto(`${base}/settings`);
  await page.getByRole("button", { name: "Sign out" }).click();
  await email.waitFor();
  check("signing out clears the device token", (await page.evaluate(() => localStorage.getItem("krida.device"))) === null);
  await page.evaluate(token => localStorage.setItem("krida.device", token!), device);
  await page.goto(base);
  await email.waitFor();
  check("a revoked device gets no PIN pad", await pad.count() === 0);
  check("and the browser forgets it", (await page.evaluate(() => localStorage.getItem("krida.device"))) === null);

  finish();
} finally {
  await browser.close();
}

/** Nothing past the screen's edges: no sideways scroll, and the pad's last row on screen. */
async function fits(page: Page) {
  return page.evaluate(() => {
    const keys = [...document.querySelectorAll('[aria-label="PIN pad"] button')];
    const last = keys.at(-1)?.getBoundingClientRect();
    return document.documentElement.scrollWidth <= innerWidth && !!last && last.bottom <= innerHeight;
  });
}
