// Dependencies without the reinstall. `node scripts/lib/deps.ts` (the first step of `npm run check`) and `npm run setup`
// call ensureDependencies: node_modules is kept when it is exactly what package-lock.json asks for, cloned from another
// checkout of this repo that has it (macOS: an APFS clone shares the disk blocks, so it takes no space), and installed
// with npm ci otherwise. Imports nothing from node_modules: it runs before the install.
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

type Package = { version?: string; integrity?: string; optional?: boolean; hasShrinkwrap?: boolean };
type Lock = { packages?: Record<string, Package> };

/**
 * Whether npm's own record of node_modules (node_modules/.package-lock.json) is what the lockfile asks for: every
 * package at the locked version and contents, and none left over. Optional packages for other platforms are never
 * installed, so a missing optional one is fine.
 */
export function sameInstall(lock: Lock, installed: Lock | undefined): boolean {
  if (!lock.packages || !installed?.packages) return false;
  const wanted = lock.packages;
  const have = installed.packages;
  for (const [path, want] of Object.entries(wanted)) {
    if (!path.startsWith("node_modules/")) continue;
    const got = have[path];
    if (!got) {
      if (want.optional) continue;
      return false;
    }
    if (got.version !== want.version || got.integrity !== want.integrity) return false;
  }
  // A package with its own shrinkwrap brings dependencies the lockfile doesn't list.
  const shrinkwrapped = Object.keys(wanted).filter((path) => wanted[path].hasShrinkwrap);
  return Object.keys(have).every((path) => path in wanted || shrinkwrapped.some((parent) => path.startsWith(`${parent}/node_modules/`)));
}

const readLock = (path: string): Lock | undefined => {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Lock;
  } catch {
    return undefined;
  }
};

/** Whether `checkout`'s node_modules is a real folder (not a link to another checkout's) holding what `lock` asks for. */
function has(checkout: string, lock: Lock) {
  const modules = join(checkout, "node_modules");
  return existsSync(modules) && !lstatSync(modules).isSymbolicLink() && sameInstall(lock, readLock(join(modules, ".package-lock.json")));
}

/** This repo's other checkouts, the main one first. */
function otherCheckouts(root: string) {
  const list = spawnSync("git", ["worktree", "list", "--porcelain"], { cwd: root, encoding: "utf8" }).stdout ?? "";
  return [...list.matchAll(/^worktree (.+)$/gm)].map(([, path]) => path.trim()).filter((path) => resolve(path) !== resolve(root));
}

// Caches tools keep inside node_modules. They hold the donor's paths, so they aren't carried over.
const CACHES = [".vite", ".vite-temp", ".vitest-cache", ".tmp", ".cache"];

/** Clones node_modules from a checkout that has the same dependencies. False when there is none or no copy worked. */
function cloneFrom(root: string, lock: Lock) {
  if (process.platform !== "darwin") return false;
  return otherCheckouts(root).some((donor) => has(donor, lock) && cloneModules(root, donor));
}

function cloneModules(root: string, donor: string) {
  const source = join(donor, "node_modules");
  const record = join(source, ".package-lock.json");
  const before = statSync(record).mtimeMs;
  // Built beside the real one and renamed at the end, so an interrupted copy never looks like an install.
  const partial = join(root, ".krida.local/node_modules.partial");
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(join(root, ".krida.local"), { recursive: true });
  const copy = spawnSync("cp", ["-cR", source, partial], { stdio: "ignore" });
  // npm rewrites its record when it installs: a changed one means the donor was reinstalled during the copy.
  const steady = existsSync(record) && statSync(record).mtimeMs === before;
  if (copy.status !== 0 || !steady) {
    rmSync(partial, { recursive: true, force: true });
    return false;
  }
  for (const cache of CACHES) rmSync(join(partial, cache), { recursive: true, force: true });
  rmSync(join(root, "node_modules"), { recursive: true, force: true });
  renameSync(partial, join(root, "node_modules"));
  console.log(`dependencies: cloned node_modules from ${donor}`);
  return true;
}

/** Makes node_modules match package-lock.json. `beforeChange` runs only when it has to be replaced. */
export function ensureDependencies(root: string, beforeChange: () => void = () => {}) {
  const lock = readLock(join(root, "package-lock.json"));
  if (!lock) throw new Error(`No readable package-lock.json in ${root}`);
  if (has(root, lock)) {
    console.log("dependencies: node_modules already matches package-lock.json");
    return;
  }
  beforeChange();
  if (cloneFrom(root, lock)) return;
  console.log("dependencies: npm ci");
  const npm = spawnSync("npm ci --no-audit --no-fund", { cwd: root, stdio: "inherit", shell: true });
  if (npm.status !== 0) throw new Error("npm ci failed");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) ensureDependencies(fileURLToPath(new URL("../../", import.meta.url)));
