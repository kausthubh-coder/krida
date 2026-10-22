# features/player: read this before changing the player

Every title plays in a room, alone or in a party. `Watch.tsx` is the room: it stays mounted from Play until you leave.
`Player.tsx` is one stream: `Watch.tsx` mounts it with `key={room.stream._id}`, so a new episode, a source switch or a
reload of the stream throws it away and builds a new one.

## Where a change goes

- Must last from Play to leaving (sideways lock, full screen, the Android app's player mode, brightness you chose)?
  `Watch.tsx` or a hook it calls (`useReleaseOrientation`, `useAndroidWatching`). Put it in `Player.tsx` and it breaks
  on the next episode: 137b699 and fd10115 were exactly that.
- Playback position, play and pause, seeks, speed, shared with the room: `playbackSync.ts` (`useRoomSync`). The room
  stores one anchor (position, playing, server time); each device follows it. Our own action comes back as an echo:
  `pendingAfterSend` and `echoOf` decide whether a room state is ours, passed, or someone else's (6f8ffdb).
- Quick presses (skips, the ±10 buttons): `skipping.ts`. Skipping intros and recaps: `skips.ts`, `together.ts`.
- Waiting for whoever buffers: `together.ts`. Up next and the countdown: `upNext.ts`, `endCards.tsx`.
- Keyboard and the controls hiding: `keys.ts`. Touch (taps, drags for brightness and volume, holds, pinches, turning
  sideways, the lock screen): `touch.ts`. What's drawn: `PlayerControls.tsx`, `controls.tsx`, `overlays.tsx`, `chrome.ts`.
- Menus over the picture sit in a layer that lets presses through to the video; a menu needs
  `pointer-events-auto` or a click on it pauses the video (1497fd7).
- Time compared with `lastSeenAt` or any server timestamp: `useServerNow` from `features/party`, never `Date.now()`
  or `useNow` (a device clock 20 s off showed friends as away, ccf62a9).

## The two apps

- Android (`androidPlayer.ts`): the app's side of the player. Names it calls are in `docs/bridge.md`.
- Windows (`desktop.ts`): mpv plays the file under a see-through page instead of `<video>` and HLS.
- `src/ui/fullscreen.ts` and `src/ui/sideways.ts` are the page's full screen and landscape lock in a browser.

## Check a change

- Unit tests: `npx vitest run tests/playbackSync.test.ts tests/skipping.test.ts tests/skips.test.ts
  tests/bufferingHold.test.ts tests/playerGestures.test.ts`.
- In the app: `npm run qa -- up`, then the scripts in `docs/e2e-scripts.md`. Player ones on the QA app:
  `e2e-player-touch` (phone gestures, speed, landscape), `e2e-next-fullscreen` (the next episode stays sideways),
  `e2e-solo-stall`, `e2e-intro-reload`, `e2e-party-sync` (two people in step), `e2e-timeline-preview`.
- `npm run regress` walks the player (paused at 0:30, the sources sheet, the intro skipping itself).
