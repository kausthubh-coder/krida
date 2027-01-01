# Production and ops

**Stop. Everything on this page touches production, or sets it up. Do not run any of it without the owner's explicit
go for that command, in this conversation.** That includes `--prod` commands, deploys, password changes and exports.
Some of these functions (`admin:resetActivity`, `profiles:remove`, `profiles:resetPassword`, `profiles:setPinFor`) wipe or change real data.
On production they refuse to run without `"confirmProd": true` (`convex/lib/deployment.ts`). Worktrees and tests use
the dev backend (`bold-stingray-467`), never these.

## Commands

```sh
npx convex deploy -y                 # backend to prod
git push origin main                 # frontend to prod (Vercel)
node scripts/usage.mjs --prod        # which functions read the most, and the month so far
npx convex run --prod profiles:add '{"name":"…","hue":145,"password":"…"}'
npx convex run --prod profiles:resetPassword '{"name":"…","password":"…","confirmProd":true}'   # also removes the PIN
npx convex run --prod profiles:setPinFor '{"name":"…","pin":"1234","confirmProd":true}'   # 4 digits; works on devices that signed in with the password once
npx convex run --prod simkl:resetImport '{"profileId":"…"}'   # next Simkl sync re-imports everything
npx convex run --prod simkl:queue '{"profileId":"…","op":"plan","item":{…}}'   # queue a change as if made in Krida
npx convex run --prod simkl:inspect '{"profileId":"…","path":"/sync/activities"}'   # raw Simkl rows, no tokens
node scripts/logs.mjs --prod         # what failed in people's browsers and apps, last 24 h (--hours, --kind, --json)
```

`scripts/logs.mjs --prod` is the one exception to the rule above: it only reads the `clientLogs` table, and the owner
gave a standing go (2026-10-23) to run it whenever a bug someone saw needs looking into. Rows are written by
`src/data/log.ts` when something fails (Cinemeta, `/api`, Play, the player, uncaught errors) and kept 14 days.

## Claude's picks

The owner gave a standing go (2026-11-01, "alright push, this ship") for this job alone: it reads profiles' tables on
production and writes only `aiPicks` and `recs` rows, for Kausthubh, Sahir and, since 2027-01-01, the other profiles
in Kausthubh's account. How it works: `docs/recommendations.md`. Log: `~/box/logs/krida-picks.log` and the box
dashboard.

```sh
launchctl kickstart -k gui/$(id -u)/box.krida-picks      # run it now
node --no-warnings --import ./scripts/picks/resolve.mjs scripts/picks/run.ts --household --publish   # only the rest of the account
npx convex run --prod aiPicks:clear '{"confirmProd":true}'   # off: the algorithm's rows return within 6 hours
launchctl bootout gui/$(id -u)/box.krida-picks           # stop the schedule
```

A list that fails changes nothing on that person's Home and tries again at the next slot. The job runs from the main
checkout, so a ship that changes `scripts/picks/` takes effect once that checkout is updated.

### Claude's Wrapped

Runs only when the owner asks for it; there is no schedule. It reads the same tables plus `wrapped` (the computed
stats) and writes only that profile's `aiWrapped` row. How it works: `docs/recommendations.md`, "Claude's Wrapped".

```sh
node --no-warnings --import ./scripts/picks/resolve.mjs scripts/picks/wrapped.ts --prod --person Kausthubh --publish
npx convex run --prod aiWrapped:clear '{"profileId":"<id>","confirmProd":true}'   # back to the computed Wrapped
```

Run it from the main checkout once the change is shipped. Leave out `--publish` to read the result first, in
`~/box/jobs/krida-picks/taste/wrapped/<name>/<date>.json`.

## PostHog

Production and previews send everything to PostHog's US cloud, project "Krida" in the "Krida" organization, free plan
with no card (going over the free allowance drops data, never bills): errors with source-mapped stacks, a replay of
every session with its console and network, clicks, web vitals, and Krida's own timings. The browser sends through
`/relay` (`vercel.json`), `/api` from `server/telemetry.ts`, Convex actions from `convex/lib/telemetry.ts`; every
string goes through `scrub()` first. Dev, QA and the regression gate send nothing unless `VITE_KRIDA_TELEMETRY` (browser)
or `KRIDA_TELEMETRY` (`/api`) names an environment. The events, and what to ask of them, are in `docs/performance.md`.

- Read it at https://us.posthog.com, or from an agent on the Mac mini with the PostHog MCP (`mcp.posthog.com/mcp`) or
  the API: `curl -H "Authorization: Bearer $(security find-generic-password -a dabot -s krida-posthog-agent -w)"
  https://us.posthog.com/api/projects/<id>/query/ -d '{"query":{"kind":"HogQLQuery","query":"select …"}}'`. The
  project id is `POSTHOG_PROJECT_ID` in `shared/posthog.ts`. Reading is a standing go, like `scripts/logs.mjs --prod`.
- Keys: the project key in `shared/posthog.ts` is public (it only sends). Personal API keys live in the Mac mini's
  keychain: `krida-posthog-agent` (all access, for agents) and `krida-posthog-sourcemaps` (error tracking write), the
  second also in Vercel's Production and Preview env as `POSTHOG_CLI_API_KEY` with `POSTHOG_CLI_PROJECT_ID`, which
  `scripts/build-frontend.mjs` uses to upload source maps and then delete them. The login password is in the keychain
  as `krida-posthog-login` (kausthubh2007@gmail.com; Google sign-in works too).
- The PostHog MCP is set up for Claude Code (user scope) and Codex on the Mac mini; both read the agent key from the
  keychain when they connect (`~/box/jobs/posthog-signup/mcp-headers.sh`, `mcp-codex.sh`), so no config file holds it.
- Dashboard "Krida health" (production only): errors by platform, time to first frame, plays by outcome, server build
  time, stalls, screen and cold-start times, LCP, `/api` time and failures. Alert "Krida errors" emails
  kausthubh2007@gmail.com when production has any error in an hour.
- Setup scripts (account, keys, dashboard) are in `~/box/jobs/posthog-signup/` on the Mac mini.

## Secrets

TorBox key, AIOStreams credentials, playback URLs, API keys and Simkl tokens live
in Convex env or tables, or Vercel's env, and never reach the browser or the repo. Convex env: `TORBOX_API_KEY`,
`AIOSTREAMS_URL`, `AIOSTREAMS_UUID`, `AIOSTREAMS_PASSWORD`, `TMDB_API_KEY`, `MDBLIST_API_KEY`, `SIMKL_CLIENT_ID`,
`SIMKL_CLIENT_SECRET` (set on both dev and prod). Vercel env (Production and Preview): `TMDB_API_KEY`,
`MDBLIST_API_KEY`, `AIOSTREAMS_URL`, `AIOSTREAMS_UUID`, `AIOSTREAMS_PASSWORD`; for local dev put the same in
`.env.local` (only `VITE_` variables reach the browser). `TORBOX_API_KEY` is in Vercel's Production env only, for
`/api/frame` (the timeline's pictures, read from the film's own file): a preview trusts any Convex deployment's
sessions (`server/session.ts`), so previews must not hold it, and fall back to TorBox's HLS for pictures. Vercel's
Production env also holds `FRAMES_URL` and `FRAMES_SECRET` for the frames Worker (below); without them the player
reads pictures through `/api/frame` at one every 90 s.

## The frames Worker

`workers/frames` (`krida-frames` on the owner's Cloudflare account, free plan) reads the timeline's keyframes out of
TorBox, so a picture every 10 s costs Vercel nothing. Cloudflare doesn't bill bandwidth, and the free plan can't
charge: past 100,000 requests a day it fails and the player falls back to `/api/frame`. Its secrets are
`TORBOX_API_KEY` and `FRAMES_SECRET`, which must match Vercel's; `/api/frames?ticket` signs a day's ticket per file
with it (`server/frameTicket.ts`) and the Worker checks it, so it never calls Convex.

```sh
cd workers/frames && npx -y wrangler@4 deploy                  # after changing it, or server/mkv.ts or server/torbox.ts
npx -y wrangler@4 secret put FRAMES_SECRET    # from stdin; then the same value in Vercel Production, and redeploy
npx -y wrangler@4 secret put TORBOX_API_KEY
```

## Deploying

- **People may be watching while you deploy.** Keep backend changes compatible with the frontend that's live (add
  optional fields, keep old function signatures) and deploy Convex before pushing the frontend.
- **Deployments:** Vercel's build command runs `scripts/vercel-build.mjs`. Merges into `main` deploy Convex and the
  frontend together. PR branches use isolated Convex previews with separate profiles and data. On a preview, the
  profile screen can switch to "My real account", which runs the branch's frontend against production
  (`src/data/backend.ts`); writes are real, so use it only for branches without backend changes. Never give a preview
  build the production deploy key. Previews count toward the Convex team's 40 deployments (shared with its other
  projects) and live 5 days; closing a PR deletes its preview (`.github/workflows/convex-preview-cleanup.yml`, needs
  the `CONVEX_TEAM_TOKEN` repo secret). A preview failing with `DeploymentQuotaReached` means that limit is full.
  Branches named `rebuild/*` build no preview (`ignoreCommand` in `vercel.json`): cloud agents check those with
  `npm run regress` on a local backend instead. T3 usually copies the main checkout's `.env.local` into new
  worktrees; when it didn't, `npm run doctor -- --fix` copies it (only if it points at dev).

## One-off repairs

Older versions wrote a watch-status override alongside each rating. To review them, run
`npx convex run --prod library:dropRatingOnlyViewing '{"dryRun":true}'`. It scans in pages and logs matching rows,
skipping accepted writes, pending status changes, rewatches and completed movies. Equal rating and status timestamps
mark candidates, not proof of intent, so read the dry run before running it with `{"dryRun":false}`. Nothing runs it
automatically.
