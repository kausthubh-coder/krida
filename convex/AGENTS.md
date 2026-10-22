# convex/: read this before changing the backend

- Build every mutation from `./functions`, never `./_generated/server` (lint fails otherwise): its triggers record
  each changed row in `changes`, which the browser's synced copy pulls (`sync.ts`, `docs/architecture.md`).
- Public functions are the live frontend's API. Keep their names and arguments; add optional fields only.
  `tests/apiSnapshot.test.ts` fails on a change; update it with `UPDATE_API_SNAPSHOT=1` only when you meant it.
- Before a query that reads a whole table: `docs/database-reads.md`.
- Tests: `npx vitest run tests/<name>.test.ts` (convex-test, no backend needed).
- Changing `rooms.ts`, `lib/rooms.ts` or `invites.ts`: run `node scripts/check-party-model.mjs` (`.agents/skills/verify-party-room/`).

## Simkl

A mistake here can delete watch history that Simkl can't restore. Read `docs/simkl.md` before changing it.

- `simkl.ts` registers the functions; `lib/simklApi.ts` (tokens, the daily budget), `lib/simklPull.ts` (Simkl to
  Krida), `lib/simklOutbox.ts` (Krida to Simkl), `lib/simkl.ts` (parsing).
- Every write to Simkl goes through `enqueue()` in `lib/simklOutbox.ts`. Only that file may build
  `/sync/history/remove` (`scripts/check-boundaries.ts` fails otherwise): built elsewhere from partial data, it wiped
  real history three times.
- A pull never overrides a change still waiting in the outbox: `pending(ctx, profileId, key)` guards each kind
  (`list:<id>`, `status:<id>`, `rate:<id>`, `watched:<id>:...`, `unwatch:<id>`). A new kind of change needs its key
  checked in the pull too.
- Known bug, reproduced as a `test.fails` in `tests/simkl.test.ts` ("a plan in flight, unplanned, failed and planned
  again"): an unplan deletes an in-flight `plan` row, so a failed send leaves nothing to retry. Only the old
  `addToWatchlist` queues `plan` today; app saves go as `status`.
- The sender claims a batch (`inFlight`) before the request. Editing a claimed row makes a new row, so a late answer
  can't delete the newer change.
- Never call Simkl from a cron or a timer: the client id gets suspended. Syncs run when someone opens Krida.
- An anime has an IMDb id and a Kitsu id: `lib/titleIds.ts` decides which one a row is written under.
- Tests: `tests/simkl.test.ts` (pull, outbox, ratings), `tests/titleIds.test.ts` (two ids), `tests/sync.test.ts`.
  They stub `fetch`; nothing reaches Simkl.
