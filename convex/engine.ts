import { v } from "convex/values";
import { internalAction, internalMutation, internalQuery, type ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { createStream, fetchSegments, resolveToTorbox, SourceError, type RawSource } from "./lib/providers";
import { parseSource } from "./lib/parse";
import { contextFor, rankSources, type RankContext } from "./lib/rank";
import { loadSources } from "./sources";
import { introValidator, mediaValidator, sourceSummaryValidator } from "./schema";

type Media = NonNullable<Doc<"rooms">["media"]>;

const AUTO_TRIES = 4;
/** A prepared stream stays good to start from for this long (expired TorBox sessions are refreshed). */
const WARM_TTL_MS = 3 * 60 * 60 * 1000;

/** The same ranking the source sheet shows: Krida's pick first, then the next best distinct files. Files that
 * look like another episode are only tried when nothing else is left. */
function autoCandidates(items: RawSource[], ctx: RankContext) {
  const { best, pick } = rankSources(items, ctx);
  const order = [pick, ...best.filter((o) => o !== pick && !o.mismatch), ...best.filter((o) => o.mismatch)];
  return order
    .filter((o) => !!o)
    .slice(0, AUTO_TRIES)
    .map((o) => o.index);
}

/** Ranking context for a room: the episode, plus the language settings of whoever asked for it. */
async function rankContext(ctx: ActionCtx, media: Media, profileId?: Id<"profiles">): Promise<RankContext> {
  const prefs = profileId ? await ctx.runQuery(internal.profiles.prefsOf, { profileId }) : null;
  return {
    ...contextFor(media.type, media.videoId),
    name: media.name,
    ...(media.season !== undefined ? { season: media.season } : {}),
    ...(media.episode !== undefined ? { episode: media.episode } : {}),
    audioLang: prefs?.audioLang,
    subLang: prefs?.subLang,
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
  index: number | undefined,
  step: (text: string) => Promise<void> = async () => {},
  profileId?: Id<"profiles">,
): Promise<Id<"streams">> {
  await step("Finding sources…");
  const items = await loadSources(ctx, media.type, media.videoId);
  const segmentsLookup = segmentsFor(media);
  if (items.length === 0) throw new SourceError("No sources found for this title yet.");
  const candidates =
    index !== undefined ? [index] : autoCandidates(items, await rankContext(ctx, media, profileId));

  let lastError: unknown;
  for (const i of candidates) {
    const item = items[i];
    if (!item) continue;
    const t0 = Date.now();
    try {
      await step("Adding to TorBox…");
      const { torrentId, fileId, hash } = await resolveToTorbox(item);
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

export const prepare = internalAction({
  args: {
    roomId: v.id("rooms"),
    jobId: v.number(),
    index: v.optional(v.number()),
    startAt: v.number(),
  },
  handler: async (ctx, { roomId, jobId, index }) => {
    const room = await ctx.runQuery(internal.rooms.getInternal, { roomId });
    if (!room || room.jobId !== jobId || !room.media) return;
    const media = room.media;
    const step = async (text: string) => {
      const current = await ctx.runMutation(internal.rooms.setStep, { roomId, jobId, step: text });
      if (!current) throw new Superseded();
    };

    try {
      // Something already prepared ahead of time (queued, or the next episode) starts at once.
      const warm = index === undefined ? await ctx.runQuery(internal.engine.findWarm, { videoId: media.videoId }) : null;
      const streamId = warm?._id ?? (await buildStream(ctx, media, index, step, room.requestedBy));
      const stream = warm ?? (await ctx.runQuery(internal.engine.getStream, { streamId }))!;
      if (warm) {
        console.log(`prepared ${media.videoId} from a warm stream`);
        // Skip times may have been added to IntroDB since this was prepared.
        const segments = await segmentsFor(media);
        await ctx.runMutation(internal.engine.patchSegments, {
          streamId,
          intro: segments.intro ?? warm.intro,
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
  args: { media: mediaValidator },
  handler: async (ctx, { media }) => {
    const existing = await ctx.runQuery(internal.engine.findWarm, { videoId: media.videoId });
    if (existing) return;
    try {
      await buildStream(ctx, media, undefined);
    } catch (error) {
      // Nothing waits on a warm-up; the real request will try again and report any problem.
      console.warn(`warm ${media.videoId} failed`, error instanceof Error ? error.message : error);
    }
  },
});

export const findWarm = internalQuery({
  args: { videoId: v.string() },
  handler: async (ctx, { videoId }) => {
    const stream = await ctx.db
      .query("streams")
      .withIndex("by_videoId", (q) => q.eq("videoId", videoId))
      .order("desc")
      .first();
    return stream && Date.now() - stream.createdAt < WARM_TTL_MS ? stream : null;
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
    videoId: v.optional(v.string()),
    sourceIndex: v.optional(v.number()),
    source: v.optional(sourceSummaryValidator),
  },
  handler: async (ctx, args) => await ctx.db.insert("streams", { ...args, createdAt: Date.now() }),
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
