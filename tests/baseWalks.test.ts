import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { reuseWalk, saveWalk, walkKey } from "../scripts/regress/baseWalks.ts";
import type { Network } from "../scripts/regress/network.ts";

const parts = { sha: "fc2eb45", browser: "150.0", recordedAt: 1, day: "Fri Dec 25 2026", gate: { "walk.ts": "a", "seed.ts": "b" } };
const network = (answers: Record<string, string>) =>
  ({ answered: new Set(Object.keys(answers)), contentHash: (key: string) => answers[key] }) as unknown as Network;
const captures = [{ step: "home", aria: "- heading", errors: [], images: [] }];

function folder() {
  const dir = mkdtempSync(join(tmpdir(), "krida-walks-"));
  mkdirSync(join(dir, "shots"));
  writeFileSync(join(dir, "shots/home.png"), "picture");
  return { store: join(dir, "store"), shots: join(dir, "shots"), back: join(dir, "back") };
}

test("a kept walk comes back with its screenshots", () => {
  const { store, shots, back } = folder();
  saveWalk(store, "key", network({ "GET /api/rows": "1" }), shots, captures);
  expect(reuseWalk(store, "key", network({ "GET /api/rows": "1", "GET /api/new": "2" }), back)).toEqual(captures);
  expect(readFileSync(join(back, "home.png"), "utf8")).toBe("picture");
});

test("a walk isn't reused when an outside response it read changed or is gone, or under another key", () => {
  const { store, shots, back } = folder();
  saveWalk(store, "key", network({ "GET /api/rows": "1" }), shots, captures);
  expect(reuseWalk(store, "key", network({ "GET /api/rows": "2" }), back)).toBeUndefined();
  expect(reuseWalk(store, "key", network({}), back)).toBeUndefined();
  expect(reuseWalk(store, "other", network({ "GET /api/rows": "1" }), back)).toBeUndefined();
});

test("the key changes with the commit, browser, recorded time, day and gate source, not with file order", () => {
  const key = walkKey(parts);
  expect(walkKey({ ...parts, gate: { "seed.ts": "b", "walk.ts": "a" } })).toBe(key);
  const others = [{ sha: "a500f6a" }, { browser: "151.0" }, { recordedAt: 2 }, { day: "Sat Dec 26 2026" }, { gate: { "walk.ts": "a2", "seed.ts": "b" } }];
  expect(others.filter((change) => walkKey({ ...parts, ...change }) === key)).toEqual([]);
});
