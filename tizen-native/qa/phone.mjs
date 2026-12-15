// Decode the QR from the rendered screen, never from the login response.
import { execFileSync } from "node:child_process";
import { strict as assert } from "node:assert";
import { launchBrowser } from "../../scripts/lib/browser.ts";
import { baseUrl, qaProfiles, signIn } from "../../scripts/lib/qa.ts";

execFileSync("node", ["tizen-native/qa/render.mjs", "pair"]);
const decoded = execFileSync("uv", ["run", "--with", "pillow", "--with", "zxing-cpp", "python", "-c",
  'import zxingcpp; from PIL import Image; print(zxingcpp.read_barcode(Image.open(".artifacts/native/pair.png")).text)']).toString().trim();
const url = new URL(decoded);
assert.equal(url.origin, new URL(baseUrl()).origin);
assert.equal(url.pathname, "/tv-login");
assert.match(url.search, /^\?code=[0-9a-f]{40}$/);
const [owner, other] = qaProfiles([undefined, undefined]);
const browser = await launchBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  if (process.argv.includes("--account")) await signIn(page, decoded, owner);
  else if (process.argv.includes("--device")) await signIn(page, decoded, other);
  else {
    await signIn(page, decoded, other);
    await page.getByRole("button", { name: "Switch profile" }).click();
    await page.getByRole("button", { name: owner.name, exact: true }).click();
    const password = page.getByRole("textbox", { name: "Password" });
    const usePassword = page.getByRole("button", { name: "Use password" });
    await password.or(usePassword).waitFor();
    if (await usePassword.isVisible()) await usePassword.click();
    await password.fill(owner.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
  }
  const approve = page.getByRole("button", { name: "Sign in on TV" });
  await approve.waitFor();
  await page.getByText(url.searchParams.get("code").slice(0,6).toUpperCase(), { exact: true }).waitFor();
  await page.screenshot({ path: ".artifacts/native/phone.png" });
  await approve.click();
  await page.getByText("Sign-in approved").waitFor();
  await page.screenshot({ path: ".artifacts/native/approved.png" });
} finally { await browser.close(); }
