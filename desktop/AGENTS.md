# desktop/: read this before changing Krida for Windows

A Tauri window around the live site, with mpv playing the picture under a see-through page. Everything except the
picture is the site itself, so most changes belong in `src/`, not here. `docs/desktop.md` has the full story:
building, releasing, testing quietly.

## Files

- `src-tauri/src/main.rs`: the window, which pages stay inside the app, the `BRIDGE` script that sets
  `window.kridaDesktop` (`version`, `home`, `fullscreen`) and makes the page's full screen the window's.
- `src-tauri/src/mpv.rs`: starts mpv, talks to it over a named pipe, the `mpv_*` commands, the `mpv` events.
- The page's side: `src/platform/desktop.ts` (is this the app?) and `src/features/player/desktop.ts` (mpv in place of
  `<video>`).
- Every command and event both sides share: `docs/bridge.md`. Rename one on both sides in one commit.

## Build and check

- It only builds on Windows (`windows-sys`, named pipes). On Linux, `cargo check` fails; that's expected.
- CI (`.github/workflows/desktop.yml`) runs `cargo check`, `cargo clippy -- -D warnings` and `cargo test` on Windows
  when `desktop/` changes.
- On Windows: `cd desktop && npm run dev`; the end-to-end check is `node scripts/e2e-desktop.ts` against the QA app
  (silent, off-screen). A cloud VM can't run it: list it for the owner's laptop.
- Env vars for tests: `KRIDA_URL` (point at a QA app), `KRIDA_DATA_DIR` (own sign-ins, and no handing over to an
  open Krida), `KRIDA_WINDOW_POS`.
