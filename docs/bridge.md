# The bridge: every name the page and the apps share

The Android app and Krida for Windows load the live site and talk to it by name. A name that differs on one side
fails silently: the call does nothing, the event never arrives. Change a name on both sides in one commit, and update
this list.

Rules:
- Installed APKs call the site that's live today, and the live site calls APKs installed months ago. Never remove or
  rename an Android method; add a new one, make it optional (`?`) in the TypeScript type, and check for it before
  calling (`android.insets?.()`).
- Ship the web side before handing out an APK or installer that needs it (`android/README.md`).
- In a browser `android` and `desktopApp()` are null. Every call site handles null.

## Android: `window.KridaAndroid`

Kotlin: `android/app/src/main/java/tv/krida/app/Bridge.kt`. TypeScript: the `Bridge` type in `src/platform/android.ts`.

| Method | Since | Called from | What it does |
| --- | --- | --- | --- |
| `version(): string` | 1.0 | nothing yet | The app's version name. Not in the TypeScript type. |
| `insets(): string` | 1.1 | `src/platform/android.ts` | JSON `{top, right, bottom, left}` in CSS px. Missing in 1.0. |
| `haptic(kind)` | 1.0 | `src/ui/haptics.ts` | `tick`, `detent`, `press`, `confirm`, `reject` |
| `getBrightness(): number` | 1.0 | `src/features/player/touch.ts` | 0 to 1 |
| `setBrightness(level)` | 1.0 | `touch.ts`, `androidPlayer.ts` | 0 to 1 |
| `resetBrightness()` | 1.0 | nothing (setPlayer(false) resets it) | Kept for old sites |
| `getVolume(): number` | 1.0 | `touch.ts` | Media volume, 0 to 1 |
| `setVolume(level): number` | 1.0 | `touch.ts` | Answers the step it landed on |
| `setPlayer(on)` | 1.0 | `androidPlayer.ts` (`useAndroidWatching`, the whole room) | Sideways, black, bars hidden, volume keys show Krida's meter |
| `setPlaying(playing)` | 1.0 | `androidPlayer.ts` | Keeps the screen on; picture-in-picture button state |
| `setVideoSize(w, h)` | 1.0 | `androidPlayer.ts` | Shape of the picture-in-picture window |
| `setOrientation(kind)` | 1.0 | `src/ui/fullscreen.ts` | `landscape` or `any`; ignored while `setPlayer(true)` |
| `canPictureInPicture(): boolean` | 1.0 | `androidPlayer.ts` | |
| `enterPictureInPicture()` | 1.0 | `androidPlayer.ts` | |

Events, app to page: a `krida-android` `CustomEvent` on `window` (`emit` in `MainActivity.kt`, `onAndroid` in
`src/platform/android.ts`). `detail.type` is one of:

| `type` | Fields | When |
| --- | --- | --- |
| `insets` | `top`, `right`, `bottom`, `left` | The bars, cutout or keyboard change |
| `volume` | `value` | A volume key changed the level |
| `pip` | `on` | Picture in picture opened or closed |
| `media` | `action`: `toggle` or `pause` | The small window's button; leaving the app |

Hooks the page sets on `window` for the app: `kridaBack()` (`src/platform/android.ts`) answers the Back button. True means the
page used it (closed a sheet, left full screen); false lets the app go back a page.

Page CSS: the app's insets become `--android-inset-*`, which `src/styles.css` turns into `--inset-*`. Use `--inset-*`,
never `env(safe-area-inset-*)`: the WebView reports env() as 0 on some versions.

## Windows: `window.kridaDesktop` and Tauri

Rust: `desktop/src-tauri/src/main.rs` (the `BRIDGE` script and `generate_handler!`) and `desktop/src-tauri/src/mpv.rs`
(the commands). TypeScript: `src/platform/desktop.ts` and `src/features/player/desktop.ts`.

`window.kridaDesktop`, set by the `BRIDGE` script: `version`, `home` (the start page), `fullscreen(on)`.
`window.__TAURI__` lends `core.invoke` and `event.listen`.

| Command | Arguments | Called from |
| --- | --- | --- |
| `mpv_frame_light` | `level`; answers how lit each row and column of the frame showing is (app 0.1.2 and later) | `desktop.ts` |
| `mpv_load` | `url`, `start`, `paused`, `aid?`, `title?` | `src/features/player/desktop.ts` |
| `mpv_seek` | `time` | `desktop.ts` |
| `mpv_set` | `name`, `value` (an mpv property) | `desktop.ts` |
| `mpv_stop` | none | `desktop.ts` |

Events, app to page: Tauri event `mpv`, payload either `{ name, value, time }` (a property changed; `time-pos` every
tick) or `{ event, reason?, error?, time? }` (`exit` when mpv stops or didn't start).
