import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../", import.meta.url));
process.chdir(repo);

const ROOTS = ["src", "convex", "api", "server", "shared", "scripts", "tests", "docs", "android", "desktop", "workers", "public", ".agents", ".claude"];
const MISSING_FROM_FRESH_CLONE = /^(\.krida\.local|\.claude\/skills|worktree\.json$|dev\.json$|\.artifacts|\.qa|node_modules|dist|convex\/_generated|android\/app\/build|desktop\/src-tauri\/target)(\/|$)/;
const FILE = /\.(ts|tsx|mjs|js|json|css|md|kt|kts|rs|toml|html|yml|yaml|xml|sh|ps1)$/;
const SUFFIXES_AN_IMPORT_LEAVES_OFF = ["", ".ts", ".tsx", ".js", ".mjs"];
const FOLDERS_ARCHITECTURE_MAPS = ["android", "desktop", "workers", "api", "server", "shared", "convex", "src/app", "src/ui", "src/data", "src/platform"];

const tracked = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n").filter(Boolean);
const docs = tracked.filter((f) => f.endsWith(".md") && !/^docs\/(plans|audits)\//.test(f));

function asPath(mention: string): string | null {
  const text = mention.trim().replace(/:\d+(-\d+)?$/, "").replace(/#.*$/, "");
  if (!text || /[\s<>*{}$…|=]/.test(text) || text.startsWith("/") || /^[a-z]+:/.test(text)) return null;
  const first = text.split("/")[0]!;
  if (text.includes("/")) return ROOTS.includes(first) || first === "." || first === ".." || FILE.test(text) ? text : null;
  return FILE.test(text) && !text.startsWith(".") ? text : null;
}

const onDisk = (path: string, from: string) => SUFFIXES_AN_IMPORT_LEAVES_OFF.some((s) => existsSync(join(repo, from, path + s)));

function endOfATrackedPath(path: string) {
  const tail = path.replace(/^\.\//, "").replace(/\/$/, "");
  return tracked.some((f) => f === tail || f.endsWith(`/${tail}`) || f.includes(`/${tail}/`) || f.startsWith(`${tail}/`));
}

function missingPaths(doc: string) {
  const problems: string[] = [];
  let fenced = false;
  readFileSync(doc, "utf8").split("\n").forEach((line, i) => {
    if (line.trimStart().startsWith("```")) fenced = !fenced;
    if (fenced) return;
    for (const [, mention] of [...line.matchAll(/`([^`]+)`/g), ...line.matchAll(/\]\(([^)\s]+)\)/g)]) {
      const path = asPath(mention!);
      if (!path || MISSING_FROM_FRESH_CLONE.test(path)) continue;
      if (onDisk(path, ".") || onDisk(path, dirname(doc)) || endOfATrackedPath(path)) continue;
      problems.push(`${doc}:${i + 1}  ${path}`);
    }
  });
  return problems;
}

function foldersArchitectureLeavesOut() {
  const architecture = readFileSync("docs/architecture.md", "utf8");
  const features = new Set(tracked.filter((f) => f.startsWith("src/features/")).map((f) => f.split("/").slice(0, 3).join("/")));
  return [...FOLDERS_ARCHITECTURE_MAPS, ...features]
    .filter((folder) => tracked.some((f) => f.startsWith(`${folder}/`)) && !architecture.includes(`${folder}/`))
    .map((folder) => `docs/architecture.md  says nothing about ${folder}/`);
}

const problems = [...docs.flatMap(missingPaths), ...foldersArchitectureLeavesOut()];
if (problems.length) {
  console.error(`check-docs: ${problems.length} problem(s) in the docs. Fix the doc or the path:`);
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log(`check-docs: every path in ${docs.length} docs exists`);
