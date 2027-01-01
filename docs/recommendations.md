# How recommendations work

Seeds per profile come from four places:

- What the profile watched in Krida. Recent and finished titles count most (30-day half-life).
- What it saved to Plan to watch.
- Its own ratings. Love counts most; Not for me is excluded and pushes similar titles down.
- Its Simkl library. Ratings count most, old history ages slowly, dropped or rated 4 or lower is excluded.

Candidates are the cached catalog rows, TMDB's recommendations for the top 20 seeds, and well-voted titles in each
language the profile watches (`tmdb:lang:*` rows, never shown on Home). Each candidate is scored on:

- how strongly the seeds' fans liked it (TMDB). Lists that cross languages from a regional seed barely count.
- resemblance to the seeds (genres, cast, director, writer)
- quality (MDBList score)
- popularity

That score is weighed by fit: the profile's mix of worlds (anime, Indian cinema, other languages; `cultureOf` in
`server/score.ts`) and era (titles much older than what it watches drift down). Titles under IMDb 6 never make a row; Top
picks and For you two need 6.5. Top picks keep about the profile's mix of anime, films and shows, and skip
franchises it has already watched. Because rows stay in their seed's world.

Picks are then diversified (MMR) and limited to one title per franchise, so a row isn't ten versions of one thing
or three recap films of a show you've seen. Anime seeds (Kitsu ids) use their IMDb id from Simkl for TMDB. Rows: Top picks, Because you watched (×2),
For you and <friend>, and taste-based genre rows. Home also shows Still watching and the Simkl watchlist, TMDB
trending, and the AIOStreams catalogs.

A profile with nothing to go on sees "Make Krida yours" on Home: connect Simkl, or rate a few well-known titles (the
starter set is TMDB's most-voted per genre, `/api/starter`).

Picks are worked out in the browser's refresher (`src/features/home/recsRefresh.ts`): it builds the profile's taste from its
synced tables (`shared/taste.ts`), sends it with the others' tastes (`recs.others`) to `POST /api/recs`, and saves the
rows and the taste (`recs.save`, which rewrites nothing when they're unchanged). It recomputes when the taste's digest
changes (a minute after the last change, at least two minutes apart), when another profile's taste changes (for "For
you and…"), and when picks are 6 hours old (the catalogs move on), a few seconds after Krida opens. Nothing reads a
profile's history from the database for this.

## Claude's picks

Top picks come from Claude for Kausthubh, Sahir and every other profile in Kausthubh's account; for the two friends
"For you and…" does too. Guests never get a list, and a profile with fewer than 2 titles, opened pages and searches
between them waits until it has more. The job `scripts/picks/run.ts` runs on the Mac mini on Mondays and Thursdays
(`box.krida-picks`, commands in `docs/ops.md`). It exports those profiles to a private repo
(`kausthubh-coder/krida-taste`, cloned at `~/box/jobs/krida-picks/taste`), adds title facts, and asks Claude Code for
the two friends' three lists in one conversation (`scripts/picks/prompt.md`), then for each other profile's Top picks
in one of its own (`scripts/picks/person.md`). If one of them fails, the others still publish, and the run exits 1.
Claude runs with `--restricted`: it reads the repo and may run only `./lookup`, which finds titles by name and returns
their real ids.

Claude only writes an answer. The job checks every pick (`scripts/picks/validate.ts`: TMDB knows the id and the name
matches, unseen, IMDb 6.5 or higher, one title per franchise) and publishes the first 24 of each Top picks and 20 of
the shared list with `aiPicks.publish`. The repo keeps each run's lists next to what the algorithm would have shown
(`runs/<date>/`, and `runs/<date>/<name>/` for the household), what became of each past pick
(`people/<name>/past-picks.jsonl`) and taste notes Claude rewrites each run (`people/<name>/notes.md`; add a line and
it follows it).

The browser's refresher still works out the algorithm's rows. `recs.save` lays the stored lists over them
(`convex/lib/aiPicks.ts`), dropping what the person has seen since, and Because you watched rows skip those titles.
Under 6 titles left, or after `aiPicks.clear`, the algorithm's row shows again. Profiles in other accounts never have
a list. To try the job on the QA app, add a profile to the first QA profile's account (a name with `-QA-`), play 2
titles and run `scripts/picks/run.ts --qa --publish`; its repo is `.artifacts/picks/taste`.

The household's profiles rarely rate anything, so their lists also use what they looked for. The site and the Samsung app
send each title page opened and each search to `interests.note`, which keeps one row per title or search for 90 days,
only for an account's other profiles: never its main one, a guest or someone in private mode. The job writes them to
`people/<name>/interests.jsonl`. The Samsung app never works out the algorithm's rows, so for someone who only watches on
the TV these lists are the only personal picks there are.

Private plays never reach the repo, though they still count as seen. The exception is the family's shared viewer
(Changal), which is created in private mode: its plays and searches feed its own list. To see a run: `node --import
./scripts/picks/resolve.mjs scripts/picks/compare.ts --lists <lists.json>` prints the numbers, and with `--head` and
`--out` it builds the side-by-side page.

## Claude's Wrapped

Wrapped in Library can be written by Claude instead of built from the stats. `scripts/picks/wrapped.ts` runs only when
the owner asks (commands in `docs/ops.md`). It reads the profile's history and its computed stats (the `wrapped`
row), writes them to the taste repo as `people/<name>/history.jsonl` and `wrapped/<name>/facts.json` (the stats with
every number rounded the way a chapter may quote it), and asks Claude for 7 to 10 chapters and a persona. Claude runs
with `--restricted` and only reads; its instructions are `scripts/picks/wrapped.md`.

Each chapter has a layout (`cover`, `title`, `titles`, `figure`, `words`), and `scripts/picks/story.ts` checks it
before anything is shown: every title has to be in the history (its name and poster come from there, not from
Claude), and every number written anywhere has to appear in the facts or the history. A chapter that fails is
dropped. If the cover or the persona fails, or fewer than 5 chapters pass, nothing is published. Titles named in the
text without a ref aren't checked; the instructions forbid them. Without `--prod` the script runs against the QA app.

`aiWrapped.publish` stores the result, `wrapped.get` returns it with the stats, and Wrapped shows Claude's chapters
("Written by Claude" in its header) with the persona card at the end. `aiWrapped.clear` brings back the computed one.
