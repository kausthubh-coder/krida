// Fresh local QA. Follow an invite in a second browser, then manage that household from a phone.
import { strict as assert } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { launchBrowser } from "./lib/browser.ts";
import { qaSession, signIn } from "./lib/qa.ts";
import type { Page } from "playwright-core";

const { url, profiles } = qaSession();
const out = ".artifacts/accounts";
mkdirSync(out, { recursive: true });
const browser = await launchBrowser();
const host = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const errors: string[] = [];
for (const page of [host, phone]) {
  page.setDefaultTimeout(15000);
  page.on("pageerror", error => errors.push(error.message));
}
const click = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
async function shot(page: Page, name: string) {
  await page.waitForTimeout(450);
  await page.getByRole("heading").first().waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: out + "/" + name + ".png" });
  writeFileSync(out + "/" + name + ".txt", await page.locator("body").ariaSnapshot());
}
try {
  await signIn(host, url, profiles[1]);
  await host.goto(url + "/settings/account");
  await click(host, "Copy invite link");
  const link = await host.getByLabel("Invite link", { exact: true }).inputValue();
  assert.equal(new URL(link).origin, url);
  await phone.goto(url);
  await phone.getByLabel("Email", { exact: true }).waitFor();
  await shot(phone, "phone-sign-in");
  await phone.goto(link);
  await phone.getByText(/invited you to Krida/).waitFor();
  await shot(phone, "phone-invite");
  const name = "Screening-QA";
  const email = "screening-qa@example.test";
  await phone.getByLabel("Profile name").fill(name);
  await phone.getByLabel("Email", { exact: true }).fill(email);
  await phone.getByLabel("New password", { exact: true }).fill(profiles[1].password);
  await click(phone, "Create account");
  await phone.getByRole("heading", { name: "Who’s watching?" }).waitFor();
  assert.deepEqual(await phone.locator("main li button").allTextContents().then(a => a.map(t => t.slice(-name.length))), [name]);
  await click(phone, "Manage profiles");
  await click(phone, "Add profile");
  await phone.getByLabel("Profile name", { exact: true }).fill("Kids-QA");
  await click(phone, "Create profile");
  await click(phone, "Edit Kids-QA");
  await phone.getByLabel("Profile name", { exact: true }).fill("Family-QA");
  await phone.getByRole("radio", { name: "Violet" }).click();
  await phone.getByLabel("Four-digit PIN (optional)").fill("0642");
  await shot(phone, "phone-edit");
  await click(phone, "Save");
  await phone.getByRole("button", { name: "Edit Family-QA" }).waitFor();
  await phone.reload();
  await phone.getByRole("button", { name: "Edit Family-QA" }).waitFor();
  await shot(phone, "phone-settings");
  await click(phone, "Switch profile");
  await phone.getByRole("button", { name: "Family-QA", exact: true }).waitFor();
  await shot(phone, "phone-picker");
  await click(phone, "Manage profiles");
  await click(phone, "Edit Family-QA");
  await click(phone, "Delete profile");
  await click(phone, "Delete profile");
  await phone.getByRole("button", { name: "Edit Family-QA" }).waitFor({ state: "detached" });
  await phone.reload();
  await phone.getByRole("button", { name: "Add profile" }).waitFor();
  assert.equal(await phone.getByText("Family-QA").count(), 0);
  await click(phone, "Change password");
  await phone.getByLabel("Current password").fill(profiles[1].password);
  await phone.getByLabel("New password").fill(profiles[1].password + "2");
  await phone.getByRole("dialog").getByRole("button", { name: "Change password" }).click();
  await phone.getByRole("dialog").waitFor({ state: "detached" });
  await host.goto(link);
  await host.getByText("This invite is no longer valid").waitFor();
  await signIn(await browser.newPage(), url, { name, email, password: profiles[1].password + "2" });
  assert.deepEqual(errors, []);
  console.log("PASS single-use invite, private picker, profile edits and deletion, new password on another browser");
} finally { await browser.close(); }
