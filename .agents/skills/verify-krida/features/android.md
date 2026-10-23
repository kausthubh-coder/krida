# Android app

Krida's Android app (`android/`, `docs/bridge.md`): the live site in a WebView, drawn edge to edge, with the phone's
own brightness, volume, haptics, landscape lock, picture in picture and Back. Read `android/AGENTS.md` first.

## Sub-features

- `android-insets`: the page fills the screen and keeps clear of the status bar, navigation bar and cutout once.
- `android-watching`: Play turns the phone sideways at once and keeps it there through the wait for the stream and
  every episode; leaving turns it upright.
- `android-back`: Back closes the sheet on top, then leaves full screen, then goes back a page.
- `android-player`: swipes set the screen's brightness and the phone's volume; volume keys show Krida's meter;
  leaving the app shrinks the player into picture in picture.

## How to get to it (user POV)

- Open the Krida app on the phone. Every screen of the site is in it.

## Driving it

Preconditions: an emulator or phone on `adb` (a cloud VM without KVM has none; Devin's Android emulator does), the QA
app up (`npm run qa -- up`), JDK 17+ and the Android SDK to build, or the `android-debug-qa` APK from the PR's
"Android app" CI run.

- `node scripts/e2e-android.ts --build` builds the debug APK that opens `http://localhost:5551`, forwards the QA
  app's ports with `adb reverse`, installs it, signs in as `Regress-QA-one` and drives the WebView with Playwright's
  `_android`. It checks `android-insets`, `android-watching` (player mode and sideways from Play, kept while a new
  stream replaces the old one, as between episodes) and `android-back`. `--apk <path>` uses an APK you already have.
- What the app was told comes from its log: `MainActivity.setPlayer` logs `player on` / `player off` under the tag
  `Krida` (`adb logcat -s Krida:I`). The page can't wrap the Java bridge to record calls.
- Screenshots of the phone: `.artifacts/android/` (`home`, `player`, `player-sheet`, `player-new-stream`, `after-leaving`).
- Not scripted: `android-player` (brightness, volume keys, picture in picture). Drive those by hand on the emulator
  (`adb shell input swipe`, `adb shell input keyevent KEYCODE_VOLUME_UP`, `KEYCODE_HOME`) and screenshot.

## Gotchas

- The QA app is a dev build, so React runs each effect twice on mount (`player on`, `off`, `on` as the room opens).
  Compare what the app was told across a step, not from the start.
- A fresh device shows a one-time "Viewing full screen" dialog that takes Back presses; the script turns it off
  (`settings put secure immersive_mode_confirmations confirmed`).
- The QA app's Vite and Convex run on the host; the device reaches them only through `adb reverse`, which the script
  sets up and removes.
- With two devices on `adb` (another project's emulator, or an emulator and a phone), set `ANDROID_SERIAL` to the one
  to drive; the script refuses to guess.
- A release APK opens the live site, not the QA app. Uninstall before switching between release and debug builds
  (the script does).
- Bridge names: a method the page calls must exist in `Bridge.kt` (`tests/platformContract.test.ts`).
