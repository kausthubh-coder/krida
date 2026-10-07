import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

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
  popularity: v.optional(v.number()),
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
  genres: v.array(v.string()),
  reason: v.optional(v.string()),
});

export const ratingsValidator = v.object({
  score: v.optional(v.number()),
  imdb: v.optional(v.number()),
  tomatoes: v.optional(v.number()),
  popcorn: v.optional(v.number()),
  metacritic: v.optional(v.number()),
  letterboxd: v.optional(v.number()),
  mal: v.optional(v.number()),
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

export const introValidator = v.object({ start: v.number(), end: v.number(), source: v.string() });

export const sourceSummaryValidator = v.object({
  addon: v.string(),
  resolution: v.optional(v.string()),
  quality: v.optional(v.string()),
  size: v.optional(v.number()),
  filename: v.optional(v.string()),
});

export default defineSchema({
  profiles: defineTable({
    name: v.string(),
    hue: v.number(),
    passwordHash: v.string(),
    salt: v.string(),
    order: v.number(),
    failedAttempts: v.number(),
    lockedUntil: v.optional(v.number()),
    prefs: prefsValidator,
  }),

  // Catalog rows (AIOStreams catalogs, Cinemeta popular and genre rows), refreshed on a schedule so
  // the home screen reads them instantly.
  catalogCache: defineTable({
    key: v.string(),
    title: v.string(),
    type: v.union(v.literal("movie"), v.literal("series")),
    source: v.string(),
    items: v.array(catalogItemValidator),
    fetchedAt: v.number(),
  }).index("by_key", ["key"]),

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
    genres: v.optional(v.array(v.string())),
    items: v.array(recItemValidator),
    order: v.number(),
    computedAt: v.number(),
  }).index("by_profile", ["profileId", "order"]),

  // Ratings and ids for a title from MDBList and TMDB, and the titles TMDB says its fans also liked.
  titleInfo: defineTable({
    imdbId: v.string(),
    tmdbId: v.optional(v.number()),
    tmdbType: v.optional(v.union(v.literal("movie"), v.literal("tv"))),
    ratings: v.optional(ratingsValidator),
    certification: v.optional(v.string()),
    trailer: v.optional(v.string()),
    ratedAt: v.optional(v.number()),
    // IMDb ids, best first.
    similar: v.optional(v.array(v.object({ id: v.string(), type: v.union(v.literal("movie"), v.literal("series")) }))),
    similarAt: v.optional(v.number()),
  })
    .index("by_imdb", ["imdbId"])
    .index("by_tmdb", ["tmdbType", "tmdbId"]),

  // What a profile told Krida about a title: not for me, I like this, love this.
  feedback: defineTable({
    profileId: v.id("profiles"),
    id: v.string(),
    type: v.union(v.literal("movie"), v.literal("series")),
    value: v.union(v.literal("down"), v.literal("up"), v.literal("love")),
    name: v.string(),
    poster: v.optional(v.string()),
    at: v.number(),
  })
    .index("by_profile", ["profileId", "at"])
    .index("by_profile_id", ["profileId", "id"]),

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
    // Simkl said "slow down" (429): nothing is sent or fetched before this.
    backoffUntil: v.optional(v.number()),
    // Requests made today (UTC), to stay well inside the user's shared daily allowance.
    usage: v.optional(v.object({ day: v.string(), count: v.number() })),
  }).index("by_profile", ["profileId", "provider"]),

  // Changes made in Krida waiting to go to Simkl, batched and retried with backoff.
  syncOutbox: defineTable({
    profileId: v.id("profiles"),
    op: v.union(v.literal("watched"), v.literal("plan"), v.literal("unplan"), v.literal("rate")),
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
    }),
    at: v.number(),
    attempts: v.number(),
    nextAt: v.number(),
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
    lastWatchedAt: v.optional(v.number()),
    addedAt: v.optional(v.number()),
  })
    .index("by_profile", ["profileId", "source"])
    .index("by_profile_id", ["profileId", "id"])
    .index("by_status", ["profileId", "status"])
    .index("by_profile_external", ["profileId", "source", "externalId"]),

  sessions: defineTable({
    profileId: v.id("profiles"),
    tokenHash: v.string(),
    createdAt: v.number(),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_profile", ["profileId"]),

  library: defineTable({
    profileId: v.id("profiles"),
    type: v.union(v.literal("movie"), v.literal("series")),
    imdbId: v.string(),
    name: v.string(),
    poster: v.optional(v.string()),
    year: v.optional(v.string()),
    addedAt: v.number(),
    // On the profile's Simkl watchlist and kept in step with it: it leaves My list when it leaves there.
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
    updatedAt: v.number(),
  })
    .index("by_profile_updated", ["profileId", "updatedAt"])
    .index("by_profile_video", ["profileId", "media.videoId"])
    .index("by_profile_imdb", ["profileId", "media.imdbId", "updatedAt"]),

  // Raw addon results stay on the server: their URLs carry account credentials.
  sourceLists: defineTable({
    key: v.string(),
    items: v.array(
      v.object({
        url: v.string(),
        name: v.string(),
        description: v.string(),
        filename: v.optional(v.string()),
        size: v.optional(v.number()),
      }),
    ),
    fetchedAt: v.number(),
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
    source: v.optional(sourceSummaryValidator),
    audios: v.array(
      v.object({
        language: v.optional(v.string()),
        title: v.optional(v.string()),
        codec: v.optional(v.string()),
        channels: v.optional(v.number()),
      }),
    ),
    createdAt: v.number(),
  }).index("by_videoId", ["videoId", "createdAt"]),

  rooms: defineTable({
    hostId: v.id("profiles"),
    // "solo": someone pressed Play. "party": a shared space that outlives any one title.
    kind: v.optional(v.union(v.literal("solo"), v.literal("party"))),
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
    requestedBy: v.optional(v.id("profiles")),
    status: v.union(
      v.literal("idle"),
      v.literal("choosing"),
      v.literal("preparing"),
      v.literal("ready"),
      v.literal("error"),
    ),
    step: v.optional(v.string()),
    error: v.optional(v.string()),
    streamId: v.optional(v.id("streams")),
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
  }).index("by_lastActive", ["lastActiveAt"]),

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
  })
    .index("by_to_status", ["toId", "status"])
    .index("by_room", ["roomId"]),

  messages: defineTable({
    roomId: v.id("rooms"),
    profileId: v.id("profiles"),
    kind: v.union(v.literal("chat"), v.literal("reaction"), v.literal("event")),
    body: v.string(),
    createdAt: v.number(),
  }).index("by_room", ["roomId", "createdAt"]),
});
