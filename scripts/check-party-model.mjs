// node scripts/check-party-model.mjs [playback|presence-host|presence-rooms|invites ...] [--without <commit>]
// --without <fix> checks the code as it was before that fix: the check must FAIL then. Needs Java 17+.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const TLA_VERSION = "1.8.0";
const TLA_SHA256 = "5bd7b64db99ae4c6c35f290de5e809c0ee41af43f8699cf696099ffb6452b1e2";
const FIXES = ["4b33638", "8939ce9", "6f0a143", "c77f870", "d55f1fd"];
const CHECKS = ["playback", "presence-host", "presence-rooms", "invites"];
const LIMIT_MS = 10 * 60_000;

const dir = fileURLToPath(new URL("../formal/party/", import.meta.url));
// On disk, not /tmp: TLC writes its states there, and /tmp can be memory.
const work = fileURLToPath(new URL("../.artifacts/tlc/", import.meta.url));
const args = process.argv.slice(2);
const without = args.includes("--without") ? args[args.indexOf("--without") + 1] : undefined;
if (without && !FIXES.includes(without)) throw new Error(`--without takes one of ${FIXES.join(", ")}`);
const chosen = args.filter((a) => CHECKS.includes(a));

const jar = join(homedir(), ".cache", "tla", `tla2tools-${TLA_VERSION}.jar`);
if (!existsSync(jar)) {
  mkdirSync(join(homedir(), ".cache", "tla"), { recursive: true });
  const res = await fetch(`https://github.com/tlaplus/tlaplus/releases/download/v${TLA_VERSION}/tla2tools.jar`);
  if (!res.ok) throw new Error(`Couldn't download the TLA+ tools: ${res.status}`);
  writeFileSync(jar, Buffer.from(await res.arrayBuffer()));
}
if (createHash("sha256").update(readFileSync(jar)).digest("hex") !== TLA_SHA256) throw new Error(`${jar} isn't TLA+ tools ${TLA_VERSION}; delete it`);

let failed = 0;
for (const check of chosen.length ? chosen : CHECKS) {
  let config = readFileSync(join(dir, `${check}.cfg`), "utf8");
  if (without) config = config.replace(`"${without}", `, "").replace(`, "${without}"`, "");
  const meta = join(work, `${check}-${process.pid}`);
  mkdirSync(meta, { recursive: true });
  const cfg = join(meta, `${check}.cfg`);
  writeFileSync(cfg, config);
  const started = Date.now();
  const r = spawnSync("java", ["-XX:+UseParallelGC", "-Xmx400m", "-cp", jar, "tlc2.TLC", "-workers", "2", "-deadlock", "-noGenerateSpecTE",
    "-metadir", meta, "-config", cfg, "PartyRoom.tla"],
  { cwd: dir, encoding: "utf8", timeout: LIMIT_MS, killSignal: "SIGKILL", maxBuffer: 256 * 1024 * 1024 });
  rmSync(meta, { recursive: true, force: true });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  const seconds = Math.round((Date.now() - started) / 1000);
  const states = [...out.matchAll(/([\d,]+) distinct states found/g)].at(-1)?.[1] ?? "?";
  if (r.error) {
    failed++;
    console.log(`FAIL ${check}: ${r.error.message.includes("ETIMEDOUT") ? `no answer within ${LIMIT_MS / 60_000} minutes; shrink the bounds in ${check}.cfg` : r.error.message}`);
  } else if (/No error has been found/.test(out)) {
    console.log(`PASS ${check}: every order of steps holds (${states} states, ${seconds} s)`);
  } else {
    failed++;
    const property = /(?:Invariant|Action property|Temporal properties) (\w+)? ?(?:is|were) violated/.exec(out)?.[1] ?? "see the output";
    const spec = readFileSync(join(dir, "PartyRoom.tla"), "utf8").split("\n");
    // A step taken by a request in flight is named after its whole Next disjunct; its source line says which.
    const trace = [...out.matchAll(/^State \d+: <(\w+(?:\([^)]*\))?) line (\d+)/gm)].map(([, step, line]) =>
      step.includes("(") ? step : spec[Number(line) - 1].trim().replace(/^\\\/\s*/, ""));
    console.log(`FAIL ${check}: ${property} is violated after ${trace.length} steps (${states} states, ${seconds} s):`);
    for (const step of trace) console.log(`  ${step}`);
    if (!trace.length) console.log(out.split("\n").filter((l) => /Error|error/.test(l)).slice(0, 8).join("\n"));
  }
}
process.exitCode = failed ? 1 : 0;
