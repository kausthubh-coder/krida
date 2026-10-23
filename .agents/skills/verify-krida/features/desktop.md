# Krida for Windows

The live site in a Tauri window with mpv playing the picture under a see-through page (`desktop/`, `docs/desktop.md`).
Read `desktop/AGENTS.md` first.

## Sub-features

- `desktop-player`: mpv plays under the page with no HLS; Pause, the timeline, quick skips and Play drive mpv.
- `desktop-fullscreen`: F11 and the player's button take the whole window full screen; Esc leaves.
- `desktop-party`: a party with someone on the web stays in step.

## Driving it

Only on Windows. A Linux machine, a cloud VM or Devin can't run it; list it for the owner's laptop.

- QA app up, then `cd desktop/src-tauri && cargo build`, then `node scripts/e2e-desktop.ts`. It runs silent and
  off-screen with its own data folder, so it never disturbs a Krida someone has open.
- On Linux, `tests/platformContract.test.ts` checks the names the page and the app share, and the "Krida for Windows"
  CI job runs `cargo check`, clippy and `cargo test` on a Windows runner.
