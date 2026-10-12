# Krida: notes for agents

## What it is

Krida is a private streaming site for two friends: Kausthubh and Sahir. Each has a password-protected profile. They
search any movie, show or anime, press Play, and it streams in the browser from the owner's TorBox account. Or they
watch together in a watch party with synced playback, a shared queue, chat and reactions.

It is a Netflix-style app on top of Stremio-style sources:

- **Sources:** an AIOStreams config (cached TorBox results) → TorBox `createstream` → HLS in the browser.
- **Metadata:** Cinemeta (IMDb ids) and the Kitsu addon (anime, `kitsu:` ids).
- **Discovery:** TMDB (search, people, trending, "fans also liked", genre browsing), MDBList (ratings from IMDb,
  Rotten Tomatoes, Metacritic and Letterboxd), and Simkl (each profile's own watch history).
- **Live:** https://krida-tv.vercel.app. Repo `kausthubh-coder/krida`; pushing to `main` deploys the frontend on Vercel.
  Convex prod is `marvelous-hare-564`, dev is `bold-stingray-467`.

Product feel (who uses it, how it should feel, rules) lives in `.critly/intent.md`. Read it before any UI work.

## Stack

Vite 8 + React 19 + TypeScript + Tailwind v4 (tokens in `src/styles.css`, oklch), react-router 8, motion,
sonner, Phosphor icons (`*Icon` names), hls.js. Backend is Convex (queries, mutations, actions, HTTP actions, crons).
Playwright scripts in `scripts/` drive real Chrome for end-to-end checks and screenshots.

## Where things are

| Area | Files |
| --- | --- |
| Profiles, sessions, passwords | `convex/profiles.ts`, `convex/lib/auth.ts`, `src/routes/ProfileGate.tsx`, `src/lib/session.tsx` |
| Stream pipeline | `convex/engine.ts`, `convex/sources.ts`, `convex/lib/providers.ts`, `convex/lib/parse.ts`, `convex/http.ts` (HLS playlist proxy) |
| Rooms and watch parties | `convex/rooms.ts`, `convex/invites.ts`, `convex/messages.ts`, `src/routes/Watch.tsx`, `src/party/*`, `src/player/sync.ts` |
| Episodes in the player (capsule button or More → a side panel in the Party panel's place; E, Shift+N for next) | `EpisodesPanel` / `EpisodesView` in `src/party/panels.tsx`, the capsule and `FOLDS` in `src/party/Player.tsx`, `panel` in `src/routes/Watch.tsx` |
| Party reactions (meme sounds, played on every device in the party) | `src/party/soundboard.tsx`, clips in `src/party/sounds/` (trimmed, normalized to -16 LUFS) |
| Home rows and catalogs | `convex/catalogs.ts` (refresh every 6 h in `convex/crons.ts`), `src/routes/Home.tsx`, `src/lib/homeRows.ts`, `src/lib/useHome.ts` |
| Recommendations | `convex/recs.ts` (seeds, scoring, rows), `convex/titles.ts` (TMDB similar, MDBList ratings) |
| Search and genre browsing | `convex/titles.ts` (`search`, `browse`), `src/routes/Search.tsx` (Browse and results), `src/components/search/NavSearch.tsx` (the field in the dock on every page from 768px: suggestions with your Library first, `/` and Ctrl+K; on the Search page it hands over to the page's own field), `src/components/search/useSearch.ts` (shared query cache) |
| Ratings (1-10, whole title / season / episode) | `convex/ratings.ts`, `convex/feedback.ts` (legacy thumbs), `src/components/taste.tsx` |
| Simkl | `convex/simkl.ts`, `convex/lib/simkl.ts`, `src/routes/ConnectSimkl.tsx`, Settings → Connections |
| One title, two ids (an anime's IMDb and Kitsu ids) | `convex/lib/titleIds.ts` (the rule, used by the server and the browser), `convex/lib/mergeTitle.ts` |
| Library: collections (Plan to watch incl. the Simkl watchlist, Watching, Watched, To rate, On hold, Dropped) with one Filter button (type, genre, decade, score) that follows you between them; genres come from `library.genres` (cached `titleFacts`, read only once the filter is reached for) and missing ones are looked up via `library.fillGenres`, Stats, Wrapped | `convex/library.ts` (`simklRows`, `ownRows`, `progressRows`, `fromSimkl`), `convex/lib/libraryViews.ts`, `src/lib/libraryData.ts`, `convex/wrapped.ts` + `convex/lib/stats.ts`, `src/routes/Library.tsx`, `src/components/library/*` |
| Title page | `src/routes/Title.tsx` |
| Trailers (YouTube, just for the viewer) | `src/lib/trailers.ts`, `src/lib/youtube.ts`, `src/components/trailer.tsx` |
| Muted trailers on Home (behind the banner; a poster you rest on widens into its own) | `src/components/ambientTrailer.tsx`, `src/components/expandingPoster.tsx`, `src/lib/trailerPlayer.ts` (IMDb files, shared YouTube players), `src/lib/trailerSources.ts`, `convex/trailers.ts` + `convex/lib/imdb.ts`, `src/lib/warmRow.ts`, `src/lib/ambient.ts`, Settings → Play trailers on Home |
| Nav (glass dock of icons with tooltips on wide screens, labelled tab bar on phones, back + wordmark on top) | `src/components/nav.tsx`, `src/components/dockTip.tsx`, `src/components/search/NavSearch.tsx` (search inside the dock), `src/components/lens.tsx` (the sliding lens) |
| Pages kept between visits (Home and Library stay mounted, hidden with `<Activity>`) | `src/routes/Pages.tsx`, `src/lib/places.ts` |
| Shared UI | `src/components/ui.tsx` (Button, IconButton, Segmented, EmptyState…), `artwork.tsx`, `rail.tsx`, `sheet.tsx` |
| Liquid glass | `glass`, `glass-thick`, `glass-hover`, `refract`, `lens`, `fold` and `--ease-spring` in `src/styles.css`; refraction (an SVG displacement map per size, Chromium only) in `src/lib/refraction.ts`; Settings → Solid surfaces in `src/lib/surfaces.ts`; scroll edges (`BottomEdge`, the top scrim) in `nav.tsx`; glass interface sounds in `src/lib/sound.ts`. The accent is white, not a hue. To price a glass change, compare GPU and compositor busy time against a `main` build in a Chrome trace (`toplevel` category); frame rates won't show it, headless Chrome holds 60 fps either way |

## How recommendations work

Seeds per profile come from four places:

- What the profile watched in Krida. Recent and finished titles count most (30-day half-life).
- What it saved to My list.
- Its own ratings. Love counts most; Not for me is excluded and pushes similar titles down.
- Its Simkl library. Ratings count most, old history ages slowly, dropped or rated 4 or lower is excluded.

Candidates are the cached catalog rows, TMDB's recommendations for the top 20 seeds, and well-voted titles in each
language the profile watches (`tmdb:lang:*` rows, never shown on Home). Each candidate is scored on:

- how strongly the seeds' fans liked it (TMDB). Lists that cross languages from a regional seed barely count.
- resemblance to the seeds (genres, cast, director, writer)
- quality (MDBList score)
- popularity

That score is weighed by fit: the profile's mix of worlds (anime, Indian cinema, other languages; `cultureOf` in
`recs.ts`) and era (titles much older than what it watches drift down). Titles under IMDb 6 never make a row; Top
picks and For you two need 6.5. Top picks keep about the profile's mix of anime, films and shows, and skip
franchises it has already watched. Because rows stay in their seed's world.

Picks are then diversified (MMR) and limited to one title per franchise, so a row isn't ten versions of one thing
or three recap films of a show you've seen. Anime seeds (Kitsu ids) use their IMDb id from Simkl for TMDB. Rows: Top picks, Because you watched (×2),
For you and <friend>, and taste-based genre rows. Home also shows Still watching and the Simkl watchlist, TMDB
trending, and the AIOStreams catalogs.

A profile with nothing to go on sees "Make Krida yours" on Home: connect Simkl, or rate a few well-known titles (the
starter set is TMDB's most-voted per genre, cached as `tmdb:starter`).

Recompute (`recs.computeAll`) is booked through `bookRecs` (`convex/lib/recsJob.ts`): one pending run, a minute after the
last change (each change pushes it back, up to 10 minutes from the first), at least two minutes apart, stored in the
`jobs` table (not on the profile, which every query reads). It runs after:

- a catalog refresh
- starting or finishing something
- saving to My list
- rating something
- a Simkl sync that changed anything

## Simkl sync (both ways)

All of it lives in `convex/simkl.ts`.

- **Simkl → Krida.** The first import is the full library, one type at a time, with watched episodes
  (`extended=full&include_all_episodes=yes`). If Simkl says `max_items`, it splits by status.
  After that, Krida reads `/sync/activities` and fetches only the buckets that moved (`date_from` deltas,
  ratings delta, ids-only diff for removals).
  - It runs while someone uses Krida: on open and when the tab comes back to the front, at most every 10 minutes
    (`touch`), or on Sync now.
  - Plan-to-watch titles are mirrored into My list (`library.source = "simkl"`).
- **Krida → Simkl.** These changes go into the `syncOutbox` table:
  - finishing a movie or episode
  - marking or unmarking episodes in a title's episode list (`progress.mark`; the check on each row, "Mark season
    watched"). Unmarking removes just that play (`/sync/history/remove` with seasons and episodes), and a pull
    before it's sent keeps the episode unmarked. While rewatching, plays and marks stay in Krida and the list
    counts only this time through.
  - adding to My list
  - removing from My list, only if the title is just planned on Simkl, so no history is lost

  How the outbox behaves:
  - Changes wait 45 s and are sent as one request per kind (`/sync/history`, `/sync/add-to-list`,
    `/sync/history/remove`), at least 1.2 s apart (Simkl allows one write a second).
  - Opposite list changes before sending cancel out.
  - Failures retry with exponential backoff; a change is dropped after 8 attempts or if Simkl rejects it (4xx).
- **Ratings.** The picker saves exact integer scores from 1 to 10. Whole-title scores sync with Simkl, newest wins.
  - `feedback.rating` stores the exact score; `feedback.value` remains a legacy band for old clients.
    Existing thumbs migrate on read to 3, 7, or 9; imported exact scores keep their original number, including 5.
  - Saving a movie score records it in Watched locally and queues a watch event if it was not already completed.
  - Show rating is separate from show status. Watching preserves episode progress. Explicit Done sends a
    whole-show completion. Season/episode scores live in `partRatings`; the selected watched part syncs to Simkl.
  - Rewatching lives in `viewing` and preserves canonical watched episodes. Krida does not send Simkl rewatch
    sessions, which need PRO/VIP, an opt-in and session ids.
  - Statuses Simkl has no list for keep their name in Krida and send the nearest list (`simklListFor`):
    Rewatching shows as Watched, and a movie's Watching or On hold as Plan to watch (Watched if Simkl has it so).
    Nothing is sent when Simkl already has that list, and Simkl reporting it doesn't replace the Krida status.
  - Clearing a score keeps watch history and a null timestamp tombstone. All sends require write-back enabled.
  - Ratings-only deltas patch ratings and dates without replacing episode counts or watch progress.
  - The starter sheet leads with watched-but-unrated Simkl titles.
    It freezes the opening batch until dismissal so saving cannot shift or remove cards under the pointer.
  - A Simkl `not_found` response leaves a visible per-title warning; a 2xx response alone is not proof of acceptance.
- **Scheduling.** All send runs are booked through `book()` (one booking at a time). Queries that need the time
  take it as an argument, because Convex caches query results and a query that reads `Date.now()` can answer stale.
  - The sender claims an immutable batch before HTTP. Editing a claimed row creates a new row, so an old
    acknowledgment cannot delete the newer change. Retried rows keep this protection because a failed response
    does not prove Simkl did not apply the request.
  - Bookings carry a scheduler id and are canceled/replaced when needed. Backoff and exhausted budgets move the
    booking to the allowed time. Turning write-back off pauses pending sends; turning it on resumes them.
  - Disconnect/reconnect drops old-account pending changes. Sync callbacks carry the connection timestamp so an
    old run cannot overwrite a new connection's tokens, imported history, or My list.
  - A batch of thumbs books one pending recommendation refresh per profile.
- **One title, two ids.** An anime opens by its IMDb id from Home, Search and TMDB, and by its Kitsu id from the
  Kitsu addon and the import. When one tracked entry carries an IMDb id (`tracked.imdb`), that id is its alias
  (`convex/lib/titleIds.ts`); an IMDb id shared by several entries (one per season) stays its own title.
  - Choices about the whole title (My list, status, whole-title score) are written under the tracked id and read
    under both; "I didn't watch this" is written under both. Plays, episode marks and season or episode scores stay
    under the id they were made with, since Kitsu entries number episodes flat.
  - Once a pull has landed (`simkl.mergeAfterPull`, so a second season sharing the IMDb id can arrive first), rows
    saved under the IMDb id join the entry (`convex/lib/mergeTitle.ts`). `library.mergeAliases` (a dry run unless
    `dryRun: false`) does the same for rows saved before this existed.
  - The link lives in `tracked`, so disconnecting Simkl drops it: rows keep their Kitsu ids and nothing is lost.
- **Order and conflicts.** Each sync pushes first, then pulls. A pull never overrides a list change that is still
  waiting in the outbox.
- **Budget.** Simkl's allowance is per user (500 a day on free) and shared with their other apps. Krida counts its
  requests (`connections.usage`) and stops at 250 a day. A 429 sets `backoffUntil` from Retry-After.
  A normal day is a handful of requests; the full import is about 4.

## Database reads

Convex bills database bandwidth, and the free plan is easy to pass. Every write re-runs each query that read the
written rows, so:

- Home is three queries (`catalogs.rows`, `catalogs.mine`, `catalogs.friends`, merged by `useHome`). `rows` reads only
  `catalogRows`, the slim display copy of each catalog (`catalogCache` keeps the full rows for the recommender), so
  playback never re-runs it, and reads the Simkl connection only for a profile with no picks yet (Simkl sends write
  to it). `catalogs.home` remains for tabs on an older build.
- The Library, To rate and every poster's status are built in the browser (`src/lib/libraryData.ts`, `MineProvider`)
  from one query per table: `library.simklRows` (the Simkl history, the big one, changed only by syncs),
  `library.ownRows` (statuses, My list, scores, corrections) and `library.progressRows`, with the server's own rules
  (`convex/lib/libraryViews.ts`). A rating re-reads the ratings once, not the whole history in three queries.
  Optimistic updates patch `ownRows`. `library.mine`, `overview` and `toRate` remain for tabs on an older build.
- `simkl.syncState` is the connection and its sync without the library; only Settings reads `simkl.status`, which
  counts the imported titles.
- Stats rebuild (about 1 MB read) only while Stats was opened in the last 15 minutes; otherwise a change hides them
  and they rebuild when Stats is next opened, or overnight (`convex/lib/statsCache.ts`, `wrapped.viewedAt`).
  `wrapped.get` is read only while Stats or Wrapped is shown.
- The starter sheet fetches its batch once (`convex.query`), since it freezes it anyway.
- Party housekeeping (`rooms.sweep`) books itself every 2 minutes while a room is open, with a 15-minute cron behind
  it. Every deployment, previews included, pays for each cron run with nobody watching.
- Playback writes progress at most once a minute and sends it every 30 s (`final` saves on pause, hide and exit keep
  the exact spot).
- Refreshes skip unchanged catalog rows (digest), Simkl syncs skip unchanged entries, unchanged picks aren't
  rewritten, and "More like this" is cached per title for a week (`moreLike`).
- Every `useQuery` goes through convex-helpers' query cache (kept 3 minutes after unmount); cards prefetch their
  title page on hover, and the dock's places their first queries (`src/lib/prefetch.ts`).
- Home's queries and the Library keep their last result in localStorage (`useStoredQuery`, `useStored`,
  `src/lib/stored.ts`), per session and per build, cleared on sign-out, so opening Krida shows them at once while
  the live result loads. Never use it for a query that decides access.
- Before adding a query that reads a whole table or a profile's whole library, check what writes to it and how often.

## Speed

- Play is prepared before it's pressed. A title page fetches the sources its Play button would use (`sources.warm`,
  AIOStreams only). Resting the pointer on any Play button for 300 ms prepares the whole stream, TorBox included
  (`useWarmOnHover` → `rooms.warm`). One fetch per source list and one build per episode run at a time
  (`sourceFetches`, `streamBuilds`); a Play that arrives meanwhile waits for it and shows its step. Source lists can
  be hundreds of KB, so freshness and waiting read `sourceFetches`, never the list.
- A prepared stream starts at once for 3 hours. For 30 days after that (TorBox keeps a file that long after its
  last download), Play restarts the same file with one `createstream` call instead of searching again, and falls
  back to a full build if TorBox has dropped it. Daily crons drop source lists after 2 days and streams nobody
  started in 30 days (`sources.sweep`, `engine.sweep`, batched).
- TorBox re-encodes every file to 8-bit H.264 but keeps HDR as HDR (PQ, BT.2020), and a browser on an SDR screen
  (or an HDR one with HDR off in Windows) squeezes it into SDR dark and dull. So each device sends its screen
  (`dynamic-range`, `src/lib/screen.ts`) with Play, warm-ups, the source list and heartbeats; an SDR screen ranks
  HDR files below SDR copies (`rank.ts`), a room plays SDR if anyone there is on SDR (`screenFor` in `rooms.ts`),
  and prepared streams are kept per screen (`rankedFor`). Test HDR in Chrome with `--force-color-profile=hdr10`.
- Rows render only what's in reach (`Rail`): two cards while far down the page (enough to hold the row's height),
  then about two screens' width, more as they scroll. Posters become springs only when one opens.
- A poster opening into its trailer lays out once, then only moves things (`expandingPoster.tsx`): the row's cards
  glide by FLIP on CSS transitions whose easing is the spring (`String(spring(...))`), which the compositor runs.
  Don't animate a width or a scroll position per frame there.
- Trailers on Home play IMDb's own trailer file in a plain `<video>` when the title has one (about 88% do):
  nothing is drawn over it and it starts in about 0.3 s. `trailers.imdb` asks IMDb's GraphQL API (undocumented;
  it needs `x-imdb-client-name`, and only IMDb's own sites may call it from a browser) for up to 30 titles at once.
  Nothing is stored: the links are signed for about a day, and the browser keeps them until they expire.
  - Otherwise YouTube, cropped like Hayase: the frame is 200 px taller than the picture, so YouTube's title bar and
    logo strip (drawn at the frame's edges) fall outside it, and it shows as soon as it plays. Its pause button in
    the middle stays for the first 3 s of playback; nothing can crop that, and no setting turns it off.
  - The banner and the posters each keep one YouTube player (`trailerPlayer.ts`) and move it into the next slot
    with `moveBefore`, which doesn't reload a frame (re-parenting any other way does). Browsers without
    `moveBefore` get a player per trailer. A poster player is only warmed for rows with a title IMDb lacks.
  - A mouse entering a row asks IMDb about its titles (`useWarmRow`); a rest of 100 ms starts the trailer hidden.
  - Measured on dev (Chrome, 1440 px): a poster opens about 470 ms after the pointer settles and its trailer shows
    about 80 ms later (median 0.55 s; 3.9 s with YouTube alone, which hid until its overlay faded).
- Buttons revealed on hover blur what's behind them only while shown (`data-card` / `data-hover-reveal` in
  `styles.css`). A `backdrop-filter` is a compositor layer even when transparent; Home had hundreds.
- Don't read layout (`offsetLeft`, `getBoundingClientRect`) in a layout effect that runs on navigation: the new
  page is half built, so the browser lays it out twice. The lens (`lens.tsx`) measures on the next frame, and
  only the nav the screen shows is mounted (the dock from 768px, the tab bar below).
- Home and Library are kept (`Pages.tsx`), so going back to them re-runs effects but builds nothing. Rows skip
  layout off screen (`content-visibility: auto` on `Rail`), so measure a row in a ResizeObserver callback, not
  in an effect: reading `scrollWidth` there lays out the row it was skipping (86 ms across Home). Status menus
  build their options only once their trigger is reached for (`watchStatus.tsx`); Home had 600 hidden buttons.
- Switching pages has no fade: one over the whole page composites every glass surface on it per frame and
  dropped frames on each switch. The dock never changes shape on scroll or navigation; the lens is the motion.
- `scripts/perf.mjs` times cold loads and interactions in Chrome against a production build (dev backend, a
  disposable `Perf-QA-*` profile); `--play` adds real TorBox plays. When comparing builds, click the nav by role
  or position: Home has other links to `/library` far down the page, and Playwright scrolls to whichever it finds.

Artwork: `Art` replaces a failed Metahub image (it has none for many regional films) with TMDB's, via
`titles.artwork` (by IMDb id, then exact title), cached in `titleInfo`. Cards show scores through
`src/components/scores.tsx`, built on `publicScores` in `src/lib/scores.ts` (the title page's formats).

Card sizes come from `--poster-w` and `--wide-w` in `styles.css`. From 1024px a poster follows the screen's height
(184px on a laptop, up to 288px), so big and ultrawide screens show larger posters and more of them while keeping
about two and a half rows in view. Grids use the same sizes (`grid-posters`, `grid-wide`), as many columns as fit.

## Rules

- **Secrets stay on the server.** TorBox key, AIOStreams credentials, playback URLs, API keys and Simkl tokens live
  in Convex env or tables and never reach the browser or the repo. Env: `TORBOX_API_KEY`, `AIOSTREAMS_URL`,
  `AIOSTREAMS_UUID`, `AIOSTREAMS_PASSWORD`, `TMDB_API_KEY`, `MDBLIST_API_KEY`, `SIMKL_CLIENT_ID`,
  `SIMKL_CLIENT_SECRET` (set on both dev and prod).
- **People may be watching while you deploy.** Keep backend changes compatible with the frontend that's live (add
  optional fields, keep old function signatures) and deploy Convex before pushing the frontend.
- **Deployments:** Vercel's build command runs `scripts/vercel-build.mjs`. Merges into `main` deploy Convex and the
  frontend together. PR branches use isolated Convex previews with separate profiles and data. On a preview, the
  profile screen can switch to "My real account", which runs the branch's frontend against production
  (`src/lib/backend.ts`); writes are real, so use it only for branches without backend changes. Never give a preview
  build the production deploy key. Previews count toward the Convex team's 40 deployments (shared with its other
  projects) and live 5 days; closing a PR deletes its preview (`.github/workflows/convex-preview-cleanup.yml`, needs
  the `CONVEX_TEAM_TOKEN` repo secret). A preview failing with `DeploymentQuotaReached` means that limit is full. T3 copies the main checkout's `.env.local` into new worktrees without overwriting
  an existing file. Server provider secrets stay in Convex, not in the frontend environment.
- **After a PR merges or closes,** clean up after it in the same session. Delete its remote branch
  (`gh pr merge --delete-branch`, or `git push origin --delete <branch>`), its Convex preview
  (`scripts/delete-convex-preview.mjs`), and its Vercel previews. Leave your own worktree: your thread runs in it.
  To clean up stale worktrees, branches and previews in bulk, use the `cleanup-merged` skill
  (`.claude/skills/cleanup-merged`, also in `.agents/skills/cleanup-merged`). Never remove an open PR's branch or
  previews, a worktree a running thread uses, or one created after you took your list. Back up first.
- **Respect API limits.**
  - Simkl: see "Simkl sync" below. Never poll on a timer, or the client id gets suspended.
  - MDBList: free plan is 1000 requests a day; batch up to 200 ids per POST, and ratings are cached for 7 days.
  - TMDB: no daily cap, but cache id mappings (`titleInfo`).
- **Simkl redirect URLs** registered on the Simkl app are exactly `https://krida-tv.vercel.app/connect/simkl` and
  `http://localhost/connect/simkl`. Local dev on :5173 can start the flow but can't finish it.
- **Design:** use the Critly skill (`.claude/skills/critly`, also in `.agents/skills/critly`) for any UI work. Read
  `.critly/intent.md` first, reuse the tokens and components, and check empty, loading, error and long-content states.
  Copy is sentence case; buttons say what they do.
- Match the surrounding code: short comments that explain why, no dead code, Convex validators for every argument.

## Commands

```sh
npm install
npx convex dev                       # backend against dev (writes .env.local)
npm run dev                          # http://localhost:5173
npx tsc -b && npx oxlint src convex  # typecheck and lint
npm test                            # Convex regression checks with fake accounts and HTTP
npx tsc -p tsconfig.test.json --noEmit
npx convex dev --once --typecheck enable   # push backend to dev once
npx convex deploy -y                 # backend to prod
git push origin main                 # frontend to prod (Vercel)
npx convex run --prod catalogs:refresh     # rebuild catalog rows now (also recomputes picks)
npx convex run --prod profiles:add '{"name":"…","hue":145,"password":"…"}'
npx convex run --prod profiles:resetPassword '{"name":"…","password":"…"}'
npx convex run --prod simkl:resetImport '{"profileId":"…"}'   # next Simkl sync re-imports everything
npx convex run --prod simkl:queue '{"profileId":"…","op":"plan","item":{…}}'   # queue a change as if made in Krida
npx convex run --prod simkl:inspect '{"profileId":"…","path":"/sync/activities"}'   # raw Simkl rows, no tokens
```

End-to-end checks (Chrome via playwright-core) take the base URL and profile passwords as arguments:

- `scripts/shots-personal.mjs`: new profile, ratings, personal picks, genre and anime search, switching profiles.
- `scripts/e2e-ratings.mjs`: exact scores, reported title, independent parts, stable Settings cards, Watched and
  mobile persistence. Requires a disposable `Ratings-QA-*` dev profile and `KRIDA_QA_PASSWORD`; local URLs only.
- `scripts/shots-integrations.mjs`: search, title ratings, Simkl connect.
- `scripts/e2e-trailer.mjs`: the Trailer button, YouTube actually playing in the embed, closing and focus, phone
  layout. Takes a disposable dev profile's name and password.
- `scripts/e2e-home-trailers.mjs`: the banner's muted trailer, a poster widening in place into its trailer once the
  pointer rests on its artwork (spring, neighbours making room, the row scrolling for a poster at its end and back),
  brushing past, resting on or clicking its buttons (opens nothing), phones. Records a
  video. Takes a disposable dev profile's name and password.
- `scripts/e2e-home-rows.mjs`: Home's rows filling in without moving anything (desktop and phone), every card
  reachable (arrows, Tab), Back returning to the same spot, Play prepared only after resting on it, and a title
  page fetching its sources once. Takes a disposable dev profile with a long My list.
- `scripts/e2e-episodes.mjs`: Episodes in the player: the panel (current episode in view, focus in and back, E),
  Play now, Shift+N, and the controls fitting from 360px up with Episodes folded into More. Real TorBox plays on
  a disposable dev profile.
- `scripts/e2e-skip-chain.mjs`: Attack on Titan S1 E9 on a real stream: the recap and the intro it overlaps skip in
  one seek, Up next counts down 5 s over the credits, Watch credits holds it until the end, then it moves on to E10.
  Takes a disposable profile; on a PR, run the frontend locally against the PR's Convex preview (its URL is in the
  Vercel build log), not dev, which other branches share.
- `scripts/e2e-party*.mjs`: two browsers in a synced party.
- `scripts/shots-nav-party.mjs`: the nav (390 to 1920, over artwork and scrolled) and the Party panel against a
  seeded party with a long, event-heavy chat. Two disposable `Nav-QA-*` or `Party-QA-*` dev profiles.

Gotchas:

- From Git Bash, set `MSYS_NO_PATHCONV=1` when passing `/title/...` paths.
- `npx convex logs` never exits; give it a timeout.
