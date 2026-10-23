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
- **The site's side**: `src/platform/desktop.ts` tells the app from a browser. In the player,
  `src/features/player/desktop.ts` has `MpvVideo`, which stands in for the `<video>` element with the properties and
  events party sync, skips and the controls use, and `useDesktopStream`, which gets the file's link from
  `desktop:fileLink` and makes the page see-through while mpv plays (`html[data-desktop-video]` in `src/styles.css`,
  outside the CSS layers so it beats `<html class="bg-page">`). In the app, `currentScreen()` says `app`, and Krida's
  pick goes for the best file rather than the one that survives TorBox's conversion: HDR and Dolby Vision, remuxes
  up to 60 Mbps, lossless audio (`scoreOf` in `convex/lib/rank.ts`). A party gets that pick only when everyone in it
  is in the app.

A change to the site reaches the app with the next deploy. A change under `desktop/` needs a new installer: bump the
version in `desktop/package.json`, `desktop/src-tauri/Cargo.toml` and `tauri.conf.json` together.

Subtitles: the player's menu offers the file's own tracks (TorBox lists them when a stream starts, kept as the
stream's `subtitles`) above OpenSubtitles. mpv draws a file track, set through `sid` and `sub-delay`; Krida draws
OpenSubtitles over the picture as on the web. The web can't show file tracks: TorBox's browser stream carries only
H.264 and AAC, with or without a subtitle index in its URL (checked October 2026). A pick is kept per title on the
device as its language, or off (`subtitleMemory.ts`), so the next episode starts in that language: its own track in
the app, OpenSubtitles on the web.

Picture (fit, crop, stretch, original): the web scales its `<video>`, which can't reach mpv's picture, so in the app
`MpvVideo.setFit` sets mpv's own `panscan` (crop), `keepaspect` (stretch) and `video-unscaled` (original), as Nuvio
and Stremio Kai do. The app allows those from 0.1.1; an older install gets no Picture menu (`mpvFits`), since its
mpv would refuse them.

Black bars built into a film: many widescreen films are stored in a 16:9 frame with black bands above and below, so
on a screen wider than 16:9 the picture is boxed in on all four sides. While a film plays, `MpvVideo` asks the app
how lit each row and column of the frame is every 2 seconds of film (`mpv_frame_light`: mpv's own screenshot of the
decoded frame, read at about 960x540, one at a time), and `bars.ts` settles where the picture ends: the thinnest bars
any frame has shown. A dark frame can only show bars too thick, but a bright shot with dark edges (a street at night,
a lit doorway) looks like bars while it lasts. So bars settle only once they've held for 20 seconds of film with 4
bright frames among them, only one pair is trimmed (above and below, or the sides), and only if the picture left is
within 1% of a shape films are made in. Anything else leaves the film whole, as does a frame lit to its edges. Then
the file's own `video-crop` trims them once, and every Picture mode fits the film without them. The switch is in the
Picture menu, on unless turned off, and remembered on this computer (`krida.trimBars`). The app can from 0.1.2
(`mpvTrims`).

What it can't tell: a shot holding the same film-shaped dark edges for over 20 seconds is trimmed to them. A trim
stays for the whole film, so later IMAX scenes keep the first shape's trim, and burned-in subtitles that first show
in the bar after it are cut. A bright picture lit to the frame's edges (a full-frame studio logo) leaves the film
untrimmed.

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

- `KRIDA_SILENT=1` gives mpv no sound device. `KRIDA_WINDOW_POS=-3000,0` puts the window off-screen and unfocused,
  and `KRIDA_WINDOW_SIZE=1376,576` gives it a screen's shape (an ultrawide's, there). Windows makes no window wider
  than the desktop, so a size past a laptop's screen comes out narrower and loses the shape.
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
- A source plays only as fast as the connection: a 74 Mbps remux buffers on a 70 Mbps line in any player. In the
  app, Krida's ranking marks files over 60 Mbps as buffering and picks a lighter 4K file.
- Node gives each of a host's addresses 250 ms to connect. On a busy Windows machine with no IPv6 that fails against
  Convex; scripts that call it raise the limit with `setDefaultAutoSelectFamilyAttemptTimeout`.
- mpv's own Windows media controls are off: a pause from them would happen behind the party's back.
- mpv's `video-target-params` changes every frame (it carries the live HDR peak); observing it floods the page.
- mpv's `cropdetect` filter refuses frames the GPU decoded ("Impossible to convert between the formats"), and mpv's
  own autocrop script turns GPU decoding off to feed it, which stutters a 4K film. Its screenshot of the frame
  works with GPU decoding, takes 50 to 150 ms for 4K, and dropped no frames in testing.
- A `video-crop` change while playing waits for the frame on screen to finish, and the wakeup for that can be lost
  (mpv's VO loop skips it while a redraw is pending): the picture froze in about a quarter of changes on a file
  without sound, until the next command came. A file with sound never froze in 50 changes, since the audio keeps
  waking mpv. Films have sound.
