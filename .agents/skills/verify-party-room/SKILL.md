---
name: verify-party-room
description: "Model-check party room state (who's in which party, the host, invites, switch requests, sleeping laptops, late presses) against the promises past party fixes made, with TLA+. Use when a change touches convex/rooms.ts, convex/lib/rooms.ts, convex/invites.ts or how the player sends presses (src/features/player/playbackSync.ts), and when a party bug looks like an order of events."
---

# Verify party room state

Party bugs come from orders nobody tested: a press that lands after the next title started, a laptop waking after you
left, two invites crossing. `formal/party/PartyRoom.tla` models the room mutations as steps that can happen in any
order; TLC tries every order within small bounds and checks each promise below. A pass covers the model and the bounds,
not every line of the code.

## Run it

```sh
node scripts/check-party-model.mjs            # all four checks, about 20 seconds
node scripts/check-party-model.mjs playback   # one check
node scripts/check-party-model.mjs playback --without 4b33638   # the code as before that fix: must FAIL
```

Needs Java 17+ (`java -version`). The script downloads the pinned TLA+ tools (1.7.4, checked by SHA-256; not 1.8.0, a
pre-release whose file upstream replaces) to
`~/.cache/tla/` once, runs each check as its own child with a 10-minute limit and a 400 MB heap, keeps TLC's state
files in `.artifacts/tlc/` (never `/tmp`, which can be memory) and deletes them after. Never start or stop TLC by hand.

## What it promises

| Check | Promise (fix that made it true) | Property | convex-test that replays it |
| --- | --- | --- | --- |
| `playback` | A press from a title that's no longer on, or made while the next one was getting ready, never moves the room's playback (4b33638) | `LatePressesNeverMove` | `partyRooms.test.ts`: "a late pause from the title before doesn't move this one", "a pause while the next title is still getting ready is ignored" |
| `playback` | A switch request is answered by the others and called off only by whoever asked (c77f870) | `SwitchAnsweredByOthers` | `partyRooms.test.ts` switch tests |
| `presence-host` | Right after the host leaves or the sweep counts them gone, a permanent profile still here hosts; a guest never hosts (8939ce9) | `HostPassesOnLeave`, `GuestsNeverHost` | "hands it on when the sweep counts the host as gone", "keeps the host when only guests are left" |
| `presence-rooms` | Someone who pressed Leave isn't brought back by a laptop's late heartbeat, and nobody is in two parties (d55f1fd) | `LeaveSticks`, `OnePartyAtATime` | `partyPresence.test.ts`, `partyRooms.test.ts` swept tests |
| `invites` | One pending invite per person per room; a replaced or expired invite can't be accepted (6f0a143) | `OneInvitePerPerson`, `SettledInvitesStay` | "an invite that was replaced can't be accepted afterwards", "two people inviting the same friend to one party send one invite" |

Bounds: 2 profiles (plus 1 guest in `presence-host`), 1 or 2 rooms, 2 titles, up to 3 invites, 3 jobs and 2 requests in
flight. Not modelled: clock times (the 3-second anchor clamp, TTLs, the sweep's 10 minutes are "may happen"), solo
rooms (every room is a party), suggestions, the queue, Up next and chat.

## Does my change touch it?

Covered code, and the model action that mirrors it:

| Code | Action |
| --- | --- |
| `convex/rooms.ts` `join`, `leave`, `closeIfEmpty`, `sweep`, `heartbeat`, `control`, `changeMedia`, `setReady`, `requestSwitch`, `answerSwitch`, `cancelSwitch` | `Join`, `Leave`, `Close`, `Sweep`, `Heartbeat`, `Control`, `ChangeMedia`, `SetReady`, `RequestSwitch`, `AnswerSwitch`, `CancelSwitch` |
| `convex/lib/rooms.ts` `upsertMember`, `leaveOtherParties`, `passHost`, `closeRoom` (swept), `startJob`; `create`/`createParty` (host joins) | `Join`, `LeaveOthers`, `PassHost`, `Close`, `StartJob`, `Init` |
| `convex/invites.ts` `send`, `respond` | `Invite`, `Respond` |
| `src/features/player/playbackSync.ts` `send` (a press stamped with its title) | `Press` |

Each action has a comment naming the function. One mutation is one step: Convex runs a mutation as one transaction.

Last confirmed to describe the code at: **de001f7** (`git diff de001f7 -- convex/rooms.ts convex/lib/rooms.ts
convex/invites.ts src/features/player/playbackSync.ts` shows what changed since). When covered code changes after it, read the diff, update the action it mirrors from the code (not from what makes TLC pass), rerun, and only then move
the sync commit forward to the commit you checked.

## Reading a failure

The script prints the violated property and the steps, in the model's names, for example:

```
FAIL playback: LatePressesNeverMove is violated after 5 steps:
  Press(a,r1)  ChangeMedia(b,r1,t2)  SetReady(r1)  Control([kind |-> "press", ...])
```

Translate it into the code's words (a pressed pause on t1; b put on t2; t2 got ready; the pause arrived) and decide:
- **Real bug:** every step is something the code allows, in an order the network allows. Write the trace as a
  convex-test in `tests/partyRooms.test.ts` (it should fail too), and report it. Don't weaken the property or the model.
- **Modelling error:** a step the code can't take (check the mirrored function), or a start state the code can't reach
  (`Init` must match `newRoom` plus the host joining). Fix the action from the code, say what was wrong, rerun.
- **Intended change:** the promise itself changed on purpose (the commit and its tests say so). Change the property,
  and write the old and new wording in the commit message.

A timeout means the bounds or a new variable made the state space too big: keep a new variable out of the checks that
don't read it (`PresenceView`, `InvitesView`) before shrinking bounds, and say which you did.

## Proof it can fail

Each fix taken out fails with its own property (at de001f7):

| Run | Fails | Trace |
| --- | --- | --- |
| `playback --without 4b33638` | `LatePressesNeverMove` | `ChangeMedia(a,r1,t1)`, `Press(a,r1)`, the press arrives |
| `playback --without c77f870` | `SwitchAnsweredByOthers` | `Join(r1,b)`, `RequestSwitch(a,r1,t2)`, `AnswerSwitch(a,r1,FALSE)` |
| `presence-host --without 8939ce9` | `HostPassesOnLeave` | `Join(r1,b)`, `Leave(r1,a)` |
| `presence-rooms --without d55f1fd` | `LeaveSticks` | `Sleep(a)`, `Sweep(r1)`, `Leave(r1,a)`, `Wake(a)`, the heartbeat arrives |
| `invites --without 6f0a143` | `SettledInvitesStay` | `Invite(a,r1,b)` twice, then a respond to the first |

## Known finding

The host leaves a party nobody else is in; a friend joins before it closes. Nobody present hosts until the next sweep
(up to a minute), so the friend can't add a guest (`profiles.inviteTemporary` checks `hostId`). Reproduced as the
`test.fails` "a friend who joins a party its host left empty hosts it" in `tests/partyRooms.test.ts`. When `join`
passes the host on, that test starts failing: make it a plain `test`, and add `HostIsHere` for every step to
`presence-host.cfg`.
