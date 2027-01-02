import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseEnv } from "node:util";
import { freePort, start, waitFor, type Started } from "../lib/proc.ts";

export type Backend = { url: string; siteUrl: string; adminKey: string; pid: number | undefined; stop: () => void };

const LOCAL_URL = /^http:\/\/127\.0\.0\.1:\d+$/;
const LINKED = ["convex", "shared", "node_modules"];

/**
 * A throwaway Convex backend on this machine, running `tree`'s functions with empty tables. It never talks to the dev
 * or production deployments: `workDir` holds its own .env.local and data, and links to the tree's code.
 * Each backend gets free ports of its own, so several worktrees can run one at the same time.
 */
export async function startLocalBackend(tree: string, workDir: string, log?: string): Promise<Backend> {
  removeWorkDir(workDir);
  mkdirSync(workDir, { recursive: true });
  for (const name of LINKED) symlinkSync(resolve(tree, name), join(workDir, name), "junction");
  for (const name of ["package.json", "tsconfig.json"]) copyFileSync(join(tree, name), join(workDir, name));

  // Without a CONVEX_DEPLOYMENT, anonymous mode creates a local deployment in workDir/.convex.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("CONVEX_")));
  const [cloudPort, sitePort] = await Promise.all([freePort(), freePort()]);
  const backend: Started = start(process.execPath, [
    join(tree, "node_modules/convex/bin/main.js"), "dev", "--typecheck", "disable", "--codegen", "disable", "--tail-logs", "disable",
    "--local-cloud-port", String(cloudPort), "--local-site-port", String(sitePort),
  ], {
    cwd: workDir,
    env: { ...env, CONVEX_AGENT_MODE: "anonymous" },
    log,
  });
  try {
    await waitFor("the local Convex backend", () => backend.output().includes("Convex functions ready"), 180_000, backend);
    const local = parseEnv(readFileSync(join(workDir, ".env.local"), "utf8"));
    const url = local.VITE_CONVEX_URL ?? "";
    if (!LOCAL_URL.test(url)) throw new Error(`Expected a local backend URL, got ${url}`);
    return {
      url,
      siteUrl: local.VITE_CONVEX_SITE_URL ?? "",
      adminKey: adminKeyOf(workDir),
      pid: backend.child.pid,
      stop: () => {
        backend.stop();
        removeWorkDir(workDir);
      },
    };
  } catch (error) {
    backend.stop();
    throw error;
  }
}

const adminKeyOf = (workDir: string) =>
  (JSON.parse(readFileSync(join(workDir, ".convex/local/default/config.json"), "utf8")) as { adminKey: string }).adminKey;

/**
 * Sets environment variables on a backend started by startLocalBackend (the stand-in providers' URLs and keys), all in
 * one request: what `convex env set` sends, without starting the CLI once per variable.
 */
export async function setBackendEnv(workDir: string, vars: Record<string, string>) {
  const url = parseEnv(readFileSync(join(workDir, ".env.local"), "utf8")).VITE_CONVEX_URL ?? "";
  if (!LOCAL_URL.test(url)) throw new Error(`Variables are only set on a local backend, not ${url}`);
  const r = await fetch(`${url}/api/update_environment_variables`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Convex ${adminKeyOf(workDir)}` },
    body: JSON.stringify({ changes: Object.entries(vars).map(([name, value]) => ({ name, value })) }),
  });
  if (!r.ok) throw new Error(`Couldn't set ${Object.keys(vars).join(", ")} on the local backend: ${r.status} ${await r.text()}`);
}

/** Unlinks the junctions before deleting, so nothing ever recurses into the tree's own convex/ or node_modules/. */
export function removeWorkDir(workDir: string) {
  if (!existsSync(workDir)) return;
  for (const name of readdirSync(workDir)) {
    const path = join(workDir, name);
    if (lstatSync(path).isSymbolicLink()) unlinkSync(path);
  }
  for (let attempt = 0; ; attempt++) {
    try {
      rmSync(workDir, { recursive: true, force: true });
      return;
    } catch (error) {
      // Windows releases the backend's sqlite file a moment after the process ends.
      if (attempt >= 20) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    }
  }
}
