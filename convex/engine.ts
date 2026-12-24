import { v } from "convex/values";
import { internalAction, internalQuery, type ActionCtx } from "./_generated/server";
import { internalMutation } from "./functions";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { createStream, fetchSegments, NotOnTorbox, onceListed, resolveToTorbox, SlowSource, SourceError, UnavailableSource, type FailKind, type RawSource } from "./lib/providers";
import { parseSource, pending } from "./lib/parse";
import { contextFor, languageFor, rankSources, sourceKey, type RankContext, type Screen } from "./lib/rank";
import { sha256 } from "./lib/auth";
import { primeStream } from "./lib/hls";
import { showNamesOf } from "./lib/titleNames";
import { listKey, loadSources } from "./sources";
import { bingeFor } from "./lib/rooms";
import { track, trackError } from "./lib/telemetry";
import { introValidator, mediaValidator, playbackScreenValidator, sourceSummaryValidator, subtitleTrackValidator } from "./schema";

type Media = NonNullable<Doc<"rooms">["media"]>;
/** Who a stream is picked for: their language settings, their screen, and the binge group the room keeps to. */
type Viewer = { audioLang?: string; subLang?: string; screen?: Screen; binge?: string };
/** Which source to play: the selected key, its position if no key is supplied, or Krida’s pick. */
type Choice = { index?: number; key?: string };

const AUTO_TRIES = 4;
/**
 * A prepared stream stays good to start from for this long. TorBox's session for it may have run out by then: the
 * browser's playlist starts a new one (lib/hls.ts), and Krida's apps play the file itself, which needs none.
 */
const WARM_TTL_MS = 24 * 60 * 60 * 1000;
/**
 * After that, its file is restarted with one TorBox call instead of being searched for again. TorBox keeps a file
 * for 30 days after it was last downloaded, so streams not started in that time are dropped (`sweep`).
 */
const REUSE_MS = 30 * 24 * 60 * 60 * 1000;
const SWEEP_BATCH = 200;
/** A build that hasn't finished by now has died with its action; the next request builds again. */
const BUILD_TTL_MS = 3 * 60 * 1000;
const BUILD_POLL_MS = 500;
/** How long a copy gets to reach TorBox before the next is tried. The last one tried waits as long as it takes. */
const SLOW_SOURCE_MS = 15_000;
/** A copy that took longer than this goes in the failure log, so a slow addon shows in `scripts/logs.mjs`. */
const SLOW_LOG_MS = 10_000;

/** What happened to a copy that didn't start, for one copy and for several. */
const WHY: Record<FailKind | "other", [string, string]> = {
  slow: ["was too slow", "were too slow"],
  notCached: ["wasn’t ready on TorBox", "weren’t ready on TorBox"],
  wrongFile: ["didn’t have this video", "didn’t have this video"],
  brokenLink: ["had a broken link", "had broken links"],
  unreachable: ["couldn’t be reached", "couldn’t be reached"],
  torbox: ["was turned down by TorBox", "were turned down by TorBox"],
  other: ["didn’t start", "didn’t start"],
};

/** "Krida tried 4 copies: 3 were too slow and 1 wasn’t ready on TorBox." TorBox's own words when it refused them all. */
export function whyNoneStarted(errors: unknown[]) {
  const kinds = errors.map((e) => (e instanceof SourceError && e.kind) || "other");
  if (kinds.every((k) => k === "torbox")) return (errors.at(-1) as SourceError).message;
  if (kinds.length === 1) return `That copy ${WHY[kinds[0]][0]}.`;
  const counts = new Map<keyof typeof WHY, number>();
  for (const k of kinds) counts.set(k, (counts.get(k) ?? 0) + 1);
  if (counts.size === 1) return `Krida tried ${kinds.length} copies and all of them ${WHY[kinds[0]][1]}.`;
  const parts = [...counts].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${WHY[k][n === 1 ? 0 : 1]}`);
  return `Krida tried ${kinds.length} copies: ${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}.`;
}

/** Reports a step, with a note on why it's taking a while; throws Superseded if nobody wants this anymore. */
type Step = (text: string, note?: string) => Promise<void>;
/** One copy tried while building a stream, for PostHog's `play_build`: how long it took, and why it failed. */
type Attempt = { source: number; ms: number; resolveMs?: number; slowestHost?: string; failed?: string };

/** Try other providers for the same file first, then matching quality. A downgrade needs a person's choice.
 * Files that look like another episode are only tried when nothing else is listed. Without a choice, a cached file
 * from the `binge` group someone picked on an earlier episode comes before Krida's pick, as in Stremio and Nuvio. */
function chosenCandidates(items: RawSource[], ctx: RankContext, choice: Choice, binge?: string) {
  const { options, best, pick } = rankSources(items, ctx);
  const at = choice.key === undefined ? choice.index : items.findIndex(item => sourceKey(item) === choice.key);
  if (at === -1) throw new SourceError("That source isn’t listed anymore. Pick another one.");
  if (at !== undefined && items[at] && pending(items[at])) throw new NotOnTorbox("That copy isn’t on TorBox yet. Get it to download it first.");
  const inGroup = (o: { indices: number[] }) => !!binge && o.indices.some(i => items[i]?.bingeGroup === binge);
  const kept = at === undefined ? best.find(o => inGroup(o) && !o.mismatch && o.cached) : undefined;
  const selected = at === undefined ? kept ?? pick : options.find(o => o.indices.includes(at));
  const language = languageFor(ctx.audioLang);
  const compatible = best.filter(o => !o.mismatch && !o.uncached && (!language || !selected?.languages.includes(language) || o.languages.includes(language)));
  const sameQuality = compatible
    .filter(o => o !== selected && o.resolution === selected?.resolution)
    .sort((a, b) => Number(inGroup(b)) - Number(inGroup(a)));
  const copies = selected ? [at ?? selected.index, ...selected.indices.filter(i => i !== (at ?? selected.index))] : [];
  const indices = choice.key === undefined && choice.index !== undefined
    ? [choice.index]
    : [...copies, ...sameQuality.flatMap(o => o.indices), ...(selected ? [] : best.flatMap(o => o.indices))];
  const lower = compatible.find(o => o.resolution && Number.parseInt(o.resolution) < Number.parseInt(selected?.resolution ?? ""));
  return {
    // A copy TorBox doesn't have yet would only start a download that Play can't wait for.
    indices: indices.filter(i => items[i] && !items[i].unavailable && !pending(items[i])).slice(0, AUTO_TRIES),
    fallback: lower ? { index: lower.index, key: lower.key, resolution: lower.resolution! } : undefined,
  };
}

class PlaybackUnavailable extends SourceError {
  readonly detail: string;
  readonly fallback: ReturnType<typeof chosenCandidates>["fallback"];
  constructor(message: string, detail: string, fallback: ReturnType<typeof chosenCandidates>["fallback"]) {
    super(message);
    this.detail = detail.replace(/https?:\/\/\S+/g, "<provider link>").slice(0, 500);
    this.fallback = fallback;
  }
}

/** The language settings of whoever asked, the screen it's for, and the room's binge group; they change Krida's pick. */
async function viewerOf(ctx: ActionCtx, profileId?: Id<"profiles">, screen?: Screen, binge?: string): Promise<Viewer> {
  const prefs = profileId ? await ctx.runQuery(internal.profiles.prefsOf, { profileId }) : null;
  return { audioLang: prefs?.audioLang, subLang: prefs?.subLang, screen, binge };
}

/**
 * Streams are only reused for the same languages, screen and binge group: "" (none), "eng|jpn", "eng|#sdr",
 * "eng|#sdr~<group>". Older tabs send no screen and keep the keys they had.
 */
const rankKey = ({ audioLang, subLang, screen, binge }: Viewer) =>
  (audioLang || subLang ? `${audioLang ?? ""}|${subLang ?? ""}` : "") + (screen ? `#${screen}` : "") + (binge ? `~${binge}` : "");

/** Ranking context for a room: the episode, plus the languages and screen of whoever it's for. */
function rankContext(media: Media, { audioLang, subLang, screen }: Viewer): RankContext {
  return {
    ...contextFor(media.type, media.videoId),
    name: media.name,
    ...(media.season !== undefined ? { season: media.season } : {}),
    ...(media.episode !== undefined ? { episode: media.episode } : {}),
    audioLang, subLang, screen,
  };
}

/** Whether the film plays from TorBox's HLS stream, as in browsers. Krida's apps and Samsung TVs play the file itself. */
const playsHls = ({ screen }: Viewer) => screen !== "app" && screen !== "samsung";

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
  step: Step = async () => {},
  attempts: Attempt[] = [],
): Promise<Doc<"streams">> {
  await step("Finding sources…");
  const [{ items, olderFrom }, show] = await Promise.all([
    loadSources(ctx, media.type, media.videoId, { onNote: (note) => step("Finding sources…", note) }),
    showNamesOf(media.type, media.videoId, media.name),
  ]);
  const segmentsLookup = segmentsFor(media);
  if (items.length === 0) throw new SourceError("No sources found for this title yet.");
  const ranking = { ...rankContext(media, viewer), ...show };
  const { indices: candidates, fallback } = chosenCandidates(items, ranking, choice, viewer.binge);
  if (candidates.length === 0 && items.some(pending)) throw new NotOnTorbox("This isn’t on TorBox yet. Get it, and it plays once it’s downloaded.");

  const errors: unknown[] = [];
  let note = olderFrom === undefined ? undefined : "AIOStreams isn’t answering, so Krida is using the sources it found earlier.";
  for (const [n, i] of candidates.entries()) {
    const item = items[i];
    if (!item) continue;
    const t0 = Date.now();
    const slow = (host: string, ms: number) =>
      ctx.runMutation(internal.logs.slowSource, { videoId: media.videoId, host, ms, file: item.filename ?? item.name });
    try {
      await step("Adding to TorBox…", note);
      const last = n === candidates.length - 1;
      let slowest = { host: "", ms: 0 };
      const { torrentId, fileId, hash, added } = await resolveToTorbox(item, ranking, {
        limitMs: last ? undefined : SLOW_SOURCE_MS,
        onTimed: (host, ms) => { if (ms > slowest.ms) slowest = { host, ms }; },
      });
      const resolvedMs = Date.now() - t0;
      if (resolvedMs > SLOW_LOG_MS) await slow(slowest.host, slowest.ms);
      await step("Starting stream…", note);
      const start = () => createStream(torrentId, fileId);
      const { chapterIntro, ...stream } = await (added ? onceListed(start) : start());
      const segments = await segmentsLookup;
      const intro = segments.intro ?? chapterIntro;
      console.log(`prepared ${media.videoId} source ${i}: resolve ${resolvedMs}ms, total ${Date.now() - t0}ms`);
      attempts.push({ source: i, ms: Date.now() - t0, resolveMs: resolvedMs, slowestHost: slowest.host || undefined });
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
          bingeGroup: item.bingeGroup,
        },
      });
    } catch (error) {
      if (error instanceof Superseded) throw error;
      errors.push(error);
      if (error instanceof UnavailableSource)
        await ctx.runMutation(internal.sources.markUnavailable, { key: listKey(media.type, media.videoId), linkHash: await sha256(item.url) });
      if (error instanceof SlowSource) await slow(error.host, error.ms);
      note =
        error instanceof SlowSource ? "That copy was slow. Trying another."
        : error instanceof UnavailableSource ? "This source is unavailable. Trying another copy…"
        : "That copy didn’t work. Trying another.";
      console.warn(`source ${i} failed after ${Date.now() - t0}ms`, error instanceof Error ? error.message : error);
      attempts.push({ source: i, ms: Date.now() - t0, failed: error instanceof SlowSource ? `slow: ${error.host}` : error instanceof Error ? error.message : String(error) });
    }
  }
  const last = errors.at(-1);
  throw new PlaybackUnavailable(
    errors.length ? whyNoneStarted(errors) : "No source worked.",
    last instanceof Error ? last.message : "No available source links remain in this list.",
    fallback,
  );
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A new TorBox session for a file prepared before, or null if the stream was swept meanwhile. */
async function restartStream(ctx: ActionCtx, stream: Doc<"streams">, step: Step) {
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
  step?: Step,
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
  const report: Step = async (text, note) => {
    await step?.(text, note);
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
    screen: v.optional(playbackScreenValidator),
  },
  handler: async (ctx, { roomId, jobId, index, key, startAt, screen }) => {
    const room = await ctx.runQuery(internal.rooms.getInternal, { roomId });
    if (!room || room.jobId !== jobId || !room.media) return;
    const media = room.media;
    const started = Date.now();
    const picked = index !== undefined || key !== undefined;
    // When each step began and every copy tried, for PostHog's `play_build` (lib/telemetry.ts).
    const steps: Record<string, number> = {};
    const attempts: Attempt[] = [];
    const facts = () => ({ videoId: media.videoId, type: media.type, ms: Date.now() - started, steps, attempts, picked });
    const step: Step = async (text, note) => {
      steps[text.replace("…", "")] ??= Date.now() - started;
      const current = await ctx.runMutation(internal.rooms.setStep, { roomId, jobId, step: text, note });
      if (!current) throw new Superseded();
    };

    try {
      const viewer = await viewerOf(ctx, room.requestedBy, screen, picked ? undefined : bingeFor(room, media));
      // Something already prepared ahead of time (queued, or the next episode) starts at once.
      const { stream, warm } =
        !picked
          ? (await sharedStream(ctx, media, viewer, step))!
          : { stream: await buildStream(ctx, media, { index, key }, viewer, step, attempts), warm: false };
      const streamId = stream._id;
      await ctx.runMutation(internal.rooms.setReady, {
        roomId,
        jobId,
        streamId,
        sourceIndex: stream.sourceIndex ?? 0,
        source: stream.source ?? { addon: "Source" },
        picked,
      });
      // While the page opens its player.
      const primed = playsHls(viewer) ? primeStream(ctx, stream, viewer.audioLang, startAt) : undefined;
      if (warm) {
        console.log(`prepared ${media.videoId} from a warm stream`);
        // Skip times may have been added to IntroDB since this was prepared. Asked once the room is ready: the picture
        // takes longer to come than they do, and the player takes them as they arrive.
        const segments = await segmentsFor(media);
        await ctx.runMutation(internal.engine.patchSegments, {
          streamId,
          intro: segments.intro ?? stream.intro,
          recap: segments.recap,
          outro: segments.outro,
        }).catch(() => {}); // The film is already playing: skip times that couldn't be kept don't stop it.
      }
      await primed;
      const { addon, resolution, size } = stream.source ?? {};
      await track("play_build", { ...facts(), outcome: warm ? "warm" : "built", addon, resolution, size }, room.requestedBy);
    } catch (error) {
      if (error instanceof Superseded) return;
      console.error("prepare failed", error);
      const message =
        error instanceof SourceError
          ? error.message
          : "Something went wrong starting this stream. Try another source.";
      await ctx.runMutation(internal.rooms.setError, {
        roomId, jobId, error: message,
        detail: error instanceof PlaybackUnavailable ? error.detail : undefined,
        fallback: error instanceof PlaybackUnavailable ? error.fallback : undefined,
        fetchable: error instanceof NotOnTorbox || undefined,
      });
      await ctx.runMutation(internal.logs.playFailed, { videoId: media.videoId, message });
      // After the room has its message, so reporting never holds the error screen.
      await track("play_build", { ...facts(), outcome: "failed", error: error instanceof Error ? error.message : String(error) }, room.requestedBy);
      if (!(error instanceof SourceError)) await trackError(error, { action: "engine.prepare", ...facts() }, room.requestedBy);
    }
  },
});

/** Prepare a stream before anyone asks for it, so switching to it is instant. */
export const warm = internalAction({
  // Ranked for this profile's languages and screen, and the room's binge group; without them (older callers), for none.
  args: { media: mediaValidator, profileId: v.optional(v.id("profiles")), screen: v.optional(playbackScreenValidator), binge: v.optional(v.string()) },
  handler: async (ctx, { media, profileId, screen, binge }) => {
    try {
      const viewer = await viewerOf(ctx, profileId, screen, binge);
      const ready = await sharedStream(ctx, media, viewer);
      if (!ready || !playsHls(viewer)) return;
      const startAt = profileId ? await ctx.runQuery(internal.engine.resumeAt, { profileId, videoId: media.videoId }) : 0;
      await primeStream(ctx, ready.stream, viewer.audioLang, startAt);
    } catch (error) {
      // Nothing waits on a warm-up; the real request will try again and report any problem.
      console.warn(`warm ${media.videoId} failed`, error instanceof Error ? error.message : error);
    }
  },
});

/** Where Play starts this for a profile: where they left it, or the beginning once finished. */
export const resumeAt = internalQuery({
  args: { profileId: v.id("profiles"), videoId: v.string() },
  handler: async (ctx, { profileId, videoId }): Promise<number> => {
    const row = await ctx.db
      .query("progress")
      .withIndex("by_profile_video", (q) => q.eq("profileId", profileId).eq("media.videoId", videoId))
      .first();
    return row && !row.finished && row.position > 5 ? row.position : 0;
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
