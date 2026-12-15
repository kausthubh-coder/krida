// npm run qa -- up, then node scripts/e2e-account.ts. Use a fresh session for each run.
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { launchBrowser } from "./lib/browser.ts";
import { qaSession, signIn } from "./lib/qa.ts";
import type { Page } from "playwright-core";

const { url, profiles } = qaSession();
const out = ".artifacts/accounts";
mkdirSync(out, { recursive: true });
const browser = await launchBrowser();
const desktop = await browser.newPage();
const phone = await browser.newPage({
  viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1",
});
const errors: string[] = [];
for (const page of [desktop, phone]) {
  page.setDefaultTimeout(15000);
  page.on("pageerror", error => errors.push(error.message));
}
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
async function shot(page: Page, name: string) {
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/${name}.png` });
  writeFileSync(`${out}/${name}.txt`, await page.locator("body").ariaSnapshot());
}
try {
  await signIn(phone, url, profiles[0]);
  await desktop.goto(url);
  await desktop.getByLabel("Email", { exact: true }).waitFor();
  assert.equal(await button(desktop, profiles[0].name).count(), 0);
  await shot(desktop, "sign-in");
  await desktop.getByLabel("Email", { exact: true }).fill(profiles[0].email!);
  await desktop.getByLabel("Password", { exact: true }).fill("wrong");
  await button(desktop, "Sign in").click();
  await desktop.getByText(/Check your email and password/).waitFor();
  await button(desktop, "Sign in with phone").click();
  await desktop.locator("main strong").waitFor();
  await shot(desktop, "desktop");
  const qr = execFileSync("uv", ["run", "--with", "pillow", "--with", "zxing-cpp", "python", "-c",
    'import zxingcpp; from PIL import Image; print(zxingcpp.read_barcode(Image.open(".artifacts/accounts/desktop.png")).text)']).toString().trim();
  assert.equal(new URL(qr).origin, new URL(url).origin);
  assert.match(new URL(qr).search, /^\?code=[a-f0-9]{40}$/);
  await phone.goto(qr);
  await phone.getByText(await desktop.locator("main strong").innerText(), { exact: true }).waitFor();
  await shot(phone, "phone");
  await button(phone, "Sign in on desktop").click();
  await button(desktop, profiles[0].name).waitFor();
  assert.equal(await button(desktop, profiles[1].name).count(), 0);
  await shot(desktop, "picker");
  await button(desktop, profiles[0].name).click();
  await desktop.getByRole("link", { name: "Krida home" }).first().waitFor();
  console.log("Desktop QR decoded and approved by phone");
  await desktop.goto(url + "/settings/account");
  await button(desktop, "Add profile").click();
  await desktop.getByLabel("Profile name", { exact: true }).fill("Cinema-QA");
  await desktop.getByLabel("Four-digit PIN (optional)").fill("0642");
  await button(desktop, "Create profile").click();
  await desktop.getByText("Cinema-QA", { exact: true }).waitFor();
  await desktop.reload();
  await desktop.getByText("Cinema-QA", { exact: true }).waitFor();
  await shot(desktop, "after");
  await button(desktop, "Switch profile").click();
  await button(desktop, "Cinema-QA").click();
  await desktop.getByRole("group", { name: "PIN pad" }).waitFor();
  await desktop.keyboard.type("1111");
  await desktop.getByText("Wrong PIN. Try again.").waitFor();
  await desktop.keyboard.type("0642");
  await desktop.getByRole("button", { name: /Cinema-QA, profile menu/ }).waitFor();
  await desktop.goto(url + "/settings/pin");
  await button(desktop, "Allow one-tap access").click();
  await button(desktop, "Confirm one-tap access").click();
  await desktop.getByText("One-tap access", { exact: true }).waitFor();
  await desktop.getByRole("button", { name: /Cinema-QA, profile menu/ }).click();
  await desktop.getByRole("menuitem", { name: "Switch profile" }).click();
  await button(desktop, "Cinema-QA").click();
  await desktop.getByRole("button", { name: /Cinema-QA, profile menu/ }).waitFor();
  console.log("Created profile persisted, rejected wrong PIN, opened by PIN and then by one tap");
  await phone.goto(url + "/settings/account");
  await button(phone, "Sign out Desktop").waitFor();
  await phone.getByRole("heading", { name: "Signed-in devices" }).evaluate(el => el.scrollIntoView({ block: "center" }));
  await shot(phone, "mobile-account");
  await button(phone, "Sign out Desktop").click();
  await button(phone, "Confirm sign out").click();
  await desktop.getByLabel("Email", { exact: true }).waitFor();
  await desktop.reload();
  await desktop.getByLabel("Email", { exact: true }).waitFor();
  assert.equal(await button(desktop, "Cinema-QA").count(), 0);
  assert.equal(await desktop.evaluate(() => localStorage.getItem("krida.device")), null);
  await phone.reload();
  await button(phone, "Add profile").waitFor();
  assert.equal(await button(phone, "Sign out Desktop").count(), 0);
  console.log("Phone revoked desktop, including one-tap access, and stayed signed in");
  await signIn(desktop, url, profiles[0]);
  await button(phone, "Sign out other devices").click();
  await button(phone, "Confirm sign out").click();
  await desktop.getByLabel("Email", { exact: true }).waitFor();
  await phone.reload();
  await phone.getByText(/This device/).first().waitFor();
  assert.equal(await button(phone, "Sign out other devices").count(), 0);
  assert.deepEqual(errors, []);
  console.log("Signing out all other devices kept only the phone");
} finally { await browser.close(); }
