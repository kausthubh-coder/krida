# One title, one id

Plan, October 11, 2026.

**Status (checked October 22): partial.** Merged in #52 on October 11. Still open from "What's left": anime
episodes sent by IMDb id (the code has no `use_tvdb_anime_seasons`), the shared `titleAliases` table, and episodes
across ids. Step 5 and the smaller items weren't rechecked.

**Status (October 11):** steps 6, 1 + 4 and 2 + 3 are built, apart from the shared `titleAliases` table (aliases come from Simkl
only for now). The cleanup is written but not yet run on prod. Step 5 and episode mapping are next. See "What's left"
at the end.

## What happened

"Aharen-san wa Hakarenai" is in Plan to watch twice:

| Card | Id | Where it came from |
| --- | --- | --- |
| Aharen-san wa hakarenai · 2022 · Show | `tt16341212` | Saved in Krida from a page opened by its IMDb id (Home, Search, TMDB) |
| Aharen-san wa Hakarenai · 2022 · Anime | `kitsu:44944` | Simkl's pull about an hour later |

1. Saving sent `{ imdb: tt16341212 }` to Simkl, which matched it to its anime entry.
2. The next pull brought that entry back. For anime, `resolveId` (`convex/simkl.ts:567`) prefers the Kitsu id.
3. `library.fromSimkl` looks titles up by the exact id string, so it inserted a second row.

The link was known the whole time: the Simkl row stores `imdb: "tt16341212"`. Only recommendations use it (`convex/recs.ts:340`).

## The problem

An anime has two ids in Krida: IMDb (Cinemeta, TMDB, Home, Search) and Kitsu (the Kitsu addon, the Simkl import). Every table, query and Simkl write treats each id string as its own title. Your profile has 232 anime under Kitsu ids, and 13 rows are already split across the two ids: 5 in My list, 5 statuses, 6 scores and 2 titles with plays. Sahir's profile has none.

What goes wrong, worst first:

1. **Simkl history can be wiped.** On a tt page, Krida can't see history kept under the Kitsu id.
   - Save an anime you're watching: Krida queues "plan to watch", and Simkl moves the show there.
   - Unsave it: `statusOffWatchlist` (`simkl.ts:800`) finds nothing watched under the tt id, so Krida sends `/sync/history/remove`, which deletes the title with every play.
   - The code path is confirmed. That Simkl applies the tt request to the anime entry is inferred, so check it with a test account.
2. **Wrong episodes go to Simkl.** A tt anime's episodes are sent as `{imdb, season N}`. Simkl keeps each season as its own anime entry, so they land on season 1 or come back `not_found`. The `not_found` check also matches by title (`simkl.ts:1155`), which flags both twins.
3. **The tt page shows none of your data.** No status, score, ticked episodes or resume point, and Play starts at episode 1. Acting on that page creates the twin.
4. **Duplicates on screen.** Library collections, To rate, sidebar counts, nav search suggestions, Search's Best match next to the Anime rail, and Still watching next to Continue watching.
5. **Scores and statuses drift apart.**
   - A score on tt comes back from Simkl on the Kitsu id as a second `feedback` row.
   - A synced tt status is never replaced by later Simkl edits (`applyEntries` clears only the Kitsu id).
   - Removing one twin leaves the other, so you see "Removed" but the title is still listed.
6. **Stats and Wrapped count twice.** Episode keys differ (`kitsu:X:1:5` vs `tt:2:5`), so a Krida play echoed by Simkl counts twice. An anime played via tt also counts as a Show.
7. **Minor issues.**
   - The "Anime" label and filter depend on the id prefix.
   - The two twins have different posters and genres.
   - Kitsu pages get no TMDB info, MDBList ratings or cached artwork (`titles.ts:263,307`).
   - Recs seed the same show twice.
   - Caches and TorBox builds can be paid twice.

## What Nuvio does

Nuvio (NuvioMedia/NuvioMobile, NuvioTV) keeps a full id set on every item (imdb, tmdb, tvdb, simkl, mal, anilist, kitsu…), fills in missing ids when two sources meet, and picks one canonical id. Things to copy:

- Keep all known ids for a title, not one string.
- Treat any shared id as the same title.
- Send Simkl an anime episode either as the single Kitsu id with its flat episode number, or as IMDb + season with `use_tvdb_anime_seasons: true`. Never send the whole id set: shared anidb/anilist ids sent every season to one entry (their PRs #2751, #2765).
- Mark ids that map to several titles as ambiguous instead of guessing.

What Nuvio doesn't solve:
- It never merges local and Simkl data. The library comes from one source at a time, and its local mode would show this same duplicate.
- Its identity logic is spread across many fallbacks and keeps breaking at the edges (open issues #3873, #1871).

Krida merges both sources, so it needs the part Nuvio lacks: one place that decides identity.

## Proposed solution

**Rule:** your data lives under the id Simkl tracks the title by. For anime that's the Kitsu id: each season is its own entry with flat episode numbers, which matches Simkl and the sources. Every other id for the title is an alias that resolves to it.

### 1. One identity module

`convex/lib/titleIds.ts` is browser-safe, like `libraryViews.ts`. It is the only code that decides "same title":

- `aliasMap(simklRows)` is a pure function. It builds tt → Kitsu from `tracked.imdb`, which the browser already receives in `library.simklRows`, so it costs no new reads.
- `canonicalId(ctx, profileId, id)` is the server version. It needs a new `tracked` index `["profileId", "imdb"]`.
- A shared `titleAliases` table (alias → id, plus a season when one IMDb id covers several Kitsu seasons) covers anime that isn't on Simkl. It's filled from Kitsu meta's `imdb_id` when a Kitsu page loads. Ids are facts about titles, so it isn't per profile.
- An IMDb id that maps to several Kitsu entries (in your data, Seven Deadly Sins: `tt3909224` ↔ `kitsu:8699`, `kitsu:12633`) is marked ambiguous and never merged at title level.

### 2. Canonical ids on write

These resolve the id before writing, so new twins can't be created:

- `library.toggle`
- `changeStatus`
- `ratings.save`
- `feedback.set`
- `progress.mark`
- part ratings

Simkl writes then use the canonical entry's own id: the Kitsu id with flat episodes, or IMDb + season with `use_tvdb_anime_seasons` for ambiguous titles.

### 3. Merge on import, plus a one-time migration

When a Simkl entry arrives as `kitsu:X` with `imdb: tt`:

- Re-key any `tt` rows in `library`, `viewing`, `feedback` and `partRatings` to `kitsu:X`. Keep the earliest added date and the newest score.
- Leave `progress` under its own id: its episode ids differ by format, and resume needs them. It's folded on read instead.
- `removeMissing` and `notPlanned` clean up through aliases.

The same function, run once over existing data, merges today's 13 rows. It runs as a dry run first, listing every merge for you to approve before anything is written to prod.

### 4. Fold on read

`mineFrom`, `overviewFrom`, `toRateFrom`, Still watching, `progress.forTitle`, Wrapped and Stats all go through `aliasMap`. A poster, page or count for either id then shows the same status, score and progress, and Krida plays echoed back by Simkl count once.

### 5. Make it feel like one title

- **Links:** a card or link to a tt anime that maps to one Kitsu entry opens the Kitsu page (`replace`, so Back still works). Ambiguous tt pages stay, and show each season's status.
- **Kitsu pages:** they borrow the IMDb alias's TMDB info, MDBList ratings, cast, trailers and Metahub art, so the page you land on is the richer one.
- **Label:** "Anime" is decided by one rule, used by cards, filters, Stats and scores: a Kitsu id, a Kitsu alias, or Japanese animation.
- **Search:** suggestions and Best match drop a result whose alias is already shown, and the Anime rail carries the same badge.
- **Episodes:** the episode list ticks episodes watched under either id. Kitsu plays already store their IMDb episode (`media.ref`).

### 6. Safety fix first

These ship before any of the above, as a small change of their own:

- Make `statusOffWatchlist`, `listChangePending` and `claimDue` alias-aware, and never send `/sync/history/remove` for a title whose alias has history.
- Drop the title-only match in the `not_found` check.

## Expected behaviour

- Each title has one card in Plan to watch, Watching, Watched, To rate, Search and Stats, with one name, poster and "Anime" label.
- Saving, rating or setting a status from any page of a title updates the same entry, and only one change reaches Simkl.
- Opening an anime from Home or Search shows your status, score, ticked episodes and resume point, and Play continues where you left off.
- Removing a title removes it everywhere and never deletes watch history on Simkl.
- Hours and titles in Stats and Wrapped count once.
- Multi-season anime keeps one entry per season, like Simkl. The series page rolls them up: Watching if any season is in progress, Watched only when all are done.

## Code quality

- Identity is decided in one module, so the rule isn't scattered again (Nuvio's cost).
- Rows are canonical on write. Read-side folding covers progress and older clients, so queries stay simple.
- All changes stay compatible with the live frontend: new index, optional fields, old signatures kept.
- Regression tests in `npm test` with fake Simkl accounts:
  - save tt, then import Kitsu: one row
  - unsave on tt never removes Kitsu history
  - a score round trip leaves one `feedback` row
  - an ambiguous tt is never merged
  - Stats counts a played and echoed episode once
- An e2e check on a disposable dev profile: an anime saved from Search and from the Anime rail shows as one card.

## Order

| Step | Size | Fixes |
| --- | --- | --- |
| 6. Safety fix | Small | History loss, false warnings |
| 1 + 4. Identity module, fold on read | Medium | Every duplicate on screen, Stats, badges; no data changes |
| 2 + 3. Canonical writes, merge on import, migration | Medium | New twins; existing twins merged |
| 5. Links, Kitsu pages borrowing IMDb info, label, Search | Medium | The single-title feel |
| Episode mapping (Simkl `episode_tvdb_id`) | Larger, optional | Ticks across ids for multi-season anime |

## What's left

- **Anime episodes sent by IMDb id.** An anime played from its IMDb page that Simkl doesn't track yet still sends
  `{ imdb, season }` episodes. Add `use_tvdb_anime_seasons: true`, checked against a test account first.
- **Aliases that outlive Simkl.** A shared `titleAliases` table filled from Simkl entries and Kitsu meta's `imdb_id`,
  so a profile without Simkl (Sahir's) gets the same merging, and disconnecting Simkl keeps the link.
- **Step 5:** IMDb links to an anime open its Kitsu page, Kitsu pages borrow the IMDb id's TMDB info, ratings,
  cast and artwork, and one rule decides the "Anime" label.
- **Episodes across ids:** ticks and resume on an IMDb page from history under the Kitsu id, via Simkl's
  `episode_tvdb_id` or Kitsu's `imdbSeason`/`imdbEpisode`.
- **Smaller:** recommendations seed a title once across both ids, and Stats' friend comparison matches scores
  under either id.
