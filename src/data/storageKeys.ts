/**
 * Every name Krida keeps in the browser. A key here is read by installed copies and open tabs, so renaming one drops
 * what people saved under it. `scripts/check-boundaries.ts` fails on a `krida` key written anywhere else.
 */
export const STORAGE = {
  /** localStorage: the session token. */
  session: "krida.session",
  /** localStorage: the session token of a preview switched to production's backend, so both stay signed in. */
  sessionProduction: "krida.session.production",
  /** localStorage: "production" when a preview build talks to production's backend (src/data/backend.ts). */
  backend: "krida.backend",
  /** localStorage: prefix of the last result of a big query, `krida.q.<build>.<hash>` (src/data/stored.ts). */
  queryPrefix: "krida.q.",
  /** localStorage: "solid" or "glass" (Settings → Solid surfaces). */
  surfaces: "krida.surfaces",
  /** localStorage: the player's volume, 0 to 1. The Android app writes it but never reads it. */
  volume: "krida.volume",
  /** localStorage: the last searches, newest first. */
  recentSearches: "krida.recentSearches",
  /** localStorage: "on" or "off" for chat over the picture. */
  chatOverlay: "krida.chatOverlay",
  /** localStorage: "on" or "off" for party reaction sounds. */
  reactionSounds: "krida.reactionSounds",
  /** localStorage: prefix of "1" once a profile dismissed Home's Make it yours card, `krida.makeItYours.<profile id>`. */
  makeItYoursPrefix: "krida.makeItYours.",
  /** localStorage: "on" or "off" for trimming black bars built into films (Krida for Windows). */
  trimBars: "krida.trimBars",
  /** sessionStorage: scroll positions per page, for Back. */
  scroll: "krida.scroll",
  /** sessionStorage: "open" or "closed" for the party panel. */
  partyPanel: "krida.partyPanel",
  /** sessionStorage: when a lazy page last reloaded the app for a new build, so it reloads once a minute at most. */
  reloadedForBuild: "krida:reloaded-for-build",
  /** IndexedDB: the synced copy of a profile's tables (src/data/sync.tsx). */
  syncDatabase: "krida-sync",
  /** IndexedDB: timeline pictures (src/features/player/previewCache.ts). */
  previewDatabase: "krida-previews",
} as const;
