import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Network } from "./network.ts";
import type { Capture } from "./walk.ts";

/**
 * Base walks kept between runs. The base side of the gate is a commit, so walking it again gives the same screens:
 * while you fix one thing after another, only your working tree needs a new walk. The folder is the main checkout's, so
 * every worktree that compares with the same commit shares one walk.
 *
 * A walk is reused only when everything that shaped it is the same: the commit, the gate's own code, the browser, the
 * time pages see, every outside response it read, and the day (screens show dates from the backend's real clock).
 */
type Saved = { captures: Capture[]; responses: Record<string, string> };

const KEEP = 4;

export function walkKey(parts: { sha: string; browser: string; recordedAt: number; day: string; gate: Record<string, string> }) {
  const gate = Object.entries(parts.gate).sort(([a], [b]) => (a < b ? -1 : 1));
  return createHash("sha1").update(JSON.stringify([parts.sha, parts.browser, parts.recordedAt, parts.day, gate])).digest("hex");
}

/** The gate's own source: a changed step, seed, stand-in or helper makes different screens from the same commit. */
export function gateSource(repo: string): Record<string, string> {
  const files = [
    ...readdirSync(join(repo, "scripts/regress")).map((name) => `scripts/regress/${name}`),
    "scripts/lib/browser.ts", "scripts/lib/proc.ts",
  ];
  return Object.fromEntries(files.map((file) => [file, readFileSync(join(repo, file), "utf8").replaceAll("\r\n", "\n")]));
}

/** Today here, since that is how pages show dates. */
export const today = () => new Date().toDateString();

/** The saved walk under `key`, with its screenshots put in `shots`; undefined when there is none or an outside response changed. */
export function reuseWalk(store: string, key: string, network: Network, shots: string): Capture[] | undefined {
  const dir = join(store, key);
  if (!existsSync(join(dir, "walk.json"))) return undefined;
  const saved = JSON.parse(readFileSync(join(dir, "walk.json"), "utf8")) as Saved;
  if (!Object.entries(saved.responses).every(([request, hash]) => network.contentHash(request) === hash)) return undefined;
  rmSync(shots, { recursive: true, force: true });
  cpSync(join(dir, "shots"), shots, { recursive: true });
  return saved.captures;
}

/** Keeps a finished walk, and drops all but the newest few. */
export function saveWalk(store: string, key: string, network: Network, shots: string, captures: Capture[]) {
  mkdirSync(store, { recursive: true });
  // Written beside and renamed, so another worktree never reads half a walk.
  const partial = join(store, `${key}.${process.pid}.partial`);
  rmSync(partial, { recursive: true, force: true });
  cpSync(shots, join(partial, "shots"), { recursive: true });
  const responses = Object.fromEntries([...network.answered].sort().map((request) => [request, network.contentHash(request)!]));
  writeFileSync(join(partial, "walk.json"), `${JSON.stringify({ captures, responses } satisfies Saved)}\n`);
  rmSync(join(store, key), { recursive: true, force: true });
  renameSync(partial, join(store, key));
  const walks = readdirSync(store).filter((name) => !name.endsWith(".partial")).map((name) => ({ name, at: statSync(join(store, name)).mtimeMs }));
  for (const { name } of walks.sort((a, b) => b.at - a.at).slice(KEEP)) rmSync(join(store, name), { recursive: true, force: true });
}
