// A Claude Code PreToolUse hook (.claude/settings.json): refuses a shell command that stops processes by name or
// pattern. The pattern also matches the shell running the command, and other threads' servers on this machine.
import { readFileSync } from "node:fs";

const KILL_BY_NAME = /\b(pkill|killall)\b|\|\s*xargs\b[^|\n]*\bkill\b|\$\(\s*(pgrep|pidof)\b[^)]*\)/;

/** What the shell runs: heredoc bodies and quoted text (a commit message, a file being written) are left out. */
const ran = (command) =>
  command
    .replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2(?=\n|$)/g, "")
    .replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, "''");

export function killsByName(command) {
  return KILL_BY_NAME.test(ran(command));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const command = JSON.parse(readFileSync(0, "utf8")).tool_input?.command ?? "";
  if (killsByName(command)) {
    console.error("Stop processes by the PID you captured when you started them (AGENTS.md, Safety), not by name: " +
      "the pattern also matches this shell and other threads' servers. `npm run qa -- down` and `node scripts/dev.mjs stop` " +
      "stop what those started; for a process of your own, keep `$!` and `kill <pid>`.");
    process.exit(2);
  }
}
