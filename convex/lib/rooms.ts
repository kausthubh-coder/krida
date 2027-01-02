import { ConvexError } from "convex/values";
import { type MutationCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { Screen } from "./rank";

type Media = NonNullable<Doc<"rooms">["media"]>;

export const CLOSE_GRACE_MS = 30_000;

/** A party nobody has touched for this long no longer counts as the one you're in. */
export const PARTY_TTL_MS = 12 * 60 * 60 * 1000;

/** Heartbeats arrive every 5–10 s; anyone silent for longer than this isn't "here". */
const PRESENT_MS = 20_000;

/** Gone this long without leaving (closed the tab, laptop asleep) counts as having left. */
export const AWAY_LEAVE_MS = 10 * 60 * 1000;

/** A party with nobody watching or in the lobby for this long ends. */
export const IDLE_CLOSE_MS = 30 * 60 * 1000;

/** How long a switch request waits for an answer. */
export const SWITCH_TTL_MS = 30_000;

/** Everyone's in for a suggestion: this long to cancel before it starts. */
const START_DELAY_MS = 3_000;

/** Housekeeping (invites, people who left without leaving, idle parties) runs this often while a room is open. */
const SWEEP_EVERY_MS = 2 * 60 * 1000;

export const SUGGESTION_LIMIT = 20;

/** The binge group someone picked earlier in this room, if `media` is an episode of the same show. */
export const bingeFor = (room: Pick<Doc<"rooms">, "binge">, media: Media) =>
  media.type === "series" && room.binge?.show === media.imdbId ? room.binge.group : undefined;

export async function getRoomOrThrow(ctx: MutationCtx, roomId: Id<"rooms">) {
  const room = await ctx.db.get(roomId);
  if (!room || room.closedAt) throw new ConvexError({ code: "NOT_FOUND", message: "This party has ended" });
  return room;
}

/**
 * Acting on a room takes having joined it. Any row counts, left or swept: a laptop waking may send a pause before
 * its heartbeat puts it back.
 */
export async function requireMember(ctx: MutationCtx, roomId: Id<"rooms">, profileId: Id<"profiles">) {
  const member = await ctx.db
    .query("roomMembers")
    .withIndex("by_room_profile", (q) => q.eq("roomId", roomId).eq("profileId", profileId))
    .first();
  if (!member) throw new ConvexError({ code: "FORBIDDEN", message: "You're not in this party" });
  return member;
}

/** A guest from a one-use link (a temporary profile) watches only in the party they were invited to. */
export function isGuest(profile: Doc<"profiles">) {
  return profile.expiresAt !== undefined;
}

export function guestOnly() {
  return new ConvexError({ code: "FORBIDDEN", message: "Guests can only watch in the party they were invited to" });
}

export async function requireGuestRoom(ctx: MutationCtx, profile: Doc<"profiles">, roomId: Id<"rooms">) {
  if (!isGuest(profile)) return;
  const invites = await ctx.db
    .query("temporaryInvites")
    .withIndex("by_room", (q) => q.eq("roomId", roomId))
    .collect();
  if (!invites.some((i) => i.profileId === profile._id)) throw guestOnly();
}

/** Where playback is right now, from the room's last anchor. */
export function currentPosition(room: Doc<"rooms">, now = Date.now()) {
  const p = room.playback;
  return p.playing ? p.position + (now - p.anchorAt) / 1000 : p.position;
}

export function mediaTitle(media: Media) {
  return media.season !== undefined && media.episode !== undefined
    ? `${media.name} S${media.season} E${media.episode}`
    : media.name;
}

export async function upsertMember(
  ctx: MutationCtx,
  roomId: Id<"rooms">,
  profileId: Id<"profiles">,
  watching = true,
  screen?: Screen,
) {
  const now = Date.now();
  const member = await ctx.db
    .query("roomMembers")
    .withIndex("by_room_profile", (q) => q.eq("roomId", roomId).eq("profileId", profileId))
    .first();
  if (member)
    await ctx.db.patch(member._id, { left: false, swept: false, lastSeenAt: now, watching, ...(screen ? { screen } : {}) });
  else
    await ctx.db.insert("roomMembers", {
      roomId,
      profileId,
      joinedAt: now,
      lastSeenAt: now,
      buffering: false,
      position: 0,
      watching,
      left: false,
      screen,
    });
}

/**
 * Someone leaving a party behind for good: leave every other party they're still in. A room they're watching
 * alone (on the TV, say, while the phone joins a party) carries on.
 */
export async function leaveOtherParties(ctx: MutationCtx, profileId: Id<"profiles">, keep: Id<"rooms">) {
  // Nothing deletes memberships, so only recent ones are read. Anyone silent for AWAY_LEAVE_MS is swept out, and a
  // swept row silent for PARTY_TTL_MS no longer comes back (heartbeat), so older rows are out for good.
  const memberships = await ctx.db
    .query("roomMembers")
    .withIndex("by_profile", (q) => q.eq("profileId", profileId).gt("lastSeenAt", Date.now() - PARTY_TTL_MS))
    .collect();
  for (const m of memberships) {
    // A row the sweep counted out is still one heartbeat from being back in: it needs leaving too.
    if (m.roomId === keep || (m.left && !m.swept)) continue;
    if ((await ctx.db.get(m.roomId))?.kind !== "party") continue;
    await ctx.db.patch(m._id, { left: true, watching: false, swept: false });
    if (!m.left) await ctx.scheduler.runAfter(CLOSE_GRACE_MS, internal.rooms.closeIfEmpty, { roomId: m.roomId });
  }
}

/**
 * The host is gone: the permanent profile who joined first among those still here hosts now, so someone can still
 * add guests. A guest never hosts; with only guests left, nothing changes.
 */
export async function passHost(ctx: MutationCtx, roomId: Id<"rooms">, remaining: Doc<"roomMembers">[]) {
  for (const m of [...remaining].sort((a, b) => a.joinedAt - b.joinedAt)) {
    const profile = await ctx.db.get(m.profileId);
    if (profile && !isGuest(profile)) {
      await ctx.db.patch(roomId, { hostId: profile._id });
      return;
    }
  }
}

/**
 * A friend dropped into a solo room and has gone again: with only the host left and nobody invited, it's watching
 * alone again, so it no longer shows as a party or outlives the host walking away.
 */
export async function backToSoloIfAlone(ctx: MutationCtx, roomId: Id<"rooms">, stillHere: Doc<"roomMembers">[]) {
  const room = await ctx.db.get(roomId);
  if (!room?.startedSolo || room.kind !== "party") return;
  if (stillHere.length !== 1 || stillHere[0].profileId !== room.hostId) return;
  const invites = await ctx.db
    .query("invites")
    .withIndex("by_room", (q) => q.eq("roomId", roomId))
    .collect();
  if (invites.some((i) => i.status === "pending" && i.kind !== "knock")) return;
  await ctx.db.patch(roomId, { kind: "solo" });
}

export async function event(ctx: MutationCtx, roomId: Id<"rooms">, profileId: Id<"profiles">, body: string) {
  await ctx.db.insert("messages", { roomId, profileId, kind: "event", body, createdAt: Date.now() });
}

/** Members who are in the room right now (lobby or player), not browsing elsewhere or gone. */
export async function presentMembers(ctx: MutationCtx, roomId: Id<"rooms">) {
  const now = Date.now();
  const rows = await ctx.db
    .query("roomMembers")
    .withIndex("by_room", (q) => q.eq("roomId", roomId))
    .collect();
  return rows.filter((m) => !m.left && (m.watching ?? true) && now - m.lastSeenAt < PRESENT_MS);
}

/** An action that took longer than this to arrive waited out a lost connection. */
const LATE_CONTROL_MS = 10_000;
/** A stall holds the room after 2.5 seconds (`holdStep`), so one much further behind is from a device that was away. */
const BEHIND_S = 8;

/**
 * Whether an action comes from someone catching up with a room that went on without them. Convex sends what was pressed
 * offline once it's back, however old, and a laptop that slept says "wait" from where it fell asleep. Either would stop
 * the film for whoever watched on and take them back there. Alone it still counts: there it's your own place.
 */
export async function fromTheRoomsPast(
  ctx: MutationCtx, room: Doc<"rooms">, by: Id<"profiles">,
  { action, position, at }: { action: string; position: number; at?: number },
) {
  const late = at !== undefined && Date.now() - at > LATE_CONTROL_MS;
  const behind = action === "wait" && room.playback.playing && currentPosition(room) - position > BEHIND_S;
  if (!late && !behind) return false;
  const others = (await presentMembers(ctx, room._id)).filter((m) => m.profileId !== by);
  // When everyone else is stalled too, nobody has gone on: the room waits, and misses nothing.
  return others.some((m) => late || !m.buffering);
}

/**
 * Nobody but `by` is in the player: stop the shared clock, so whoever comes back carries on from where it was left
 * instead of minutes later. `since` is when `by` stopped watching, at most the presence window ago. Returns whether
 * it stopped.
 */
export async function pauseIfNobodyWatching(ctx: MutationCtx, room: Doc<"rooms">, by: Id<"profiles">, since: number) {
  if (!room.playback.playing) return false;
  const others = (await presentMembers(ctx, room._id)).filter((m) => m.profileId !== by);
  if (others.length > 0) return false;
  const now = Date.now();
  const at = Math.max(since, room.playback.anchorAt, now - PRESENT_MS);
  await ctx.db.patch(room._id, {
    playback: { playing: false, position: currentPosition(room, at), anchorAt: now, seq: room.playback.seq + 1, action: "pause", by },
  });
  return true;
}

/**
 * The screen to pick a stream for: SDR if anyone here, or whoever asked, is on one. An SDR picture looks right on
 * an HDR screen; an HDR one comes out dark on SDR. The app's pick only when everyone is in Krida for Windows, since
 * a browser plays the same file through TorBox's conversion. Unknown when nobody has said (older tabs).
 */
export async function screenFor(ctx: MutationCtx, roomId: Id<"rooms">, by?: Id<"profiles">): Promise<Screen | undefined> {
  const now = Date.now();
  const rows = await ctx.db
    .query("roomMembers")
    .withIndex("by_room", (q) => q.eq("roomId", roomId))
    .collect();
  const screens = rows
    .filter((m) => m.profileId === by || (!m.left && (m.watching ?? true) && now - m.lastSeenAt < PRESENT_MS))
    .map((m) => m.screen);
  if (screens.includes("sdr")) return "sdr";
  if (screens.includes("hdr")) return "hdr";
  if (screens.includes("samsung")) return "samsung";
  return screens.length > 0 && screens.every((s) => s === "app") ? "app" : undefined;
}

/** End a room: everyone out, pending invites cancelled. */
export async function closeRoom(ctx: MutationCtx, room: Doc<"rooms">) {
  const now = Date.now();
  await ctx.db.patch(room._id, {
    closedAt: now,
    starting: undefined,
    switchRequest: undefined,
    playback: { ...room.playback, playing: false, position: currentPosition(room, now), anchorAt: now },
  });
  const members = await ctx.db
    .query("roomMembers")
    .withIndex("by_room", (q) => q.eq("roomId", room._id))
    .collect();
  // Swept rows too: a room opened again within the grace period mustn't take back a laptop that wakes later.
  for (const m of members) if (!m.left || m.swept) await ctx.db.patch(m._id, { left: true, watching: false, swept: false });
  const invites = await ctx.db
    .query("invites")
    .withIndex("by_room", (q) => q.eq("roomId", room._id))
    .collect();
  for (const i of invites) if (i.status === "pending") await ctx.db.patch(i._id, { status: "cancelled" });
}

/**
 * When everyone in the room is in for one suggestion, start a short countdown. Anyone can cancel it;
 * otherwise `startSuggestion` puts it on.
 */
export async function maybeStart(ctx: MutationCtx, roomId: Id<"rooms">) {
  const room = await ctx.db.get(roomId);
  // Only from the lobby: a vote can never cut into something that's playing.
  if (!room || room.closedAt || room.starting || room.status !== "idle") return;
  const present = await presentMembers(ctx, roomId);
  // Alone, there's nobody to agree with: Play now is the way.
  if (present.length < 2) return;
  const ready = (room.suggestions ?? []).find((s) => present.every((m) => s.inIds.includes(m.profileId)));
  if (!ready) return;
  const at = Date.now() + START_DELAY_MS;
  await ctx.db.patch(roomId, { starting: { suggestionId: ready.id, at } });
  await ctx.scheduler.runAfter(START_DELAY_MS, internal.rooms.startSuggestion, { roomId, suggestionId: ready.id, at });
}

export async function startJob(
  ctx: MutationCtx,
  room: Doc<"rooms">,
  args: { index?: number; key?: string; startAt: number; media?: Media; by: Id<"profiles">; autoStreak?: number },
) {
  const media = args.media ?? room.media;
  if (!media) throw new ConvexError({ code: "INVALID", message: "Pick something to watch first" });
  const jobId = (room.jobId ?? 0) + 1;
  const now = Date.now();
  const switching = !!args.media && args.media.videoId !== room.media?.videoId;
  await ctx.db.patch(room._id, {
    ...(args.media ? { media: args.media, streamId: undefined, source: undefined, sourceIndex: undefined } : {}),
    youtube: undefined,
    // A new title settles whatever was pending about the old one.
    ...(switching
      ? {
          stopAfter: undefined,
          credits: undefined,
          suggestions: (room.suggestions ?? []).filter((s) => s.media.videoId !== media.videoId),
        }
      : {}),
    next: room.next?.media.videoId === media.videoId ? undefined : room.next,
    starting: undefined,
    switchRequest: undefined,
    status: "preparing",
    step: "Finding sources…",
    stepNote: undefined,
    error: undefined,
    errorDetail: undefined,
    sourceFallback: undefined,
    fetchable: undefined,
    jobId,
    requestedBy: args.by,
    autoStreak: args.autoStreak ?? 0,
    lastActiveAt: now,
    playback: {
      ...room.playback,
      playing: false,
      position: args.startAt,
      anchorAt: now,
      seq: room.playback.seq + 1,
      action: "preparing",
      by: args.by,
    },
  });
  await ctx.scheduler.runAfter(0, internal.engine.prepare, {
    roomId: room._id,
    jobId,
    index: args.index,
    key: args.key,
    startAt: args.startAt,
    screen: await screenFor(ctx, room._id, args.by),
  });
}

/**
 * Puts a film's YouTube upload on in a room: ready at once, with no TorBox job. Whoever asked presses play for
 * everyone once YouTube's player can, as with a file (`setReady`).
 */
export async function startYouTube(
  ctx: MutationCtx,
  room: Doc<"rooms">,
  args: { media: Media; upload: Doc<"rooms">["youtube"] & {}; startAt: number; by: Id<"profiles"> },
) {
  const now = Date.now();
  const switching = args.media.videoId !== room.media?.videoId;
  await ctx.db.patch(room._id, {
    media: args.media,
    youtube: args.upload,
    streamId: undefined,
    source: undefined,
    sourceIndex: undefined,
    ...(switching
      ? { stopAfter: undefined, credits: undefined, suggestions: (room.suggestions ?? []).filter((s) => s.media.videoId !== args.media.videoId) }
      : {}),
    next: room.next?.media.videoId === args.media.videoId ? undefined : room.next,
    starting: undefined,
    switchRequest: undefined,
    status: "ready",
    step: undefined,
    stepNote: undefined,
    error: undefined,
    errorDetail: undefined,
    sourceFallback: undefined,
    fetchable: undefined,
    // A TorBox job still running for the room finds it moved on and stops.
    jobId: (room.jobId ?? 0) + 1,
    requestedBy: args.by,
    autoStreak: 0,
    lastActiveAt: now,
    playback: { ...room.playback, playing: false, position: args.startAt, anchorAt: now, seq: room.playback.seq + 1, action: "ready", by: args.by },
  });
}

/**
 * Books the next sweep unless one is waiting. Sweeps book themselves while any room is open, so a deployment
 * with no rooms (most previews, most of the day) runs none; a cron every 15 minutes picks up anything missed.
 */
export async function bookSweep(ctx: MutationCtx) {
  const row = await ctx.db.query("jobs").withIndex("by_name", (q) => q.eq("name", "sweep")).first();
  const job = row?.jobId ? await ctx.db.system.get(row.jobId) : null;
  if (job?.state.kind === "pending") return;
  const jobId = await ctx.scheduler.runAfter(SWEEP_EVERY_MS, internal.rooms.sweep, {});
  if (row) await ctx.db.patch(row._id, { jobId });
  else await ctx.db.insert("jobs", { name: "sweep", jobId });
}

export async function newRoom(
  ctx: MutationCtx,
  hostId: Id<"profiles">,
  kind: "solo" | "party",
  media: Media | undefined,
) {
  const now = Date.now();
  await bookSweep(ctx);
  return await ctx.db.insert("rooms", {
    hostId,
    kind,
    media,
    status: media ? "choosing" : "idle",
    playback: { playing: false, position: 0, anchorAt: now, seq: 0 },
    createdAt: now,
    lastActiveAt: now,
    jobId: 0,
  });
}
