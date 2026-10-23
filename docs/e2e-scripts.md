# End-to-end scripts

The scripts in `scripts/` drive Chrome through playwright-core, or call Convex directly. They share
`scripts/lib/qa.ts`, which refuses a URL that isn't on this machine, a profile whose name has no `-QA-` part (use
names like `Regress-QA-one` or `Ratings-QA-x`) and, for scripts that call Convex, any backend but a local one or dev. A failed check or an uncaught page error ends the run
with exit code 1. Each script's header says what it checks, what it needs and how to run it; this page collects them.

## Where they point

- App: the first argument, else `KRIDA_URL`, else the QA app in `.qa/session.json`, else `http://localhost:$PORT`
  (5173).
- Profiles: names from the arguments, else the QA app's (`Regress-QA-one`, `Regress-QA-two`). Passwords come from the
  QA app, else `KRIDA_QA_PASSWORD`.
- Convex, for scripts that call it: `CONVEX_URL` (and `CONVEX_SITE`), else the QA app's backend, else dev from
  `.env.local`. Only a local backend or dev.
- Screenshots go to `.artifacts/<name>` unless you pass a folder.

## What they need

- **QA app**: `npm run qa -- up` starts a throwaway local backend with two seeded profiles and a dev server. Catalog
  rows need `TMDB_API_KEY` and `MDBLIST_API_KEY` in `.env.local`. It has no TorBox, AIOStreams or Simkl keys, so
  nothing plays there. These scripts also run on dev with `*-QA-*` profiles, except `e2e-library`.
- **Dev**: a dev server on the dev backend and disposable `*-QA-*` profiles (`npx convex run profiles:add`), with
  `KRIDA_QA_PASSWORD`. Anything that plays a stream needs this. Remove the profiles afterwards.
- **Two browsers**: Chrome and Edge, one profile in each.

| Script | Checks | Needs | Arguments |
| --- | --- | --- | --- |
| `e2e-light` | The general check: Home from `/api/rows`, the synced copy in IndexedDB, search, a title's ratings and More like this, a rating surviving a reload, Library, Settings, no old whole-library queries | QA app | `[base] [profile]` |
| `e2e-home-rows` | Rows fill in without moving anything (desktop and phone), every card reachable, Back returns to the same spot, Play prepared only after resting on it, a title fetching its sources once | QA app (`Regress-QA-one` has 31 titles in Plan to watch), or a dev profile with 14 or more | `[base] [profile]` |
| `e2e-home-trailers` | Banner trailer, a poster widening in place into its trailer, the row making room and scrolling back, brushing past opening nothing, phones getting neither; records a video | QA app | `[base] [profile] [outDir]` |
| `e2e-card-actions` | Save and rate from a poster, the Plan to watch badge, Undo, keyboard focus, touch screens never showing the buttons; cleans up after itself | QA app | `[base] [profile] [outDir]` |
| `e2e-ratings` | Exact scores, episode and season scores kept apart, stable Settings cards, rating an untracked movie adding it to Watched, the phone sheet | QA app | `[base] [profile]` |
| `e2e-search-tags` | Tag parsing, typing and chips in step, Back, phone chips and the movie filter, ambiguous title, person and no-results pages, loading, error and retry | QA app | `[base] [profile] [outDir]` |
| `e2e-trailer` | The Trailer button, YouTube playing in the embed, Escape and Close returning focus, the phone layout | QA app | `[base] [profile] [outDir]` |
| `e2e-library` | To rate (scores, Undo, Didn't watch it, the phone sheet), collections on phones, search, sort, filters, genres, Stats and Wrapped, read back from Convex | A local backend (the QA app, or `KRIDA_QA_CONVEX_URL` and `KRIDA_QA_TOKEN`) and a profile there with an unrated finished movie | `[base] [profile]` |
| `e2e-party-panel` | A party picked with the Party panel on desktop and phone: invite, suggest from a title and a poster, chat, countdown, the player, stepping out, back to picking | QA app (two profiles) | `[base] [profileA] [profileB]` |
| `e2e-timeline-preview` | The picture above the timeline, read from the film's own file: the storyboard filling in from Play through the frames Worker (the QA app runs it under `/frames-worker`), and through `/api/frame` when the Worker is down, the keyframe under the pointer matching the video there, each keyframe asked for once, the browser never seeing TorBox's file link, a spot already seen asking for nothing, pictures kept on the device after a reload, never a blank card, the card on screen on a phone | QA app | `[outDir]` |
| `e2e-party-sync` | Two people playing one title together: they start in step, a pause and a seek reach the other with a note naming who, and playing again resumes both in step; then B's segments crawl, the party waits for B with A's picture stopped too, and both carry on in step without B jumping ahead (the stand-in providers' test video) | QA app (two profiles) | `[base]` |
| `e2e-intro-reload` | The intro skips itself when the title opens, but reloading in the middle of it lets it play on (a reload or a join mid-intro used to skip it for everyone) | QA app | `[base]` |
| `e2e-subtitle-memory` | Subtitles picked in one episode are on in the next: French from OpenSubtitles carries over with Shift+N, and so does Off (each episode used to start from the profile's language; the lists come from the real OpenSubtitles addon) | QA app | `[base]` |
| `e2e-solo-stall` | Watching alone, the stream stalls for 7 seconds: no "everyone's waiting for you", and once it loads it carries on from where it stalled instead of jumping ahead by the stall | QA app | `[base]` |
| `e2e-player-touch` | The player on a phone held sideways: a tap shows and hides the controls without pausing, play and the skips in the middle of the picture, a double tap on a side skips 10 seconds and each tap after adds 10, dragging the left side sets brightness and the right side volume (without skipping, pausing or bringing up the controls), holding plays at 2× until the finger lifts, sliding sideways scrubs and lands where it showed, a pinch fills the screen and fits it again, Picture stretching it and fitting it, > and < setting the speed and it holding against the room's clock, Play going full screen and asking for landscape, swiping down the middle leaving and unlocking and swiping up going back, the lock screen's title; held upright, the player turning itself sideways with taps, double taps, slides, the timeline, a sheet and the Party panel (opening above its button, the controls staying put) all working in the turned frame, turning the phone for real putting it back, and leaving ending Play's full screen (plays a VP9 copy of the test video from ffmpeg where the browser has no H.264) | QA app | none |
| `e2e-next-fullscreen` | Play going full screen on a phone held sideways, then Shift+N: the next episode plays, still full screen and still locked to landscape; Back unlocks and ends that full screen (run `e2e-player-touch` first for the test video) | QA app | none |
| `e2e-old-bugs` | Five old bugs that came back once, each the way a person met it: Browse beside the nav's search field opening Search (9505b4a); Enter in the nav opening Search on the titles the suggestions showed while the full answer is still on its way (a4dad31); picking a subtitle not pausing the video (1497fd7); a friend staying "here" throughout on a device whose clock is 20 s fast (ccf62a9); the party menu staying open on a click inside it in WebKit and Firefox (069c4db). The other two are checks in `e2e-player-touch` (speed holding against the room's clock, 618a55c) and `e2e-next-fullscreen` (still sideways after the next episode, 137b699). Search answers are stand-ins, so it needs no TMDB keys | QA app (two profiles), Playwright's WebKit and Firefox | `[sha ...]` (no sha runs every section) |
| `e2e-android` | Krida's Android app on an emulator or phone against the QA app: the WebView fills the screen and clears the status bar once, Play puts the app in player mode and turns the phone sideways, a new stream (as between episodes) keeps both, Back closes the sheet on top and stays in the player, Back again leaves and turns the phone upright. Screenshots in `.artifacts/android/` | QA app, `adb` with a device, an APK built with `-PkridaUrl=http://localhost:5551` (`--build` makes it); `ANDROID_SERIAL` when more than one device is attached | `[--apk <path>] [--build]` |
| `e2e-desktop` | Krida for Windows (`desktop/`): the start page hands over to Krida, F11 and the player's button take the whole app full screen and Esc leaves (calls to the window are recorded, never made), mpv plays under a see-through page with no HLS, Pause, the timeline and Play drive mpv, the Picture menu's crop, stretch, original and fit read back from mpv, three quick skips seek twice (the first at once, the rest gathered into one) without bouncing back, the timeline showing their aim at once and no spinner, a film without black bars left whole, leaving stops it; then the app's own pick, a film with bars built in (the stand-in's 2160p source), untrimmed through an opening shot whose dark edges leave a band in a film's shape and through its first bright seconds, trimmed to its picture once the bars have held for 20 seconds of film, unchanged through a dark scene, and the Picture menu's switch putting the bars back and trimming them again, with mpv's pictures of each; and a party with someone on the web stays in step through a pause, a seek and a resume from either side. Silent, off-screen, in an ultrawide's shape | QA app, a `cargo build` of `desktop/src-tauri` | `[app.exe]` |
| `e2e-desktop-quality` | Krida for Windows on a real TorBox stream of a 4K Dolby Vision film: 3840 wide, GPU decoding, Dolby Vision applied, no stalls or dropped frames, CPU, and a paused frame against a correct render that ffmpeg reads from TorBox, the timeline's picture showing the whole frame at the film's shape; then a party with the web, both paused on the same moment, saved one above the other. Each run reads the same file several times, and TorBox answers 429 for a while if you repeat it back to back | Dev with this branch's functions, `npm run dev -- --shared`, two `*-QA-*` profiles, ffmpeg with libplacebo | `<QA-one> <QA-two> [index[:label] ...]` |
| `shots-landscape` | Screenshots of a phone held sideways (the rail, Home, a title, Search, Library, Settings) and no sideways scroll on any of them | QA app | `[width] [height]` |
| `shots-phone` | Screenshots of a phone held upright (Home, its rows, a title, Search, Library, Settings, the player) with no sideways scroll; a long press on a poster opens its peek and stays on Home, and dragging the peek down closes it; pressing Home on Home goes back to the top; a swipe from the left edge goes back only when installed on an iPhone; Settings on an iPhone explains Install | QA app | `[width] [height]` |
| `make-splash` | Not a check: writes the iPhone launch screens to `public/splash/` and their links into `index.html` | none | none |
| `shots-nav-party` | Screenshots of the nav (390 to 1920, over artwork and scrolled) and the Party panel against a party seeded with a long chat | QA app (two profiles) | `[base] [profileA] [profileB] [outDir] [nav\|party\|all]` |
| `audit-settings` | Critly audit of Settings and Library: screenshots, the design-value inventory (`inventory.js`), focus order, no sideways overflow | QA app | `[base] [profile] [outDir] [tag]` |
| `print-home` | Prints a profile's rows from the old `catalogs.home` query (no browser) | QA app | `[profile]` |
| `e2e-backend` | The stream pipeline without a browser: wrong password refused, sources not leaking URLs, a room preparing, the proxied playlist loading and refusing a bad token | Dev | `<movie\|series> <videoId> [profile]` |
| `e2e-episodes` | Episodes in the player: the panel, focus, E, Play now, Shift+N, the controls fitting from 360px up (one capsule under 832px, two above) and staying put when the panel opens | Dev | `[base] [profile] [outDir]` |
| `e2e-series` | Breaking Bad S1 E1 playing through an audio and a source switch, Next episode playing S1 E2 | Dev, a profile that hasn't started the show | `[base] [profile] [outDir]` |
| `e2e-skips` | Skip intro and the credits countdown on Breaking Bad S1 E2, Skip credits on Interstellar | Dev | `[base] [profile] [outDir]` |
| `e2e-skip-chain` | Attack on Titan S1 E9: recap and intro skipped in one seek, Up next over the credits, Watch credits, moving on to E10 | Dev, or on a PR the frontend run locally against the PR's Convex preview | `[base] [profile] [outDir]` |
| `e2e-party` | A party from a title: the invite, sync after pause, seek and play, chat, subtitles | Dev, two browsers | `[base] [profileA] [profileB] [outDir] [titlePath]` |
| `e2e-party-flow` | A whole party: lobby, invite, queue, switching mid-movie, skip intro, browsing away, auto-advance, back to picking, in sync throughout | Dev, two browsers | `[base] [profileA] [profileB] [outDir]` |
| `shots` | Screenshots for design review: the gate and a wrong password, Home, search, a movie with its sources, a show, Library, Settings | Dev | `[base] [profile] [outDir] [width] [height]` |
| `shots-home` | Screenshots of Home, More like this, an anime title, Home rows in Settings; an anime episode streaming at 1000px and up | Dev, a profile with picks | `[base] [profile] [outDir] [width] [height]` |
| `shots-integrations` | Screenshots of search, title ratings and the Simkl connection; the Simkl connect flow up to Simkl's consent page | Dev, a profile with picks | `[base] [profile] [outDir] [width] [height]` |
| `shots-party` | Screenshots of the player with the Party panel and Episodes, then the lobby, at desktop and phone widths | Dev | `[base] [profile] [outDir]` |
| `shots-personal` | A brand-new profile rating its way to picks, rating from a title, genre and anime search, switching profiles | A brand-new QA profile plus a second one, on the QA app or dev | `[base] <newProfile> [otherProfile] [outDir]` |
| `perf` | Cold loads and interactions timed in Chrome against a production build served on 127.0.0.1 | `npx vite build`, `KRIDA_QA_TOKEN` of a `Perf-QA` dev profile | `[--runs 3] [--play] [--only cold\|interact\|play]` |
| `usage` | Which Convex functions read and write the most, from recent logs (no browser) | Dev; `--prod` only with the owner's go (`docs/ops.md`) | `[--prod] [--history 2000]` |

Run them as `node scripts/<name>.mjs …`, for example `node scripts/e2e-light.mjs` with the QA app up, or
`KRIDA_QA_PASSWORD=… node scripts/e2e-episodes.mjs http://localhost:5174 Episodes-QA-1` on dev.

Gotchas:

- From Git Bash, set `MSYS_NO_PATHCONV=1` when passing `/title/...` paths.
- `npx convex logs` never exits; give it a timeout.
- The party scripts leave a party open if they stop halfway; the next run of `e2e-party-flow` leaves it first.
