// Stryker's vitest runner can't switch mutants on under vitest 5 (every mutant "survives"), so this uses its command
// runner: vitest per mutant, with the mutant chosen by environment variable.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../", import.meta.url));
const out = `${repo}.artifacts/mutation`;

const TEST_FILES_BY_SOURCE = {
  "convex/lib/watchStatus.ts": ["status", "library", "mine", "properties", "simkl"],
  "convex/lib/titleIds.ts": ["titleIds", "properties", "library", "simkl", "status"],
  "convex/lib/rank.ts": ["rank", "engine", "properties"],
  "convex/lib/parse.ts": ["properties", "engine"],
  "convex/lib/simklOutbox.ts": ["simkl", "library", "status", "titleIds"],
  "convex/lib/stats.ts": ["stats", "library", "properties"],
  "shared/tags.ts": ["properties", "search", "searchUi"],
  "src/features/player/playbackSync.ts": ["playbackSync", "bufferingHold"],
  "src/features/player/skipping.ts": ["skipping"],
  "src/features/search/components/topResult.ts": ["searchUi"],
};

const files = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(TEST_FILES_BY_SOURCE);
mkdirSync(out, { recursive: true });
const rows = [];
for (const file of files) {
  const tests = TEST_FILES_BY_SOURCE[file];
  if (!tests) throw new Error(`No tests listed for ${file} in TEST_FILES_BY_SOURCE (scripts/mutate.mjs)`);
  const name = file.replace(/[/.]/g, "_");
  const config = `${out}/${name}.config.json`;
  writeFileSync(config, JSON.stringify({
    testRunner: "command",
    commandRunner: { command: `node node_modules/vitest/vitest.mjs run ${tests.map((t) => `tests/${t}.test.ts`).join(" ")}` },
    mutate: [file],
    coverageAnalysis: "off",
    concurrency: 3,
    ignorePatterns: ["android", "desktop", ".claude", ".agents", ".krida.local", ".qa", ".artifacts", "dist", "docs", "formal", "public", "workers"],
    reporters: ["json", "html"],
    jsonReporter: { fileName: `.artifacts/mutation/${name}.json` },
    htmlReporter: { fileName: `.artifacts/mutation/${name}.html` },
    tempDirName: ".artifacts/mutation/tmp",
    incremental: true,
    incrementalFile: `.artifacts/mutation/${name}.incremental.json`,
  }, null, 2));
  const started = Date.now();
  const r = spawnSync("npx", ["stryker", "run", config], { cwd: repo, stdio: ["ignore", "ignore", "inherit"] });
  const report = `${out}/${name}.json`;
  if (r.status !== 0 || !existsSync(report)) {
    rows.push({ file, error: `stryker exited ${r.status}` });
    continue;
  }
  const mutants = Object.values(JSON.parse(readFileSync(report, "utf8")).files).flatMap((f) => f.mutants);
  const count = (...s) => mutants.filter((m) => s.includes(m.status)).length;
  const killed = count("Killed", "Timeout");
  const scored = killed + count("Survived", "NoCoverage");
  rows.push({ file, mutants: mutants.length, killed, survived: count("Survived"), score: scored ? Math.round((1000 * killed) / scored) / 10 : null, minutes: Math.round((Date.now() - started) / 6000) / 10 });
}
writeFileSync(`${out}/scores.json`, `${JSON.stringify(rows, null, 2)}\n`);
for (const row of rows) console.log(row.error ? `${row.file}: ${row.error}` : `${row.file}: ${row.score}% (${row.killed} of ${row.killed + row.survived} killed, ${row.mutants} mutants, ${row.minutes} min)`);
