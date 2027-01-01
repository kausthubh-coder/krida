import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { pageTitleValidator } from "./lib/publicPage";
import { choicesFields, creditsValidator } from "./lib/showcase";
import { statsValidator, storyValidator } from "./lib/statsShape";

/** A YouTube upload of a film: what plays, and whose channel it's on. */
export const youtubeUploadValidator = v.object({ videoId: v.string(), title: v.string(), channel: v.string(), minutes: v.number() });

export const mediaValidator = v.object({
  type: v.union(v.literal("movie"), v.literal("series")),
  imdbId: v.string(),
  // Stremio video id: "tt123" for movies, "tt123:1:2" for episodes
  videoId: v.string(),
  season: v.optional(v.number()),
  episode: v.optional(v.number()),
  name: v.string(),
  episodeTitle: v.optional(v.string()),
  poster: v.optional(v.string()),
  background: v.optional(v.string()),
  logo: v.optional(v.string()),
  year: v.optional(v.string()),
  // For anime (Kitsu ids): the same episode on IMDb, which IntroDB and subtitles understand.
  ref: v.optional(v.object({ imdbId: v.string(), season: v.optional(v.number()), episode: v.optional(v.number()) })),
});

export const tvState = v.object({
  page: v.string(),
  video: v.optional(v.object({
    id: v.string(), media: mediaValidator, position: v.number(), duration: v.number(), paused: v.boolean(),
  })),
});

export const tvCommand = v.union(
  v.object({ kind: v.literal("key"), key: v.union(...(["Up", "Down", "Left", "Right", "OK", "Back", "Home"] as const).map(k => v.literal(k))) }),
  v.object({ kind: v.literal("search"), text: v.string() }),
  v.object({ kind: v.literal("identify") }),
  v.object({ kind: v.literal("cast"), media: mediaValidator, position: v.number() }),
  v.object({ kind: v.literal("pause"), paused: v.boolean() }),
  v.object({ kind: v.literal("seek"), by: v.union(v.literal(-10), v.literal(10)) }),
  v.object({ kind: v.literal("take") }),
  v.object({ kind: v.literal("finish"), request: v.string() }),
);
export const tvPress = v.object({
  seq: v.number(), at: v.number(), video: v.string(), request: v.string(), command: tvCommand,
  guest: v.boolean(),
});

export const prefsValidator = v.object({
  audioLang: v.string(),
  subLang: v.optional(v.string()),
  sounds: v.boolean(),
  // Home rows this profile hid, and its own order for them (row keys).
  hiddenRows: v.optional(v.array(v.string())),
  rowOrder: v.optional(v.array(v.string())),
  // Automatic playback. Unset means on.
  skipIntro: v.optional(v.boolean()),
  skipRecap: v.optional(v.boolean()),
  autoNext: v.optional(v.boolean()),
  // Muted trailers on Home (the banner, and posters you rest on). Unset means on.
  trailers: v.optional(v.boolean()),
  // Private mode: what this profile watches isn't shown to the others (their Home, the party button). Unset means off.
  private: v.optional(v.boolean()),
});

/** A title as catalogs and the recommender see it: display fields plus the features used to compare. */
export const catalogItemValidator = v.object({
  id: v.string(),
  type: v.union(v.literal("movie"), v.literal("series")),
  name: v.string(),
  poster: v.optional(v.string()),
  background: v.optional(v.string()),
  logo: v.optional(v.string()),
  year: v.optional(v.string()),
  description: v.optional(v.string()),
  rating: v.optional(v.number()),
  // Where `rating` comes from when it isn't IMDb (Cinemeta), so cards can label it.
  ratingSource: v.optional(v.literal("tmdb")),
  popularity: v.optional(v.number()),
  // Original language (ISO 639-1) and vote count, from TMDB when known: the recommender matches
  // what people actually watch (Telugu films, anime) and trusts well-voted titles more.
  lang: v.optional(v.string()),
  votes: v.optional(v.number()),
  genres: v.array(v.string()),
  cast: v.array(v.string()),
  director: v.array(v.string()),
  writer: v.array(v.string()),
});

export const recItemValidator = v.object({
  id: v.string(),
  type: v.union(v.literal("movie"), v.literal("series")),
  name: v.string(),
  poster: v.optional(v.string()),
  background: v.optional(v.string()),
  logo: v.optional(v.string()),
  year: v.optional(v.string()),
  description: v.optional(v.string()),
  rating: v.optional(v.number()),
  ratingSource: v.optional(v.literal("tmdb")),
  scores: v.optional(v.object({ imdb: v.optional(v.number()), tomatoes: v.optional(v.number()), metacritic: v.optional(v.number()),
    letterboxd: v.optional(v.number()), mal: v.optional(v.number()) })),
  genres: v.array(v.string()),
  reason: v.optional(v.string()),
  // YouTube id of its trailer (MDBList's), so a poster on Home can start it without looking it up.
  trailer: v.optional(v.string()),
});

/** The title a "Because you watched" row grows from, shown as the row's first tile. */
export const seedValidator = v.object({
  id: v.string(), name: v.string(), loved: v.boolean(), type: v.optional(v.union(v.literal("movie"), v.literal("series"))), poster: v.optional(v.string()),
});

const kindValidator = v.union(v.literal("movie"), v.literal("series"));

/** A profile's taste as the recommender reads it (shared/taste.ts), worked out in its browser. */
export const tasteValidator = v.object({
  seeds: v.array(v.object({
    id: v.string(), type: kindValidator, weight: v.number(), seen: v.boolean(), loved: v.boolean(),
    name: v.optional(v.string()), imdb: v.optional(v.string()),
  })),
  exclude: v.array(v.string()),
  disliked: v.array(v.object({ id: v.string(), type: kindValidator })),
  seenFranchises: v.array(v.string()),
});

export const trackedStatusValidator = v.union(
  v.literal("watching"),
  v.literal("plantowatch"),
  v.literal("hold"),
  v.literal("completed"),
  v.literal("dropped"),
);

export const queueItemValidator = v.object({
  id: v.string(),
  media: mediaValidator,
  addedBy: v.id("profiles"),
  addedAt: v.number(),
});

/** Something on the lobby's table: who suggested it, and who's in for it. */
export const suggestionValidator = v.object({
  id: v.string(),
  media: mediaValidator,
  by: v.id("profiles"),
  inIds: v.array(v.id("profiles")),
  createdAt: v.number(),
  // Only on YouTube (convex/youtube.ts): once everyone's in, its upload plays instead of a TorBox job.
  youtube: v.optional(youtubeUploadValidator),
});

/** Asking the people watching to switch titles, instead of yanking the picture away from them. */
export const switchRequestValidator = v.object({
  id: v.string(),
  media: mediaValidator,
  startAt: v.number(),
  by: v.id("profiles"),
  createdAt: v.number(),
  declinedBy: v.optional(v.id("profiles")),
});

export const outboxOpValidator = v.union(v.literal("watched"), v.literal("plan"), v.literal("unplan"), v.literal("rate"),
  v.literal("status"), v.literal("unwatch"));

/** One of a file's own subtitle tracks, as TorBox lists it. */
export const subtitleTrackValidator = v.object({
  language: v.optional(v.string()),
  title: v.optional(v.string()),
  codec: v.optional(v.string()),
});

export const introValidator = v.object({ start: v.number(), end: v.number(), source: v.string() });
export const viewingStateValidator = v.union(trackedStatusValidator, v.literal("rewatching"));

/** Whether a device's screen is showing HDR right now (CSS `dynamic-range`), or it's Krida for Windows (`Screen`). */
export const screenValidator = v.union(v.literal("sdr"), v.literal("hdr"), v.literal("app"));
// Native Samsung requests original-file ranking with the avplay flag.
export const playbackScreenValidator = v.union(screenValidator, v.literal("samsung"));

export const sourceSummaryValidator = v.object({
  addon: v.string(),
  resolution: v.optional(v.string()),
  quality: v.optional(v.string()),
  size: v.optional(v.number()),
  filename: v.optional(v.string()),
  // The addon's binge group (`RawSource`), so the next episode can look for the same kind of file.
  bingeGroup: v.optional(v.string()),
});

export const sourceFallbackValidator = v.object({ index: v.number(), key: v.string(), resolution: v.string() });

export default defineSchema({
  accounts: defineTable({
    email: v.string(),
    verified: v.optional(v.boolean()),
    primary: v.id("profiles"),
    friends: v.array(v.id("accounts")),
    passwordHash: v.string(),
    salt: v.string(),
    failedAttempts: v.number(),
    lockedUntil: v.optional(v.number()),
    mailAt: v.optional(v.number()),
  }).index("by_email", ["email"]),

  accountLinks: defineTable({
    account: v.id("accounts"),
    kind: v.union(v.literal("invite"), v.literal("reset"), v.literal("verify")),
    email: v.optional(v.string()),
    hash: v.string(),
    expiresAt: v.number(),
  }).index("by_hash", ["hash"]).index("by_kind", ["account", "kind"]),

  profiles: defineTable({
    name: v.string(),
    // Account id after migration. Older installations used a free-form label or no value.
    account: v.optional(v.string()),
    // Added from Account settings. These profiles never have a password of their own.
    managed: v.optional(v.boolean()),
    oneTap: v.optional(v.boolean()),
    // The account's owner (Kausthubh): only this profile sees My files, the files that are his alone.
    owner: v.optional(v.boolean()),
    // Shared viewers can only enter from a device already trusted by a password sign-in.
    sharedViewer: v.optional(v.union(v.literal("family"), v.literal("guest"))),
    hue: v.number(),
    passwordHash: v.string(),
    salt: v.string(),
    order: v.number(),
    failedAttempts: v.number(),
    lockedUntil: v.optional(v.number()),
    // A 4-digit PIN, hashed with `salt` like the password. It signs in only on a trusted device (`devices`).
    pinHash: v.optional(v.string()),
    pinFailedAttempts: v.optional(v.number()),
    pinLockedUntil: v.optional(v.number()),
    prefs: prefsValidator,
    // Get this profile's Plan to watch and top picks onto TorBox overnight where no good copy is there (downloads.ts).
    // Unset means on.
    prepare: v.optional(v.boolean()),
    recsJobId: v.optional(v.id("_scheduled_functions")),
    expiresAt: v.optional(v.number()),
    // Its public page (publicProfiles.ts): the end of its link, kept once given, and whether the page is on. Unset means off.
    handle: v.optional(v.string()),
    isPublic: v.optional(v.boolean()),
  }).index("by_account", ["account"]).index("by_name", ["name"]).index("by_handle", ["handle"]),

  // What each public page shows, built from the profile's history. Only while the page is on.
  publicPages: defineTable({ profileId: v.id("profiles"), titles: v.array(pageTitleValidator), credits: v.optional(creditsValidator) }).index("by_profile", ["profileId"]),
  // What its owner wrote and picked for it. Kept while the page is off.
  showcases: defineTable({ profileId: v.id("profiles"), ...choicesFields }).index("by_profile", ["profileId"]),

  temporaryInvites: defineTable({
    roomId: v.id("rooms"),
    name: v.string(),
    hue: v.number(),
    tokenHash: v.string(),
    expiresAt: v.number(),
    profileId: v.optional(v.id("profiles")),
  }).index("by_tokenHash", ["tokenHash"]).index("by_room", ["roomId"]),

  // Locks for background jobs such as TorBox downloads.
  jobs: defineTable({
    name: v.string(),
    jobId: v.optional(v.id("_scheduled_functions")),
    ranAt: v.optional(v.number()),
    // When the change that booked the pending run came: later ones push it back, up to a limit.
    since: v.optional(v.number()),
  }).index("by_name", ["name"]),

  // Features for titles someone watched, to compare candidates against.
  metaCache: defineTable({
    item: catalogItemValidator,
    fetchedAt: v.number(),
  }).index("by_item_id", ["item.id"]),

  // Recommendation rows per profile, recomputed when what they watch changes.
  recs: defineTable({
    profileId: v.id("profiles"),
    kind: v.union(v.literal("picks"), v.literal("because"), v.literal("together"), v.literal("taste")),
    title: v.string(),
    seedId: v.optional(v.string()),
    seed: v.optional(seedValidator),
    genres: v.optional(v.array(v.string())),
    // On the taste row: the languages this profile watches most ("anime" for anime), best first.
    langs: v.optional(v.array(v.string())),
    items: v.array(recItemValidator),
    order: v.number(),
    computedAt: v.number(),
    // On the taste row (always order 0): the digest of the taste these rows were computed from (shared/taste.ts), and
    // of the others' tastes the "For you and…" rows used.
    digest: v.optional(v.string()),
    othersDigest: v.optional(v.string()),
  }).index("by_profile", ["profileId", "order"]),

  // Claude's lists for a profile (scripts/picks), laid over the algorithm's Top picks and "For you and…" rows.
  // What a profile in a household looked for (interests.ts): one row per title page opened or search made.
  interests: defineTable({
    profileId: v.id("profiles"),
    kind: v.union(v.literal("opened"), v.literal("searched")),
    // The title's id, or the search in lower case.
    key: v.string(),
    name: v.string(),
    type: v.optional(v.union(v.literal("movie"), v.literal("series"))),
    times: v.number(),
    at: v.number(),
  }).index("by_key", ["profileId", "kind", "key"]).index("by_at", ["profileId", "at"]),
  aiPicks: defineTable({
    profileId: v.id("profiles"),
    picks: v.array(recItemValidator),
    together: v.optional(v.object({ friend: v.id("profiles"), items: v.array(recItemValidator) })),
    runAt: v.number(),
  }).index("by_profile", ["profileId"]),

  // Each profile's taste from its last recompute, for the "For you and…" rows of the others.
  tastes: defineTable({ profileId: v.id("profiles"), taste: tasteValidator, digest: v.string(), at: v.number() })
    .index("by_profile", ["profileId"]),

  // What a profile told Krida about a title: not for me, I like this, love this.
  feedback: defineTable({
    profileId: v.id("profiles"),
    id: v.string(),
    type: v.union(v.literal("movie"), v.literal("series")),
    // A cleared thumb keeps its timestamp so an older import cannot restore it.
    value: v.union(v.literal("down"), v.literal("up"), v.literal("love"), v.null()),
    rating: v.optional(v.union(v.number(), v.null())),
    syncError: v.optional(v.string()),
    name: v.string(),
    poster: v.optional(v.string()),
    at: v.number(),
  })
    .index("by_profile", ["profileId", "at"])
    .index("by_profile_id", ["profileId", "id"]),

  partRatings: defineTable({
    profileId: v.id("profiles"), id: v.string(), season: v.number(), episode: v.optional(v.number()),
    rating: v.union(v.number(), v.null()), at: v.number(),
  }).index("by_profile", ["profileId"]).index("by_title", ["profileId", "id"])
    .index("by_part", ["profileId", "id", "season", "episode"]),

  viewing: defineTable({
    profileId: v.id("profiles"), id: v.string(), type: v.union(v.literal("movie"), v.literal("series")),
    name: v.string(), poster: v.optional(v.string()), state: viewingStateValidator, at: v.number(), syncError: v.optional(v.string()),
    syncedAt: v.optional(v.number()),
  }).index("by_profile", ["profileId"]).index("by_title", ["profileId", "id"]),

  // A profile's own tracker account. Tokens never leave the server.
  connections: defineTable({
    profileId: v.id("profiles"),
    provider: v.literal("simkl"),
    accessToken: v.string(),
    refreshToken: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
    scope: v.string(),
    account: v.optional(v.object({ name: v.string(), avatar: v.optional(v.string()) })),
    // The last /sync/activities response, so each sync fetches only what changed.
    snapshot: v.optional(v.string()),
    syncing: v.optional(v.number()),
    lastSyncAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
    needsReconnect: v.optional(v.boolean()),
    writeBack: v.boolean(),
    connectedAt: v.number(),
    // When the outbox is due to be sent next (a send is scheduled for then).
    flushAt: v.optional(v.number()),
    flushJobId: v.optional(v.id("_scheduled_functions")),
    // Simkl said "slow down" (429): nothing is sent or fetched before this.
    backoffUntil: v.optional(v.number()),
    // Requests made today (UTC), to stay well inside the user's shared daily allowance.
    usage: v.optional(v.object({ day: v.string(), count: v.number() })),
  }).index("by_profile", ["profileId", "provider"]),

  // Changes made in Krida waiting to go to Simkl, batched and retried with backoff.
  syncOutbox: defineTable({
    profileId: v.id("profiles"),
    op: outboxOpValidator,
    // Coalescing key: one pending change per episode or per watchlist entry.
    key: v.string(),
    item: v.object({
      id: v.string(),
      type: v.union(v.literal("movie"), v.literal("series")),
      name: v.string(),
      year: v.optional(v.string()),
      season: v.optional(v.number()),
      episode: v.optional(v.number()),
      // For "rate": 1–10, or 0 to clear the rating.
      rating: v.optional(v.number()),
      status: v.optional(trackedStatusValidator),
    }),
    at: v.number(),
    attempts: v.number(),
    nextAt: v.number(),
    // A sender has taken a snapshot. Further edits must get a new row id.
    inFlight: v.optional(v.boolean()),
  })
    .index("by_profile", ["profileId", "nextAt"])
    .index("by_key", ["profileId", "key"]),

  oauthStates: defineTable({
    state: v.string(),
    profileId: v.id("profiles"),
    provider: v.literal("simkl"),
    verifier: v.string(),
    redirectUri: v.string(),
    createdAt: v.number(),
  }).index("by_state", ["state"]),

  // Titles from a profile's tracker: what they finished, are watching, dropped, rated or plan to watch.
  tracked: defineTable({
    profileId: v.id("profiles"),
    source: v.literal("simkl"),
    externalId: v.number(),
    // The id Krida opens it with: "tt…" or "kitsu:…".
    id: v.string(),
    // Its IMDb id when that differs (anime opened by Kitsu id), for TMDB suggestions and duplicates.
    imdb: v.optional(v.string()),
    type: v.union(v.literal("movie"), v.literal("series")),
    name: v.string(),
    poster: v.optional(v.string()),
    year: v.optional(v.string()),
    status: trackedStatusValidator,
    rating: v.optional(v.number()),
    ratedAt: v.optional(v.number()),
    watchedEpisodes: v.optional(v.number()),
    totalEpisodes: v.optional(v.number()),
    // The episode Simkl says comes next for a show in progress.
    nextSeason: v.optional(v.number()),
    nextEpisode: v.optional(v.number()),
    // Watched episodes, compact: "1:1-12,14;2:1-3".
    watched: v.optional(v.string()),
    // When each episode was marked watched, compact: "1:1@<base36 seconds>,1:2@…". For stats.
    watchedAt: v.optional(v.string()),
    // Minutes per episode (or per movie), as Simkl reports it.
    runtime: v.optional(v.number()),
    lastWatchedAt: v.optional(v.number()),
    addedAt: v.optional(v.number()),
  })
    .index("by_profile", ["profileId", "source"])
    .index("by_profile_id", ["profileId", "id"])
    // An IMDb id is an alias of the Kitsu entry that carries it (lib/titleIds).
    .index("by_profile_imdb", ["profileId", "imdb"])
    .index("by_status", ["profileId", "status"])
    .index("by_profile_external", ["profileId", "source", "externalId"]),

  // Which of a profile's rows changed when (one row per document, moved forward on each change), so each browser
  // fetches only what changed since it last looked (convex/sync.ts). Kept 30 days.
  changes: defineTable({ profileId: v.id("profiles"), table: v.string(), docId: v.string(), at: v.number() })
    .index("by_profile_at", ["profileId", "at"])
    .index("by_doc", ["docId"])
    .index("by_at", ["at"]),
  // The newest change forgotten per profile: a copy from before it can't catch up by pulling.
  syncFloors: defineTable({ profileId: v.id("profiles"), at: v.number() }).index("by_profile", ["profileId"]),

  televisions: defineTable({
    profileId: v.id("profiles"), install: v.string(), session: v.string(), run: v.string(),
    name: v.string(), beacon: v.string(), seen: v.number(), state: tvState,
    seq: v.number(), presses: v.array(tvPress),
    result: v.optional(v.object({ request: v.string(), ok: v.boolean() })),
    codeHash: v.optional(v.string()), expires: v.optional(v.number()),
    guest: v.optional(v.object({ hash: v.string(), name: v.string(), allowed: v.boolean() })),
  }).index("by_install", ["install"]).index("by_profile", ["profileId", "seen"]).index("by_code", ["codeHash"]),

  tvLogins: defineTable({
    accountOnly: v.optional(v.boolean()),
    desktop: v.optional(v.boolean()),
    // On a new TV the phone supplies the profile when it approves the request.
    profileId: v.optional(v.id("profiles")),
    codeHash: v.string(),
    proofHash: v.string(),
    expiresAt: v.number(),
    approvedBy: v.optional(v.id("sessions")),
  })
    .index("by_code", ["codeHash"])
    .index("by_profile", ["profileId", "expiresAt"]),

  sessions: defineTable({
    deviceId: v.optional(v.id("devices")),
    profileId: v.id("profiles"),
    tokenHash: v.string(),
    createdAt: v.number(),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_device", ["deviceId"])
    .index("by_profile", ["profileId"]),

  // Browsers where someone signed in with a password once. Only these can sign in with a PIN, so a PIN can't be
  // guessed from anywhere else. The token is the browser's to keep (localStorage); this holds its hash.
  devices: defineTable({
    account: v.optional(v.string()),
    label: v.optional(v.string()),
    lastProfileId: v.optional(v.id("profiles")),
    tokenHash: v.string(),
    createdAt: v.number(),
    lastUsedAt: v.number(),
  }).index("by_tokenHash", ["tokenHash"]).index("by_account", ["account", "lastUsedAt"]),

  library: defineTable({
    profileId: v.id("profiles"),
    type: v.union(v.literal("movie"), v.literal("series")),
    imdbId: v.string(),
    name: v.string(),
    poster: v.optional(v.string()),
    year: v.optional(v.string()),
    addedAt: v.number(),
    // On the profile's Simkl watchlist and kept in step with it: it leaves Plan to watch when it leaves there.
    source: v.optional(v.literal("simkl")),
  })
    .index("by_profile", ["profileId", "addedAt"])
    .index("by_profile_imdb", ["profileId", "imdbId"]),

  progress: defineTable({
    profileId: v.id("profiles"),
    media: mediaValidator,
    position: v.number(),
    duration: v.number(),
    finished: v.boolean(),
    hidden: v.optional(v.boolean()),
    // Played or marked in private mode: kept off the others' "has been watching" rows, even once it's turned off.
    private: v.optional(v.boolean()),
    updatedAt: v.number(),
  })
    .index("by_profile_updated", ["profileId", "updatedAt"])
    .index("by_profile_video", ["profileId", "media.videoId"])
    .index("by_profile_imdb", ["profileId", "media.imdbId", "updatedAt"]),

  // Raw addon results stay on the server: their URLs carry account credentials. The list itself (about 120 KB, mostly
  // playback URLs) is a file in Convex's storage, so checking and reading it costs no database reads.
  sourceLists: defineTable({
    key: v.string(),
    file: v.optional(v.id("_storage")),
    // Lists saved before files: dropped within two days by the sweep.
    items: v.optional(v.array(
      v.object({
        url: v.string(),
        name: v.string(),
        description: v.string(),
        filename: v.optional(v.string()),
        size: v.optional(v.number()),
      }),
    )),
    fetchedAt: v.number(),
  }).index("by_key", ["key"]).index("by_fetchedAt", ["fetchedAt"]),

  // Titles Krida is getting onto TorBox, or has looked at for it (docs/downloads.md). One row per episode or film,
  // shared by both profiles, since TorBox is.
  downloads: defineTable({
    // `listKey`: "movie:tt123", "series:tt123:1:1".
    key: v.string(),
    media: mediaValidator,
    // Someone pressed Get it, or the overnight job got their Plan to watch or picks ready.
    why: v.union(v.literal("asked"), v.literal("plan"), v.literal("pick")),
    by: v.optional(v.id("profiles")),
    // adding: being handed to TorBox (a copy's link takes 10-50 s). waiting: for a free slot. getting: on TorBox,
    // downloading. fine: the job found a good copy already there.
    state: v.union(
      v.literal("adding"), v.literal("waiting"), v.literal("getting"), v.literal("ready"), v.literal("failed"), v.literal("cancelled"), v.literal("fine"),
    ),
    // The copies tried for this title, one at a time: the one on TorBox now and the ones dropped before it.
    copies: v.array(v.object({
      sourceKey: v.string(),
      label: v.string(),
      seeders: v.optional(v.number()),
      torrentId: v.optional(v.number()),
      hash: v.optional(v.string()),
      status: v.union(v.literal("adding"), v.literal("queued"), v.literal("downloading"), v.literal("done"), v.literal("stalled"), v.literal("removed")),
      progress: v.number(),
      movedAt: v.number(),
      addedAt: v.number(),
      seeds: v.optional(v.number()),
      speed: v.optional(v.number()),
      eta: v.optional(v.number()),
      why: v.optional(v.literal("nobody")),
    })),
    // Listings already tried and dropped, so a retry takes the next one.
    tried: v.array(v.string()),
    // How many copies Krida could try when it started the latest one, counting the ones tried before.
    candidates: v.optional(v.number()),
    // The furthest copy, rounded to a percent so a tick that changes nothing writes nothing.
    progress: v.number(),
    eta: v.optional(v.number()),
    note: v.optional(v.string()),
    // What the job last found ("Ready in 1080p", "No copy with seeders"), for Settings.
    found: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    readyAt: v.optional(v.number()),
  }).index("by_key", ["key"]).index("by_state", ["state", "updatedAt"]),

  // A film's full-length upload on YouTube, or none, as the last search found it (convex/youtube.ts).
  youtubeUploads: defineTable({
    imdbId: v.string(),
    upload: v.optional(youtubeUploadValidator),
    checkedAt: v.number(),
  }).index("by_imdb", ["imdbId"]),

  // When each source list was fetched, and whether a fetch is under way (the others wait for its answer).
  sourceFetches: defineTable({
    key: v.string(),
    fetchedAt: v.optional(v.number()),
    fetchingSince: v.optional(v.number()),
    // Hashes identify failed provider links without storing credentials. A refreshed list clears them.
    failedLinks: v.optional(v.array(v.string())),
  }).index("by_key", ["key"]),

  streams: defineTable({
    torrentId: v.number(),
    fileId: v.number(),
    hash: v.optional(v.string()),
    presignedToken: v.string(),
    domain: v.string(),
    duration: v.optional(v.number()),
    width: v.optional(v.number()),
    height: v.optional(v.number()),
    videoCodec: v.optional(v.string()),
    size: v.optional(v.number()),
    osHash: v.optional(v.string()),
    intro: v.optional(introValidator),
    recap: v.optional(introValidator),
    outro: v.optional(introValidator),
    // What it was prepared for, so a queued title or the next episode can start instantly.
    videoId: v.optional(v.string()),
    sourceIndex: v.optional(v.number()),
    // Names the file across refetches of the source list (`sourceKey` in lib/rank).
    sourceKey: v.optional(v.string()),
    // The audio and subtitle languages it was ranked for (see engine.ts); unset means none.
    rankedFor: v.optional(v.string()),
    source: v.optional(sourceSummaryValidator),
    audios: v.array(
      v.object({
        language: v.optional(v.string()),
        title: v.optional(v.string()),
        codec: v.optional(v.string()),
        channels: v.optional(v.number()),
      }),
    ),
    // The file's own subtitle tracks (`createStream`). Unset on streams prepared before they were kept.
    subtitles: v.optional(v.array(subtitleTrackValidator)),
    // When its TorBox session was last started (see `restarted` in engine.ts).
    createdAt: v.number(),
  }).index("by_videoId", ["videoId", "createdAt"]).index("by_createdAt", ["createdAt"]),

  // A stream being prepared right now, so a warm-up and a press of Play share one TorBox build.
  streamBuilds: defineTable({
    videoId: v.string(),
    rankedFor: v.string(),
    startedAt: v.number(),
    // What the build is doing, so a Play waiting on it can say so.
    step: v.optional(v.string()),
  }).index("by_video", ["videoId", "rankedFor"]),

  rooms: defineTable({
    hostId: v.id("profiles"),
    // "solo": someone pressed Play. "party": a shared space that outlives any one title.
    kind: v.optional(v.union(v.literal("solo"), v.literal("party"))),
    // A solo room a friend dropped into: it goes back to solo once the host is alone in it again.
    startedSolo: v.optional(v.boolean()),
    // Empty while a party is still picking what to watch.
    media: v.optional(mediaValidator),
    // Legacy multi-item Up next. Replaced by `next`; kept so older rooms still validate.
    queue: v.optional(v.array(queueItemValidator)),
    // "Watch after this": the one thing lined up after the current title.
    next: v.optional(queueItemValidator),
    suggestions: v.optional(v.array(suggestionValidator)),
    // Everyone present is in for a suggestion: it starts at `at` (server time) unless someone cancels.
    starting: v.optional(v.object({ suggestionId: v.string(), at: v.number() })),
    switchRequest: v.optional(switchRequestValidator),
    // Autoplay is off after this video, for everyone.
    stopAfter: v.optional(v.object({ by: v.id("profiles"), videoId: v.string() })),
    // Someone chose Watch credits on this video: Up next waits for its end.
    credits: v.optional(v.object({ by: v.id("profiles"), videoId: v.string() })),
    requestedBy: v.optional(v.id("profiles")),
    status: v.union(
      v.literal("idle"),
      v.literal("choosing"),
      v.literal("preparing"),
      v.literal("ready"),
      v.literal("error"),
    ),
    step: v.optional(v.string()),
    // Why the step is taking a while: "That copy was slow. Trying another."
    stepNote: v.optional(v.string()),
    error: v.optional(v.string()),
    errorDetail: v.optional(v.string()),
    sourceFallback: v.optional(sourceFallbackValidator),
    // Nothing for this is on TorBox yet, but a copy can be downloaded: the error offers Get it.
    fetchable: v.optional(v.boolean()),
    // Someone picked a source of this show (`media.imdbId`): its next episodes try the same binge group first.
    binge: v.optional(v.object({ show: v.string(), group: v.string() })),
    streamId: v.optional(v.id("streams")),
    // Playing a YouTube upload instead of a file on TorBox (convex/youtube.ts): no stream then.
    youtube: v.optional(youtubeUploadValidator),
    source: v.optional(sourceSummaryValidator),
    sourceIndex: v.optional(v.number()),
    jobId: v.optional(v.number()),
    // Titles that started on their own in a row, with nobody pausing, seeking or chatting in between.
    autoStreak: v.optional(v.number()),
    playback: v.object({
      playing: v.boolean(),
      position: v.number(),
      anchorAt: v.number(),
      seq: v.number(),
      by: v.optional(v.id("profiles")),
      action: v.optional(v.string()),
    }),
    createdAt: v.number(),
    lastActiveAt: v.number(),
    closedAt: v.optional(v.number()),
  }).index("by_lastActive", ["lastActiveAt"]).index("by_open", ["closedAt", "lastActiveAt"]),

  roomMembers: defineTable({
    roomId: v.id("rooms"),
    profileId: v.id("profiles"),
    joinedAt: v.number(),
    lastSeenAt: v.number(),
    buffering: v.boolean(),
    position: v.number(),
    // In the player right now, as opposed to browsing elsewhere in the app.
    watching: v.optional(v.boolean()),
    left: v.boolean(),
    // Set when the sweep counted them as gone (not when they pressed Leave): their next heartbeat
    // puts them back.
    swept: v.optional(v.boolean()),
    // Their screen, from their last heartbeat: what the room plays is picked to look right on it.
    screen: v.optional(playbackScreenValidator),
  })
    .index("by_room", ["roomId"])
    .index("by_room_profile", ["roomId", "profileId"])
    .index("by_profile", ["profileId", "lastSeenAt"]),

  invites: defineTable({
    roomId: v.id("rooms"),
    fromId: v.id("profiles"),
    toId: v.id("profiles"),
    status: v.union(
      v.literal("pending"),
      v.literal("accepted"),
      v.literal("declined"),
      v.literal("cancelled"),
      v.literal("expired"),
    ),
    createdAt: v.number(),
    // "knock": the other way round, someone asking whoever is watching alone to let them join.
    kind: v.optional(v.literal("knock")),
  })
    .index("by_to_status", ["toId", "status"])
    .index("by_room", ["roomId"]),

  // "I didn't watch this": hides history recorded before `at` from Library, stats, ratings and picks.
  unwatched: defineTable({
    profileId: v.id("profiles"), id: v.string(), type: v.union(v.literal("movie"), v.literal("series")),
    name: v.string(), at: v.number(),
    // Simkl has already removed it from history.
    sent: v.optional(v.boolean()), syncError: v.optional(v.string()),
  }).index("by_title", ["profileId", "id"]),

  // Genres, people and country for titles in someone's history, for stats; original language, public rating and
  // first year for the Library's filters. Rows from before languages have none, and are looked up again when the filter asks.
  titleFacts: defineTable({
    id: v.string(), genres: v.array(v.string()), cast: v.array(v.string()), director: v.array(v.string()),
    country: v.optional(v.string()), runtime: v.optional(v.number()), language: v.optional(v.string()), rating: v.optional(v.number()),
    year: v.optional(v.number()), fetchedAt: v.number(),
    // An anime's MyAnimeList id, which the list of English dubs goes by; 0 when Kitsu knows none.
    mal: v.optional(v.number()),
  }).index("by_title", ["id"]),

  // Each profile's stats and Wrapped, recomputed nightly and when Stats is opened after a while.
  wrapped: defineTable({
    profileId: v.id("profiles"), version: v.number(), computedAt: v.number(), timeZone: v.optional(v.string()),
    jobId: v.optional(v.id("_scheduled_functions")), stats: v.optional(statsValidator), revision: v.optional(v.number()),
    // When Stats was last opened: until a while after, changes rebuild them right away (lib/statsCache.ts).
    viewedAt: v.optional(v.number()),
  }).index("by_profile", ["profileId"]),

  // The Wrapped Claude wrote for a profile, when asked (convex/aiWrapped.ts). Shown in place of the computed one.
  aiWrapped: defineTable({ profileId: v.id("profiles"), story: storyValidator }).index("by_profile", ["profileId"]),

  // What failed in someone's browser or app, for debugging (convex/logs.ts). Kept 14 days.
  clientLogs: defineTable({
    at: v.number(),
    profileId: v.optional(v.id("profiles")),
    // Short and stable, to filter by: "meta", "api", "error", "player"…
    kind: v.string(),
    message: v.string(),
    detail: v.optional(v.string()),
    // The path it happened on, the platform ("web", "android", "windows 0.1.2") and the build's commit.
    page: v.string(),
    platform: v.string(),
    build: v.optional(v.string()),
  }).index("by_at", ["at"]),

  messages: defineTable({
    roomId: v.id("rooms"),
    profileId: v.id("profiles"),
    kind: v.union(v.literal("chat"), v.literal("reaction"), v.literal("event")),
    body: v.string(),
    createdAt: v.number(),
  }).index("by_room", ["roomId", "createdAt"]),
  // A file the owner uploaded from his browser to GoFile for TorBox to fetch (My files, convex/myFiles.ts): GoFile's
  // copy is deleted once TorBox has it.
  // My files' pictures: one frame of each file, grabbed once by the owner's browser (src/features/files/thumbs.ts).
  myFileThumbs: defineTable({
    webdlId: v.number(),
    fileId: v.number(),
    storageId: v.id("_storage"),
    // Which way it was made (thumbs.ts THUMB_VERSION); older pictures are made again. Unset is the first, 320 wide.
    version: v.optional(v.number()),
  }).index("by_file", ["webdlId", "fileId"]),
  // Files the owner removed from My files that TorBox can't delete alone: one of several in a folder's download.
  myFileHidden: defineTable({ webdlId: v.number(), fileId: v.number() }),
  myFileUploads: defineTable({
    webdlId: v.number(),
    gofileFolder: v.string(),
    gofileToken: v.string(),
    addedAt: v.number(),
  }),
});
