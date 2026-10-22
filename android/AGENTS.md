# android/: read this before changing the Android app

The app is a WebView around the live site plus a bridge to the phone. Most "Android" bugs are in the page, not here:
the page decides what to show, and the app only does what a page can't (real brightness and volume, haptics, the
landscape lock, keeping the screen on, picture in picture, Back, the bars' sizes).

## Files

- `app/src/main/java/tv/krida/app/MainActivity.kt`: the WebView, edge to edge; insets; player mode; Back;
  picture in picture; volume keys; Krida links. `emit(...)` sends events to the page.
- `app/src/main/java/tv/krida/app/Bridge.kt`: `window.KridaAndroid`, the methods the page calls.
- The page's side: `src/platform/android.ts` (the type, events, Back, insets), `src/features/player/androidPlayer.ts`,
  `src/features/player/touch.ts`, `src/ui/haptics.ts`, `src/ui/fullscreen.ts`.
- Every name both sides share, with the version that added it: `docs/bridge.md`.

## Rules learned the hard way

- Insets: the WebView draws edge to edge and the app tells the page the bars' sizes (`insets()` and the `insets`
  event become `--android-inset-*`, then `--inset-*` in `src/styles.css`). Never add margins in Kotlin and never use
  `env(safe-area-inset-*)` in CSS: both together counted the bars twice on a Pixel (36584e2).
- Player mode lasts the whole room, from Play to leaving, through the wait for the stream and every episode:
  `useAndroidWatching` in `Watch.tsx`, not the player (fd10115). `setOrientation` does nothing while it's on.
- Installed APKs call the live site, and the live site calls old APKs. Never remove or rename a bridge method; a new
  one is optional in TypeScript and checked before use. Ship the web side first.
- A change here needs a new APK; a change to the page needs only a deploy.

## Build and check

- CI (`.github/workflows/android.yml`) runs `./gradlew assembleDebug lintDebug` when `android/` changes.
- Locally: JDK 17+ and the Android SDK (`ANDROID_HOME`, or `sdk.dir` in `local.properties`), then from `android/`:
  `./gradlew assembleDebug lintDebug`. A debug build of a dev server: `-PkridaUrl=http://localhost:<port>`.
- What a person sees on a phone (insets, sideways, Back, the player) needs an emulator or a phone:
  `node scripts/e2e-android.ts --build` with the QA app up (`.agents/skills/verify-krida/features/android.md`).
  There's no emulator on a cloud VM without KVM; use Devin's.
