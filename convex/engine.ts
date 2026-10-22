import { v } from "convex/values";
import { internalAction, internalQuery, type ActionCtx } from "./_generated/server";
import { internalMutation } from "./functions";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { createStream, fetchSegments, resolveToTorbox, SourceError, type RawSource } from "./lib/providers";
import { parseSource } from "./lib/parse";
import { contextFor, rankSources, sourceKey, type RankContext, type Screen } from "./lib/rank";
import { loadSources } from "./sources";
import { introValidator, mediaValidator, screenValidator, sourceSummaryValidator, subtitleTrackValidator } from "./schema";

type Media = NonNullable<Doc<"rooms">["media"]>;
/** Who a stream is picked for: their language settings and their screen. */
type Viewer = { audioLang?: string; subLang?: string; screen?: Screen };
/** Which source to play: its key (current pickers), its list position (older tabs), or neither for Krida's pick. */
type Choice = { index?: number; key?: string };

const AUTO_TRIES = 4;
/** A prepared stream stays good to start from for this long (expired TorBox sessions are refreshed). */
const WARM_TTL_MS = 3 * 60 * 60 * 1000;
/**
 * After that, its file is restarted with one TorBox call instead of being searched for again. TorBox keeps a file
 * for 30 days after it was last downloaded, so streams not started in that time are dropped (`sweep`).
 */
const REUSE_MS = 30 * 24 * 60 * 60 * 1000;
const SWEEP_BATCH = 200;
/** A build that hasn't finished by now has died with its action; the next request builds again. */
const BUILD_TTL_MS = 3 * 60 * 1000;
const BUILD_POLL_MS = 500;

/** The same ranking the source sheet shows: Krida's pick first, then the next best distinct files, then other
 * copies of those files. Files that look like another episode are only tried when nothing else is left. */
function autoCandidates(items: RawSource[], ctx: RankContext) {
  const { best, pick } = rankSources(items, ctx);
  const good = [pick, ...best.filter((o) => o !== pick && !o.mismatch)].filter((o) => !!o);
  const odd = best.filter((o) => o.mismatch);
  return [...good.map((o) => o.index), ...good.flatMap((o) => o.indices.slice(1)), ...odd.flatMap((o) => o.indices)]
    .slice(0, AUTO_TRIES);
}

/** The file someone picked, then other copies of it. A key that is no longer listed fails rather than playing
 * whatever has moved into its old position. */
function chosenCandidates(items: RawSource[], ctx: RankContext, choice: Choice) {
  if (choice.key === undefined) return choice.index !== undefined ? [choice.index] : autoCandidates(items, ctx);
  const at = items.findIndex((item) => sourceKey(item) === choice.key);
  if (at === -1) throw new SourceError("That source isn’t listed anymore. Pick another one.");
  const copies = rankSources(items, ctx).options.find((o) => o.indices.includes(at))?.indices ?? [];
  return [at, ...copies.filter((i) => i !== at)].slice(0, AUTO_TRIES);
}

/** The language settings of whoever asked, and the screen it's for; they change Krida's pick. */
async function viewerOf(ctx: ActionCtx, profileId?: Id<"profiles">, screen?: Screen): Promise<Viewer> {
  const prefs = profileId ? await ctx.runQuery(internal.profiles.prefsOf, { profileId }) : null;
  return { audioLang: prefs?.audioLang, subLang: prefs?.subLang, screen };
}

/**
 * Streams are only reused for the same languages and screen: "" (none), "eng|jpn", "eng|#sdr". Older tabs send no
 * screen and keep the keys they had.
 */
const rankKey = ({ audioLang, subLang, screen }: Viewer) =>
  (audioLang || subLang ? `${audioLang ?? ""}|${subLang ?? ""}` : "") + (screen ? `#${screen}` : "");

/** Ranking context for a room: the episode, plus the languages and screen of whoever it's for. */
function rankContext(media: Media, viewer: Viewer): RankContext {
  return {
    ...contextFor(media.type, media.videoId),
    name: media.name,
    ...(media.season !== undefined ? { season: media.season } : {}),
    ...(media.episode !== undefined ? { episode: media.episode } : {}),
    ...viewer,
  };
}

class Superseded extends Error {}

/** Skip times by IMDb id; anime episodes use the IMDb episode they map to. */
function segmentsFor(media: Media) {
  if (media.ref) return fetchSegments(media.ref.imdbId, media.ref.season, media.ref.episode);
  if (!media.imdbId.startsWith("tt")) return Promise.resolve({} as Awaited<ReturnType<typeof fetchSegments>>);
  return media.type === "series" ? fetchSegments(media.imdbId, media.season, media.episode) : fetchSegments(media.imdbId);
}

/**
 * Find sources, hand one to TorBox, and start TorBox's browser stream. Tries the given source, or the
 * best few automatically. `step` reports progress and throws Superseded if nobody wants this anymore.
 */
async function buildStream(
  ctx: ActionCtx,
  media: Media,
  choice: Choice,
  viewer: Viewer,
  step: (text: string) => Promise<void> = async () => {},
): Promise<Doc<"streams">> {
  await step("Finding sources…");
  const items = await loadSources(ctx, media.type, media.videoId);
  const segmentsLookup = segmentsFor(media);
  if (items.length === 0) throw new SourceError("No sources found for this title yet.");
  const ranking = rankContext(media, viewer);
  const candidates = chosenCandidates(items, ranking, choice);

  let lastError: unknown;
  for (const i of candidates) {
    const item = items[i];
    if (!item) continue;
    const t0 = Date.now();
    try {
      await step("Adding to TorBox…");
      const { torrentId, fileId, hash } = await resolveToTorbox(item, ranking);
      const resolvedMs = Date.now() - t0;
      await step("Starting stream…");
      const { chapterIntro, ...stream } = await createStream(torrentId, fileId);
      const segments = await segmentsLookup;
      const intro = segments.intro ?? chapterIntro;
      console.log(`prepared ${media.videoId} source ${i}: resolve ${resolvedMs}ms, total ${Date.now() - t0}ms`);
      const info = parseSource(item.name, item.description, item.filename, item.size);
      return await ctx.runMutation(internal.engine.insertStream, {
        torrentId,
        fileId,
        ...stream,
        intro,
        recap: segments.recap,
        outro: segments.outro,
        hash: stream.hash ?? hash,
        videoId: media.videoId,
        sourceIndex: i,
        sourceKey: sourceKey(item),
        rankedFor: rankKey(viewer),
        source: {
          addon: info.addon,
          resolution: info.resolution,
          quality: info.quality,
          size: info.size,
          filename: info.filename,
        },
      });
    } catch (error) {
      if (error instanceof Superseded) throw error;
      lastError = error;
      console.warn(`source ${i} failed after ${Date.now() - t0}ms`, error instanceof Error ? error.message : error);
    }
  }
  throw lastError ?? new SourceError("No source worked.");
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A new TorBox session for a file prepared before, or null if the stream was swept meanwhile. */
async function restartStream(ctx: ActionCtx, stream: Doc<"streams">, step: (text: string) => Promise<void>) {
  await step("Starting stream…");
  const { presignedToken, domain, subtitles } = await createStream(stream.torrentId, stream.fileId);
  return await ctx.runMutation(internal.engine.restarted, { streamId: stream._id, presignedToken, domain, subtitles });
}

/**
 * Krida's pick for an episode in these languages on this kind of screen: a stream prepared earlier (restarted if it's
 * been a while), the one being prepared right now, or a new one. One build per episode and viewer at a time, so a
 * warm-up and a press of Play never hand the same
 * file to TorBox twice. Without `step` (a warm-up), it leaves a build already under way alone.
 */
async function sharedStream(
  ctx: ActionCtx,
  media: Media,
  viewer: Viewer,
  step?: (text: string) => Promise<void>,
): Promise<{ stream: Doc<"streams">; warm: boolean } | null> {
  const key = { videoId: media.videoId, rankedFor: rankKey(viewer) };
  let claimId: Id<"streamBuilds">;
  let earlier: Doc<"streams"> | null;
  for (;;) {
    const claim = await ctx.runMutation(internal.engine.claimBuild, key);
    if (claim.stream) return { stream: claim.stream, warm: true };
    if (claim.claimId) { claimId = claim.claimId; earlier = claim.earlier; break; }
    if (!step) return null;
    // Someone else (usually a warm-up from resting on Play) is building it: show how far they've got.
    await step(claim.step ?? "Starting stream…");
    await sleep(BUILD_POLL_MS);
  }
  const report = async (text: string) => {
    await step?.(text);
    await ctx.runMutation(internal.engine.buildStep, { claimId, step: text });
  };
  try {
    // The same file as last time, which also resumes on the copy someone was watching.
    if (earlier) {
      try {
        const stream = await restartStream(ctx, earlier, report);
        if (stream) return { stream, warm: true };
      } catch (error) {
        if (error instanceof Superseded) throw error;
        console.warn(`restarting ${media.videoId} failed, finding it again`, error instanceof Error ? error.message : error);
      }
    }
    return { stream: await buildStream(ctx, media, {}, viewer, report), warm: false };
  } finally {
    await ctx.runMutation(internal.engine.releaseBuild, { ...key, claimId });
  }
}

export const prepare = internalAction({
  args: {
    roomId: v.id("rooms"),
    jobId: v.number(),
    index: v.optional(v.number()),
    // The picked file's `sourceKey`, which survives the list being fetched again in a new order.
    key: v.optional(v.string()),
    startAt: v.number(),
    // The screens in the room: SDR if anyone's is (see rooms.screenFor).
    screen: v.optional(screenValidator),
  },
  handler: async (ctx, { roomId, jobId, index, key, screen }) => {
    const room = await ctx.runQuery(internal.rooms.getInternal, { roomId });
    if (!room || room.jobId !== jobId || !room.media) return;
    const media = room.media;
    const step = async (text: string) => {
      const current = await ctx.runMutation(internal.rooms.setStep, { roomId, jobId, step: text });
      if (!current) throw new Superseded();
    };

    try {
      const viewer = await viewerOf(ctx, room.requestedBy, screen);
      // Something already prepared ahead of time (queued, or the next episode) starts at once.
      const { stream, warm } =
        index === undefined && key === undefined
          ? (await sharedStream(ctx, media, viewer, step))!
          : { stream: await buildStream(ctx, media, { index, key }, viewer, step), warm: false };
      const streamId = stream._id;
      if (warm) {
        console.log(`prepared ${media.videoId} from a warm stream`);
        // Skip times may have been added to IntroDB since this was prepared.
        const segments = await segmentsFor(media);
        await ctx.runMutation(internal.engine.patchSegments, {
          streamId,
          intro: segments.intro ?? stream.intro,
          recap: segments.recap,
          outro: segments.outro,
        });
      }
      await ctx.runMutation(internal.rooms.setReady, {
        roomId,
        jobId,
        streamId,
        sourceIndex: stream.sourceIndex ?? 0,
        source: stream.source ?? { addon: "Source" },
      });
    } catch (error) {
      if (error instanceof Superseded) return;
      console.error("prepare failed", error);
      const message =
        error instanceof SourceError
          ? error.message
          : "Something went wrong starting this stream. Try another source.";
      await ctx.runMutation(internal.rooms.setError, { roomId, jobId, error: message });
    }
  },
});

/** Prepare a stream before anyone asks for it, so switching to it is instant. */
export const warm = internalAction({
  // Ranked for this profile's languages and screen; without them (older callers), for none.
  args: { media: mediaValidator, profileId: v.optional(v.id("profiles")), screen: v.optional(screenValidator) },
  handler: async (ctx, { media, profileId, screen }) => {
    try {
      await sharedStream(ctx, media, await viewerOf(ctx, profileId, screen));
    } catch (error) {
      // Nothing waits on a warm-up; the real request will try again and report any problem.
      console.warn(`warm ${media.videoId} failed`, error instanceof Error ? error.message : error);
    }
  },
});

/**
 * A recent stream for this episode ranked for this viewer, or else the right to build one now, with the last
 * stream from the past month to restart first.
 */
export const claimBuild = internalMutation({
  args: { videoId: v.string(), rankedFor: v.string() },
  handler: async (ctx, { videoId, rankedFor }) => {
    const now = Date.now();
    const recent = await ctx.db
      .query("streams")
      .withIndex("by_videoId", (q) => q.eq("videoId", videoId).gt("createdAt", now - REUSE_MS))
      .order("desc")
      .take(20);
    const latest = recent.find((s) => (s.rankedFor ?? "") === rankedFor) ?? null;
    if (latest && now - latest.createdAt < WARM_TTL_MS) return { stream: latest, claimed: false, claimId: null, earlier: null };
    const builds = await ctx.db
      .query("streamBuilds")
      .withIndex("by_video", (q) => q.eq("videoId", videoId).eq("rankedFor", rankedFor))
      .collect();
    const building = builds.find((b) => now - b.startedAt < BUILD_TTL_MS);
    if (building) return { stream: null, claimed: false, claimId: null, earlier: null, step: building.step };
    for (const b of builds) await ctx.db.delete(b._id);
    const claimId = await ctx.db.insert("streamBuilds", { videoId, rankedFor, startedAt: now });
    return { stream: null, claimed: true, claimId, earlier: latest };
  },
});

/** A restarted stream counts as prepared now: it starts at once for a while, and the sweep keeps it a month more. */
export const restarted = internalMutation({
  // Subtitles too, for streams prepared before their tracks were kept.
  args: { streamId: v.id("streams"), presignedToken: v.string(), domain: v.string(), subtitles: v.optional(v.array(subtitleTrackValidator)) },
  handler: async (ctx, { streamId, presignedToken, domain, subtitles }) => {
    if (!(await ctx.db.get(streamId))) return null;
    await ctx.db.patch(streamId, { presignedToken, domain, subtitles, createdAt: Date.now() });
    return await ctx.db.get(streamId);
  },
});

/**
 * Drops streams nobody started in a month, a batch at a time. A room plays a stream for hours at most, so none in
 * use is old enough to go.
 */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const old = await ctx.db
      .query("streams")
      .withIndex("by_createdAt", (q) => q.lt("createdAt", Date.now() - REUSE_MS))
      .take(SWEEP_BATCH);
    for (const s of old) await ctx.db.delete(s._id);
    if (old.length === SWEEP_BATCH) await ctx.scheduler.runAfter(0, internal.engine.sweep, {});
  },
});

export const buildStep = internalMutation({
  args: { claimId: v.id("streamBuilds"), step: v.string() },
  handler: async (ctx, { claimId, step }) => {
    if (await ctx.db.get(claimId)) await ctx.db.patch(claimId, { step });
  },
});

export const releaseBuild = internalMutation({
  args: { videoId: v.string(), rankedFor: v.string(), claimId: v.id("streamBuilds") },
  handler: async (ctx, { videoId, rankedFor, claimId }) => {
    const build = await ctx.db.get(claimId);
    if (build?.videoId === videoId && build.rankedFor === rankedFor) await ctx.db.delete(claimId);
  },
});

const audioValidator = v.object({
  language: v.optional(v.string()),
  title: v.optional(v.string()),
  codec: v.optional(v.string()),
  channels: v.optional(v.number()),
});

export const insertStream = internalMutation({
  args: {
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
    audios: v.array(audioValidator),
    subtitles: v.optional(v.array(subtitleTrackValidator)),
    videoId: v.optional(v.string()),
    sourceIndex: v.optional(v.number()),
    sourceKey: v.optional(v.string()),
    rankedFor: v.optional(v.string()),
    source: v.optional(sourceSummaryValidator),
  },
  handler: async (ctx, args) => (await ctx.db.get(await ctx.db.insert("streams", { ...args, createdAt: Date.now() })))!,
});

export const getStream = internalQuery({
  args: { streamId: v.id("streams") },
  handler: async (ctx, { streamId }) => await ctx.db.get(streamId),
});

export const patchSegments = internalMutation({
  args: {
    streamId: v.id("streams"),
    intro: v.optional(introValidator),
    recap: v.optional(introValidator),
    outro: v.optional(introValidator),
  },
  handler: async (ctx, { streamId, intro, recap, outro }) => {
    await ctx.db.patch(streamId, { intro, recap, outro });
  },
});

export const patchStream = internalMutation({
  args: { streamId: v.id("streams"), presignedToken: v.string(), domain: v.string() },
  handler: async (ctx, { streamId, presignedToken, domain }) => {
    await ctx.db.patch(streamId, { presignedToken, domain });
  },
});
