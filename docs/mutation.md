# Mutation scores: how much the tests notice

`npm run mutate` (`scripts/mutate.mjs`) plants one small bug at a time in a file (flips a condition, empties a block,
changes a number) and runs that file's tests. A planted bug no test fails on survived. The score is killed / (killed +
survived). It's a floor: `TEST_FILES_BY_SOURCE` in the script lists the test files run for each file, and a test
outside that list might have caught a survivor.

Run it by hand, not in CI: all ten files take about 90 minutes on a 4-CPU machine; one file takes under a minute to 40 minutes.

```sh
npm run mutate                                  # every file listed
npm run mutate -- convex/lib/parse.ts           # one file
```

Reports: `.artifacts/mutation/<file>.html` (each survivor, with the code it changed) and
`.artifacts/mutation/scores.json`. Runs are incremental: an unchanged file and its unchanged tests reuse the last result.

## When to use it

- After adding tests for a file: the score should go up. Survivors show what's still unchecked.
- Before trusting a file's tests for a refactor: a low score means the tests won't notice a slip.
- Adding a file: add it to `TEST_FILES_BY_SOURCE` with the test files that exercise it, and a row below.

## Why the command runner

Stryker's vitest runner can't switch mutants on under vitest 5: every mutant "survives" because the active mutant
never reaches vitest's workers. `scripts/mutate.mjs` uses Stryker's command runner instead, which runs vitest once per
mutant with the mutant chosen by an environment variable (`__STRYKER_ACTIVE_MUTANT__`), which vitest's workers see.

## Baseline

Measured 2026-10-22 on the 4-CPU cloud machine, 92 minutes for all ten. Survivors are listed in each file's report.

| File | Score | Killed | Minutes |
| --- | --- | --- | --- |
| `convex/lib/watchStatus.ts` | 89% | 153 of 172 | 5.6 |
| `convex/lib/titleIds.ts` | 84.3% | 75 of 89 | 2.7 |
| `src/features/search/components/topResult.ts` | 72.4% | 89 of 123 | 0.5 |
| `convex/lib/simklOutbox.ts` | 68.5% | 424 of 619 | 13.7 |
| `convex/lib/parse.ts` | 59% | 186 of 315 | 7.1 |
| `shared/tags.ts` | 58.2% | 284 of 488 | 10.2 |
| `src/features/player/skipping.ts` | 55.9% | 33 of 59 | 0.2 |
| `convex/lib/rank.ts` | 49.2% | 243 of 494 | 11.3 |
| `convex/lib/stats.ts` | 39.2% | 666 of 1698 | 39.3 |
| `src/features/player/playbackSync.ts` | 8.7% | 22 of 254 | 3.8 |

`playbackSync.ts`: its two pure functions (`pendingAfterSend`, `echoOf`) score 22 of 22. The other 232 mutants are in
the `useRoomSync` hook, which no unit test renders; the party e2e scripts drive it instead.
