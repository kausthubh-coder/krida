# Krida for Tizen .NET

Krida for Samsung TV is an app with a native NUI interface and Tizen Multimedia playback. It targets the 2023 TV platform (Tizen 7.0, .NET API level 10).

## How it is put together

- `App` (one class across `Browse.cs`, `Remote.cs`, `Previews.cs`, `Search.cs`, `Library.cs`, `Pairing.cs`, `Storyboard.cs` and the `*Scene.cs` files) holds the state and turns remote keys into changes. `Draw()` describes the screen as a list of `Layer`s in 1080p coordinates. `Program.cs` is the only Tizen code: it turns layers into NUI views and glides the ones that keep their key between frames.
- Layers with a key keep their place when the scene changes. `Motion.cs` calculates how fast a moving layer is travelling when the next press arrives. `Program.cs` carries that speed into the next move. On Home the wide card's outline never moves. A press shows the new picture under the old one, which fades out over it, and the rest of the row arrives around the outline (`Motion.RowSlide`).
- The selected title requests trailer links independently of its synopsis. On Home it asks for the neighbouring links too. Only the selected trailer plays, after focus settles. Links stay in memory and expire.
- A poster or backdrop is fitted to its view once. Its view never changes size afterwards: it is scaled, and a row's cards have one shape (2:3) in every row for that. Resizing such a view left the picture at its first size on the TV.
- `Scene.cs` has the type sizes, spacing and helpers every screen uses (`T`, `Button`, `Poster`, `Ring`, `Dots`). Use them before adding a number.
- Nothing waits for the network before drawing. Profiles, each profile's Home and Library, the public rows and title details are kept on disk (`Disk.cs`) and shown at once, then replaced when the server answers. Pictures are downloaded once into a disk cache (`Art`) and shown from there.
- A new TV opens on Sign in to Krida. Scan the code with a phone signed in to a personal profile, or enter your account email and password with the remote. Both routes open "Who’s watching?" for that account. The TV remembers the account and starts at the picker next time. A profile with a PIN asks for it every time. "Sign out of this TV" clears the sign-ins and returns to the QR code.
- The timeline's pictures come from `/api/frame?…&jpeg=384`: the same keyframe the site decodes in the browser, decoded on the server (`server/thumb.ts`) because the TV's one video decoder is playing the film. Against a server without that mode the app shows the time instead of pictures. Pausing prepares nearby pictures. Holding an arrow prioritizes the middle picture and fills the strip when you let go.
- A film starts in the profile's languages from Settings on the site (`prefs.audioLang`, `prefs.subLang`), chosen when the file opens and before anything plays (`ChooseTracks`). A choice made in Audio and subtitles is kept on the TV per profile and title, and wins the next time that title plays. The "Play" log line names the audio and subtitles the TV ended up with.
- The app reports failures and a few timings (profiles, Home data, time to the picture, timeline pictures) to `logs:report` with platform `tizen-native`. Read them with `node scripts/logs.mjs --prod`.

## Control a TV from a phone

Choose the same profile on the TV and phone. In Settings, open TV remote. Choose a room and rename it.
Identify shows the room name and a short identifier on the TV. Each phone remembers its own choice.
Tap the TV button on a title or in the solo player to send it to that room. Watch on this phone moves
playback back. Disconnect leaves the TV playing.

To share one video with another profile, open Settings in the TV player and choose Share remote. Your friend
scans the code or enters it in TV remote. Press OK on the TV to allow them, or Back to decline. Remove guest
ends access immediately. Changing video or leaving the profile also ends access.

The native app subscribes to `televisions:inbox` over the Convex sync socket. The Android picker sends a short
UDP broadcast on port 43692. The TV answers with a random identifier for the current session. Android uses it
to put nearby TVs first. Other clients and networks that block broadcasts use the regular profile list.
Both devices need internet access.

## Build and test

From the repository root, with .NET 8, Node, ffmpeg and ffprobe on PATH, run

```sh
npm run build:tizen
npm run qa -- up
dotnet run -c Release --project tizen-native/qa -- --accounts
dotnet run -c Release --project tizen-native/qa -- --accounts --pair
npm run qa -- down
npm run qa -- up --shared-viewers
dotnet run -c Release --project tizen-native/qa -- --slow
dotnet run -c Release --project tizen-native/qa -- --previews
dotnet run -c Release --project tizen-native/qa -- --scrub
dotnet run -c Release --project tizen-native/qa -- --motion
node tizen-native/qa/motion.mjs --check
dotnet run -c Release --project tizen-native/qa
node tizen-native/qa/render.mjs
npm run qa -- down
npm run qa -- up --shared-viewers
dotnet run -c Release --project tizen-native/qa -- --pair
dotnet run -c Release --project tizen-native/qa -- --remote
npm run qa -- down
```

Use a fresh QA session. The test drives the same C# remote and layout code as the TV, on one thread as the TV does, against the disposable local database. It writes progress, a score, a PIN, a profile setting and a Plan to watch entry there, refuses non-local database and playback URLs, and reads public catalogs and episode metadata over the network. It never plays a remote movie; audio and subtitle tracks are simulated.

The runs save their results in `.artifacts/native/`.

- `--previews` checks slow metadata, nearby trailer links, scrolling past cards and returning to a card. It simulates trailer responses and checks the video layer without decoding a movie.
- `--motion` records a walk with the remote. Open `motion.html` to compare the same scenes with the old and current motion. The check catches posters covering text, the outline slipping between cards, Home's outline moving or standing empty, Home showing through another tab and jumps while holding Right. `motion.md` samples positions in that simulation. Use the TV to judge actual playback.

- The main run checks every screen and writes `journeys.md`: how many presses each everyday task takes and how long the screen takes to show, each against a budget. It fails when a task gets longer or slower. Add a row with `Begin()` and `Journey(…)` when you add a flow. It also checks that a press on Home drops no picture and brings none in from nowhere (`Glides`).
- `--slow` delays every request by 700 ms and writes `slow.md`: how long each wait is and what the screen shows meanwhile. It saves those loading screens as `slow-*.json`.
- `--scrub` seeks through a two-hour film in 2.4:1 whose timeline pictures arrive late, one of them never, and writes `scrub.md`: the pictures' shape, how long the one under the marker takes, and how many are there on the next press.
- `--pair` reads the rendered QR code with ZXing and opens the link in a mobile browser. It checks that phone approval leads to the picker. It then opens a different personal profile and checks that only the matching phone session can approve it. Use fresh QA data because the main run leaves a PIN on that profile.
- `--remote` runs the native TV code alongside mobile browsers. It checks room selection, search, casting, guest approval, a busy TV, playback moving both ways and disconnect. The second TV is an idle registration.
- `render.mjs` draws the saved screens as PNGs (`render.mjs slow-home-empty slow-opening` for named ones). They use this machine's fonts and renderer: they show layout, spacing and focus, not Samsung's type or motion.

The SDK produces `bin/Release/tizen10.0/KridaNtv01-0.5.0.tpk` under this directory. The default SDK certificate is for development. Use a Samsung TV signing profile containing the TV's device ID for a real install. Keep the author certificate for subsequent updates. A sideloaded app can't update itself: each version is a new signed install. Bump `version` in `tizen-manifest.xml` and `Api.Build` together.

## TV checks

The host test can't show Samsung's renderer, motion, decoder or Wi-Fi. Check these on the TV.

- On a signed-out TV, check that no names appear before sign-in. Compare the six characters on your phone and TV before approving. Check that the picker appears, then sign out and try the email and password route.
- The profile picker fills the panel. Moving down makes the next profile bigger and brighter. A profile this TV has opened before opens on OK with last time's Home. A profile with a PIN shows the PIN pad and opens on the fourth digit.
- Home opens on a featured title with Play under the remote and More info beside it. Its trailer starts muted after a rest. Down goes to the rows. The selected card is wide with its facts under it. Rows remember their card. Switch between Search, Home and Library. The menu highlight should arrive with its label and the previous page should disappear immediately.
- Try single presses, holds and quick reversals on Home. The wide card's outline should stay exactly where it is on every press, and never stand empty. Left and Right slide the posters one place behind it while the picture inside dissolves into the next and the words under it fade in. On Down and Up the picture dissolves the same way, and the row's name, posters and description settle a short distance into place around it. A held button changes the picture at once, without fades. Posters should never cover the description. The menu stays still. In Library and Search, the outline moves to the card and the wall scrolls only when the outline reaches its last whole row.
- Home and title pages show one public rating when available. Check Letterboxd first, then Rotten Tomatoes critics, then IMDb. A personal rating stays separate on the title page.
- Library: the lists on the left, a wall of posters on the right. OK on To rate opens the score sheet.
- A title page is there on the press. Rate, Plan to watch and Sources change on the press.
- During playback, Left or Right previews with five pictures in the film's own shape, whole; a picture still on its way shows its time. Hold to accelerate. OK plays from the middle picture, Back returns. Down reaches Audio and subtitles, Next episode and Settings. Settings has Source, Subtitle size, Skip intros, Skip recaps, Play next episode, Picture and Start from the beginning. Intros skip themselves when the profile has that on; the credits count down to the next episode and Back stays for them.
- A file with several audio tracks starts in the profile's audio language, with subtitles on when the profile has a subtitle language. Pick another in Audio and subtitles, leave, and play the title again: it starts with what you picked.
- Check a known HDR file and its audio on the actual TV, and Picture → Fill the screen. The resolution comes from the decoder. "Original file" indicates the transport path only.
- Leaving the player is immediate and the position is saved; changing the source resumes there.

## Updates

The native TV app supports solo playback. For a sideloaded update, increase the manifest version, rebuild,
sign with the same Samsung author and install the package over the previous version. Keep the signing
profile and packages tied to individual TVs private. The TV’s Auto Update setting applies to apps distributed
through [Samsung Apps](https://developer.samsung.com/tv-seller-office/guides/applications/tv-app-publication-process.html).
A GitHub download alone cannot install an update on the TV.
