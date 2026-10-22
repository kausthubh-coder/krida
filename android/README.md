# Krida for Android

A Kotlin app (`tv.krida.app`) that opens the live site in a WebView. Every deploy reaches it with no new APK. Only a
change under `android/` needs a new build.

The page is the whole UI, drawn edge to edge. The app tells it the status bar, navigation bar and cutout sizes
(`--android-inset-*`, which `src/styles.css` turns into `--inset-*`), because WebView's own `env(safe-area-inset-*)`
is 0 on some versions and real on others. The app adds what a page can't reach, through `window.KridaAndroid`
(`Bridge.kt`; the page's side is `src/platform/android.ts`, null in a browser): real screen brightness and media volume for the player's
swipes, volume keys that show Krida's own meter, haptics, the landscape lock, keep-screen-on, picture in picture,
back closing sheets, Krida links and the icon's Search and Library shortcuts opening in the app. A new bridge
method only works once the site that calls it is deployed, so ship the web side before handing out an APK that needs
it, and keep old methods (installed APKs keep calling them).

## Build

Needs JDK 17+ and the Android SDK (`ANDROID_HOME`; `local.properties` holds `sdk.dir`, ignored by git).

```sh
cd android
./gradlew assembleRelease   # app/build/outputs/apk/release/app-release.apk, opens https://krida-tv.vercel.app
./gradlew assembleDebug -PkridaUrl=http://localhost:5551   # a debug build on a dev server
```

Raise `versionCode` in `app/build.gradle.kts` for each APK you hand out, or Android refuses to update over it.

## Signing

Release builds are signed with `~/.krida/krida-release.jks`; its passwords are in `~/.krida/android-signing.properties`.
Both stay out of the repo. Back them up: an APK signed with any other key can't update an installed Krida, and the
key's fingerprint is in `public/.well-known/assetlinks.json`, which lets Android open Krida links in the app.

## Testing on the emulator

- `emulator -avd <name> -no-window -no-audio` runs it headless; `adb exec-out screencap -p > shot.png` shows it.
- Vite listens on IPv6 only and `adb reverse` reaches the host over IPv4: run a TCP forward from `127.0.0.1:5552` to
  `[::1]:5551`, then `adb reverse tcp:5551 tcp:5552`. The debug build loads `http://localhost:5551`.
- Debug builds allow Chrome DevTools: `adb forward tcp:9339 localabstract:webview_devtools_remote_$(adb shell pidof tv.krida.app)`,
  then `http://127.0.0.1:9339/json` lists the page to drive over CDP.
- Playback needs `npm run dev -- --shared` and a disposable QA profile on dev (AGENTS.md, Proving a change works).
- Release and debug builds are signed differently: `adb uninstall tv.krida.app` before switching.
