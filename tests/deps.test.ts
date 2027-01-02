import { expect, test } from "vitest";
import { sameInstall } from "../scripts/lib/deps.ts";

const lock = {
  packages: {
    "": { version: "0.0.0" },
    "node_modules/react": { version: "19.2.8", integrity: "sha512-react" },
    "node_modules/cli": { version: "1.0.0", integrity: "sha512-cli", hasShrinkwrap: true },
    "node_modules/binding-win32": { version: "1.1.5", integrity: "sha512-win", optional: true },
  },
};
const react = { version: "19.2.8", integrity: "sha512-react" };
const cli = { version: "1.0.0", integrity: "sha512-cli" };

test("sameInstall accepts what npm ci leaves: no other platform's packages, and a shrinkwrapped package's own dependencies", () => {
  expect(sameInstall(lock, { packages: { "node_modules/react": react, "node_modules/cli": cli, "node_modules/cli/node_modules/prettier": { version: "3.0.0" } } })).toBe(true);
});

test("sameInstall refuses another version, the same version with other contents, a missing package and a leftover one", () => {
  expect(sameInstall(lock, { packages: { "node_modules/react": { ...react, version: "19.2.7" }, "node_modules/cli": cli } })).toBe(false);
  expect(sameInstall(lock, { packages: { "node_modules/react": { ...react, integrity: "sha512-rebuilt" }, "node_modules/cli": cli } })).toBe(false);
  expect(sameInstall(lock, { packages: { "node_modules/react": react } })).toBe(false);
  expect(sameInstall(lock, { packages: { "node_modules/react": react, "node_modules/cli": cli, "node_modules/lodash": { version: "4.17.21" } } })).toBe(false);
});

test("sameInstall refuses a missing record", () => {
  expect(sameInstall(lock, undefined)).toBe(false);
  expect(sameInstall({}, { packages: {} })).toBe(false);
});
