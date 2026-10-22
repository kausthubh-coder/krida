# Krida for Windows

`desktop/` is a Tauri 2 app that opens the live site in a window and plays the picture with mpv instead of the
page's `<video>`. Everything apart from playback is the site itself, so the app has every feature the web has as soon
as the site deploys. Parties mix freely: the app, the web and phones share one room clock.

Why mpv: the web plays TorBox's HLS, which for a 4K Dolby Vision film is an 8-bit H.264 re-encode with Dolby Vision
dropped and the audio turned into AAC. The app plays the original file (HEVC 10-bit, Dolby Vision, TrueHD and Atmos),
decoded on the GPU and tone-mapped by libplacebo for whatever screen it's on. `scripts/e2e-desktop-quality.ts`
measures both.

## How it fits together

- **Start page** (`desktop/offline/index.html`): dark at once, moves on to Krida when it answers, says so offline.
  Krida is `https://krida-tv.vercel.app` unless `KRIDA_URL` names another.
- **Bridge** (`BRIDGE` in `desktop/src-tauri/src/main.rs`, run first on every page): sets `window.kridaDesktop`
  (version, home, `fullscreen(on)`), makes the window's full screen follow the page's, and adds F11 and Esc. WebView2
  leaves both keys to the app.
- **mpv** (`desktop/src-tauri/src/mpv.rs`): `mpv.exe` (fetched by `desktop/scripts/fetch-mpv.mjs`, pinned) runs as
  its own process, draws into the app's window under the page, and talks JSON IPC over a named pipe. The page calls
  `mpv_load`, `mpv_seek`, `mpv_set` (an allowlist of properties) and `mpv_stop`, and hears `mpv` events. A job object
  ends mpv with the app. The site is remote, so `capabilities/default.json` lists the origins allowed to call these and
  `build.rs` declares them.
- **The site's side**: `src/data/desktop.ts` tells the app from a browser. In the player,
  `src/features/player/desktop.ts` has `MpvVideo`, which stands in for the `<video>` element with the properties and
  events party sync, skips and the controls use, and `useDesktopStream`, which gets the file's link from
  `desktop:fileLink` and makes the page see-through while mpv plays (`html[data-desktop-video]` in `src/styles.css`,
  outside the CSS layers so it beats `<html class="bg-page">`). In the app, `currentScreen()` says `hdr`, since mpv
  maps HDR to any screen properly.

A change to the site reaches the app with the next deploy. A change under `desktop/` needs a new installer: bump the
version in `desktop/package.json`, `desktop/src-tauri/Cargo.toml` and `tauri.conf.json` together.

Subtitles: the player's menu offers the file's own tracks (TorBox lists them when a stream starts, kept as the
stream's `subtitles`) above OpenSubtitles. mpv draws a file track, set through `sid` and `sub-delay`; Krida draws
OpenSubtitles over the picture as on the web. The web can't show file tracks: TorBox's browser stream carries only
H.264 and AAC, with or without a subtitle index in its URL (checked October 2026).

## Build and release

```sh
cd desktop
npm install
npm run build   # fetches mpv (needs 7z), then the installer:
                # src-tauri/target/release/bundle/nsis/Krida_<version>_x64-setup.exe
gh release create desktop-v<version> src-tauri/target/release/bundle/nsis/Krida_<version>_x64-setup.exe
```

The repo is private, so a release downloads only for its collaborators. The installer isn't signed: Windows
SmartScreen asks once (More info, then Run anyway). It installs per user and needs no admin rights.

## Testing it quietly

The owner keeps working while tests run, so every run is silent and out of sight:

- `KRIDA_SILENT=1` gives mpv no sound device. `KRIDA_WINDOW_POS=-3000,0` puts the window off-screen and unfocused.
  `KRIDA_DATA_DIR` keeps the test's sign-ins apart, and the run from the Krida the owner may have open (without it, a
  second launch hands over to that window and brings it forward). Put it outside the repo, where Vite's file watcher
  doesn't trip on it.
- `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<port>` lets playwright drive the page over CDP.
  Pick a port other than 9339, which the Studi nightly uses.
- `desktop/scripts/capture.ps1` pictures the window even when it's covered or off-screen (`-Client` for the inside).
- Real full screen would take over the screen. Replace `window.kridaDesktop.fullscreen` to record the calls instead;
  Tauri's own `__TAURI__` objects are frozen, so stubbing them silently does nothing.
- `scripts/e2e-desktop.ts` (QA app) and `scripts/e2e-desktop-quality.ts` (dev, real TorBox) are the checks.

## Things learned the hard way

- TorBox answers 429 to a file's links for a while after many reads of the same file in a row. Space out runs.
- A source plays only as fast as the connection: a 74 Mbps remux buffers on a 70 Mbps line in any player. Krida's
  ranking already marks those as buffering and picks a lighter 4K file.
- Node gives each of a host's addresses 250 ms to connect. On a busy Windows machine with no IPv6 that fails against
  Convex; scripts that call it raise the limit with `setDefaultAutoSelectFamilyAttemptTimeout`.
- mpv's own Windows media controls are off: a pause from them would happen behind the party's back.
- mpv's `video-target-params` changes every frame (it carries the live HDR peak); observing it floods the page.
