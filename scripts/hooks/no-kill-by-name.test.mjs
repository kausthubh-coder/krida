// node scripts/hooks/no-kill-by-name.test.mjs   (part of npm run check:ci)
import assert from "node:assert/strict";
import { killsByName } from "./no-kill-by-name.mjs";

const refused = [
  'pkill -f "java.*tlc2"',
  'for p in $(pgrep -f "java.*tlc2"); do kill -9 $p; done',
  "ps -eo pid,args | grep '[b]ash.*qa' | awk '{print $1}' | xargs -r kill -9",
  "killall node",
  "kill $(pidof java)",
];
const allowed = [
  "kill 72850", "kill -9 $(cat /tmp/regress.pid)", "pgrep -fa node | head", "npm run qa -- down", "git log --grep=kill",
  "git commit -q -F - <<'EOF'\nIt ended its shell with pkill -f and ps | grep | xargs kill.\nEOF\ngit log -1",
  'git commit -m "no more pkill -f"',
];

for (const command of refused) assert.equal(killsByName(command), true, command);
for (const command of allowed) assert.equal(killsByName(command), false, command);
console.log(`no-kill-by-name: ${refused.length} refused, ${allowed.length} allowed`);
