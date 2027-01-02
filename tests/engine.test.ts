/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import schema from "../convex/schema";
import { sourceKey } from "../convex/lib/rank";
import { sha256 } from "../convex/lib/auth";
import { SlowSource, SourceError } from "../convex/lib/providers";
import { whyNoneStarted } from "../convex/engine";

const modules = import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]);
const videoId = "tt123:1:2";
const media = { type: "series" as const, imdbId: "tt123", videoId, season: 1, episode: 2, name: "Example" };
const item = (n: number) => ({
  url: `https://addon.invalid/play/${n}`,
  name: "⚡Addon 1080p",
  description: "",
  filename: `Example.S01E02.Copy${n}.1080p.mkv`,
  size: (n + 1) * 1e9,
});
const fetched: string[] = [];

beforeEach(() => {
  fetched.length = 0;
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  // Every source fails, so a test sees which ones were tried and in what order.
  vi.stubGlobal("fetch", async (url: string | URL) => {
    fetched.push(String(url));
    return new Response("{}", { status: 500 });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function fixture(audioLang = "eng", items = [item(0), item(1)]) {
  const t = convexTest(schema, modules);
  const roomId = await t.run(async (ctx) => {
    const profileId = await ctx.db.insert("profiles", {
      name: "Engine test", hue: 145, passwordHash: "unused", salt: "unused", order: 0,
      failedAttempts: 0, prefs: { audioLang, sounds: false },
    });
    const now = Date.now();
    return await ctx.db.insert("rooms", {
      hostId: profileId, kind: "solo", media, status: "preparing", requestedBy: profileId, jobId: 1,
      playback: { playing: false, position: 0, anchorAt: now, seq: 0 }, createdAt: now, lastActiveAt: now,
    });
  });
  const file = await t.run(async (ctx) => await ctx.storage.store(new Blob([JSON.stringify(items)])));
  await t.mutation(internal.sources.putList, { key: `series:${videoId}`, file });
  return { t, roomId };
}

const room = (t: ReturnType<typeof convexTest>, roomId: Id<"rooms">) => t.run(async (ctx) => await ctx.db.get(roomId));
const tried = () => fetched.filter((u) => u.startsWith("https://addon.invalid/")).map((u) => Number(u.split("/").pop()));
const streamFor = (rankedFor?: string) => ({
  torrentId: 1, fileId: 1, presignedToken: "unused", domain: "https://unused.invalid", audios: [],
  videoId, sourceIndex: 0, rankedFor, createdAt: Date.now(),
});

describe("a picked source", () => {
  test("a failed 4K copy offers 1080p without silently downgrading", async () => {
    const fourK = { ...item(0), name: "⚡Addon 2160p", filename: "Example.S01E02.2160p.mkv" };
    const hd = item(1);
    const { t, roomId } = await fixture("eng", [fourK, hd]);
    vi.stubGlobal("fetch", async (input: string | URL) => {
      fetched.push(String(input));
      return new Response(null, { status: 404 });
    });
    await t.action(internal.engine.prepare, { roomId, jobId: 1, index: 0, key: sourceKey(fourK), startAt: 0 });
    expect(tried()).toEqual([0]);
    expect(await room(t, roomId)).toMatchObject({
      status: "error",
      error: "That copy had a broken link.",
      errorDetail: "addon.invalid answered 404",
      sourceFallback: { index: 1, key: sourceKey(hd), resolution: "1080p" },
    });
  });

  test("a 404 retries the same file through another provider and keeps the position", async () => {
    const first = { ...item(0), filename: "Example S01E02 1080p WEB DL", size: 2e9 };
    const second = { ...item(1), filename: "Example.S01E02.1080p.WEB-DL.mkv", size: 2e9 };
    const { t, roomId } = await fixture("eng", [first, second]);
    await t.run(async ctx => { await ctx.db.patch(roomId, { playback: { playing: false, position: 72, anchorAt: Date.now(), seq: 1 } }); });
    vi.stubEnv("TORBOX_API_KEY", "fake-key");
    vi.stubGlobal("fetch", async (input: string | URL) => {
      const url = String(input);
      fetched.push(url);
      if (url === first.url) return new Response(null, { status: 404 });
      if (url === second.url) return new Response(null, { status: 302, headers: { location: "https://api.torbox.app/v1/api/torrents/requestdl?torrent_id=9&file_id=3" } });
      if (url.includes("/stream/createstream")) return Response.json({ success: true, data: { presigned_token: "fresh", domain: "https://cdn.invalid", metadata: {} } });
      return new Response(null, { status: 404 });
    });
    await t.action(internal.engine.prepare, { roomId, jobId: 1, index: 0, key: sourceKey(first), startAt: 72 });
    const after = await room(t, roomId);
    expect(after?.status).toBe("ready");
    expect(after?.playback.position).toBe(72);
    const stream = await t.run(async ctx => await ctx.db.query("streams").unique());
    expect([stream?.torrentId, stream?.fileId, stream?.sourceIndex]).toEqual([9, 3, 1]);
    // The next request skips only the broken provider.
    await t.run(async ctx => { await ctx.db.patch(roomId, { jobId: 2, status: "preparing" }); });
    fetched.length = 0;
    await t.action(internal.engine.prepare, { roomId, jobId: 2, index: 0, key: sourceKey(first), startAt: 72 });
    expect(tried()).toEqual([1]);
    expect((await room(t, roomId))?.status).toBe("ready");
  });

  test("is found by its key after the list comes back in another order", async () => {
    const { t, roomId } = await fixture("eng", [item(1), item(0)]);
    await t.action(internal.engine.prepare, { roomId, jobId: 1, index: 0, key: sourceKey(item(0)), startAt: 0 });
    expect(tried()[0]).toBe(0);
    expect((await room(t, roomId))?.status).toBe("error");
  });

  test("that is no longer listed fails instead of playing whatever took its place", async () => {
    const { t, roomId } = await fixture();
    await t.action(internal.engine.prepare, { roomId, jobId: 1, index: 0, key: sourceKey(item(7)), startAt: 0 });
    expect(tried()).toEqual([]);
    expect((await room(t, roomId))?.error).toMatch(/isn’t listed anymore/);
  });

  test("from an older tab, by position only, still plays that position", async () => {
    const { t, roomId } = await fixture();
    await t.action(internal.engine.prepare, { roomId, jobId: 1, index: 1, startAt: 0 });
    expect(tried()).toEqual([1]);
  });
});

describe("prepared streams", () => {
  test("start at once for the same languages", async () => {
    const { t, roomId } = await fixture("eng");
    const streamId = await t.run(async (ctx) => await ctx.db.insert("streams", streamFor("eng|")));
    await t.action(internal.engine.prepare, { roomId, jobId: 1, startAt: 0 });
    expect(tried()).toEqual([]);
    expect((await room(t, roomId))?.streamId).toBe(streamId);
  });

  test("are ready before IntroDB answers, and keep the skip times it sends", async () => {
    const { t, roomId } = await fixture("eng");
    const streamId = await t.run(async (ctx) => await ctx.db.insert("streams", streamFor("eng|")));
    let statusWhenAsked: string | undefined;
    vi.stubGlobal("fetch", async (input: string | URL) => {
      if (!String(input).includes("/segments?")) return new Response("{}", { status: 500 });
      statusWhenAsked = (await room(t, roomId))?.status;
      return Response.json({ intro: { start_sec: 2, end_sec: 12 } });
    });
    await t.action(internal.engine.prepare, { roomId, jobId: 1, startAt: 0 });
    expect(statusWhenAsked).toBe("ready");
    expect((await t.run(async (ctx) => await ctx.db.get(streamId)))?.intro).toEqual({ start: 2, end: 12, source: "introdb" });
  });

  test("ranked for other languages, or none, are not reused", async () => {
    const { t, roomId } = await fixture("jpn");
    await t.run(async (ctx) => {
      await ctx.db.insert("streams", streamFor("eng|"));
      await ctx.db.insert("streams", streamFor(undefined));
    });
    await t.action(internal.engine.prepare, { roomId, jobId: 1, startAt: 0 });
    expect(tried()).toEqual([0, 1]);
    expect((await room(t, roomId))?.status).toBe("error");
  });

  test("files that look like another episode are still tried when nothing else is listed", async () => {
    const other = (n: number) => ({ ...item(n), filename: `Example.S01E05.Copy${n}.1080p.mkv` });
    const { t, roomId } = await fixture("eng", [other(0), other(1)]);
    await t.action(internal.engine.prepare, { roomId, jobId: 1, startAt: 0 });
    expect(tried()).toEqual([0, 1]);
  });
});

describe("the screen", () => {
  const sdrFile = { ...item(0), filename: "Example.S01E02.1080p.WEB-DL.x264.mkv" };
  const hdrFile = { ...item(1), name: "⚡Addon 2160p", filename: "Example.S01E02.2160p.WEB-DL.HDR.x265.mkv" };

  test("an SDR screen tries the SDR copy first, an HDR one the HDR file", async () => {
    const sdr = await fixture("eng", [hdrFile, sdrFile]);
    await sdr.t.action(internal.engine.prepare, { roomId: sdr.roomId, jobId: 1, startAt: 0, screen: "sdr" });
    // `tried` reports each file's URL number: the SDR file is /0, the HDR one /1.
    expect(tried()[0]).toBe(0);
    fetched.length = 0;
    const hdr = await fixture("eng", [hdrFile, sdrFile]);
    await hdr.t.action(internal.engine.prepare, { roomId: hdr.roomId, jobId: 1, startAt: 0, screen: "hdr" });
    expect(tried()[0]).toBe(1);
  });

  test("a stream prepared for one kind of screen isn't handed to the other", async () => {
    const { t, roomId } = await fixture("eng");
    const forHdr = await t.run(async (ctx) => await ctx.db.insert("streams", streamFor("eng|#hdr")));
    await t.action(internal.engine.prepare, { roomId, jobId: 1, startAt: 0, screen: "sdr" });
    expect(tried()).toEqual([0, 1]);
    expect((await room(t, roomId))?.streamId).toBeUndefined();
    const forSdr = await t.run(async (ctx) => await ctx.db.insert("streams", streamFor("eng|#sdr")));
    await t.run(async (ctx) => { await ctx.db.patch(roomId, { jobId: 2, status: "preparing" }); });
    fetched.length = 0;
    await t.action(internal.engine.prepare, { roomId, jobId: 2, startAt: 0, screen: "sdr" });
    expect(tried()).toEqual([]);
    expect((await room(t, roomId))?.streamId).toBe(forSdr);
    expect(forHdr).not.toBe(forSdr);
  });
});

describe("streams from earlier", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const torbox = (ok: boolean) => {
    vi.stubEnv("TORBOX_API_KEY", "fake-key");
    vi.stubGlobal("fetch", async (url: string | URL) => {
      fetched.push(String(url));
      if (ok && String(url).includes("/stream/createstream"))
        return Response.json({ success: true, data: {
          presigned_token: "fresh", domain: "https://cdn.invalid",
          metadata: { subtitles: [{ index: 2, codec: "ass", language: "eng", title: "Full" }, { index: 3, codec: "ass", language: "eng", title: "Signs" }] },
        } });
      return new Response("{}", { status: 500 });
    });
  };
  const earlier = (t: ReturnType<typeof convexTest>, age: number) =>
    t.run(async (ctx) => await ctx.db.insert("streams", { ...streamFor("eng|"), torrentId: 5, fileId: 6, createdAt: Date.now() - age }));

  test("restart the same file with one TorBox call instead of searching again", async () => {
    torbox(true);
    const { t, roomId } = await fixture("eng");
    const streamId = await earlier(t, 2 * DAY);
    await t.action(internal.engine.prepare, { roomId, jobId: 1, startAt: 0 });
    expect(tried()).toEqual([]);
    expect(fetched.filter((u) => u.includes("/stream/createstream"))).toEqual([
      expect.stringContaining("id=5&file_id=6"),
    ]);
    expect((await room(t, roomId))?.streamId).toBe(streamId);
    const stream = await t.run(async (ctx) => await ctx.db.get(streamId));
    expect(stream?.presignedToken).toBe("fresh");
    expect(Date.now() - stream!.createdAt).toBeLessThan(DAY);
    // Streams prepared before the file's subtitles were kept get them now.
    expect(stream?.subtitles).toEqual([
      { language: "eng", title: "Full", codec: "ass" },
      { language: "eng", title: "Signs", codec: "ass" },
    ]);
  });

  test("whose file TorBox no longer has are found again", async () => {
    torbox(false);
    const { t, roomId } = await fixture("eng");
    await earlier(t, 2 * DAY);
    await t.action(internal.engine.prepare, { roomId, jobId: 1, startAt: 0 });
    expect(tried()).toEqual([0, 1]);
  });

  test("not started in a month are swept and not restarted", async () => {
    const t = convexTest(schema, modules);
    const old = await earlier(t, 31 * DAY);
    const recent = await earlier(t, 2 * DAY);
    const claim = await t.mutation(internal.engine.claimBuild, { videoId, rankedFor: "eng|" });
    expect(claim.earlier?._id).toBe(recent);
    await t.mutation(internal.engine.sweep, {});
    const left = await t.run(async (ctx) => (await ctx.db.query("streams").collect()).map((s) => s._id));
    expect(left).toEqual([recent]);
    expect(left).not.toContain(old);
  });
});

describe("the next episode", () => {
  // AIOStreams tags each stream "addon|resolution|quality|release group"; the tag is the same on every episode.
  const tagged = (n: number, episode: number, group: string) => ({
    url: `https://addon.invalid/play/${n}`,
    name: "⚡Addon 1080p",
    description: "",
    behaviorHints: { filename: `Example.S01E0${episode}.Copy${n}.1080p-${group}.mkv`, videoSize: (n + 1) * 1e9, bingeGroup: `aio|1080p|WEB-DL|${group}` },
  });
  const episode3 = { ...media, videoId: "tt123:1:3", episode: 3 };
  // Every copy plays: AIOStreams lists episode 3, and each addon link leads to a TorBox file.
  const playable = () => {
    vi.stubEnv("TORBOX_API_KEY", "fake-key");
    vi.stubEnv("AIOSTREAMS_URL", "https://aio.invalid");
    vi.stubEnv("AIOSTREAMS_UUID", "uuid");
    vi.stubEnv("AIOSTREAMS_PASSWORD", "password");
    vi.stubGlobal("fetch", async (url: string | URL) => {
      const u = String(url);
      fetched.push(u);
      if (u.endsWith("/api/v1/user")) return Response.json({ data: { encryptedPassword: "enc" } });
      if (u.includes("/stream/series/tt123%3A1%3A3.json"))
        return Response.json({ streams: [tagged(0, 3, "XEBEC"), tagged(1, 3, "NTb")] });
      if (u.startsWith("https://addon.invalid/play/"))
        return new Response(null, { status: 302, headers: { location: `https://api.torbox.app/v1/api/dl?torrent_id=9&file_id=${u.split("/").pop()}` } });
      if (u.includes("/stream/createstream"))
        return Response.json({ success: true, data: { presigned_token: "fresh", domain: "https://cdn.invalid", metadata: {} } });
      return new Response("{}", { status: 500 });
    });
  };
  const next = async (t: ReturnType<typeof convexTest>, roomId: Id<"rooms">, jobId: number) => {
    await t.run(async (ctx) => { await ctx.db.patch(roomId, { media: episode3, jobId, status: "preparing" }); });
    fetched.length = 0;
    await t.action(internal.engine.prepare, { roomId, jobId, startAt: 0 });
  };

  test("plays a copy from the release group someone picked on the episode before", async () => {
    playable();
    const ep2 = [tagged(0, 2, "XEBEC"), tagged(1, 2, "NTb")].map(({ behaviorHints: { filename, videoSize, bingeGroup }, ...rest }) =>
      ({ ...rest, filename, size: videoSize, bingeGroup }));
    const { t, roomId } = await fixture("eng", ep2);
    // Krida's pick is the XEBEC copy (/0); the person picks NTb (/1) instead.
    await t.action(internal.engine.prepare, { roomId, jobId: 1, index: 1, key: sourceKey(ep2[1]), startAt: 0 });
    expect(await room(t, roomId)).toMatchObject({ status: "ready", binge: { show: "tt123", group: "aio|1080p|WEB-DL|NTb" } });
    await next(t, roomId, 2);
    expect(tried()).toEqual([1]);
    expect(await room(t, roomId)).toMatchObject({
      status: "ready",
      source: { bingeGroup: "aio|1080p|WEB-DL|NTb", filename: "Example.S01E03.Copy1.1080p-NTb.mkv" },
      // Krida's own pick for episode 3 leaves the choice in place for episode 4.
      binge: { show: "tt123", group: "aio|1080p|WEB-DL|NTb" },
    });
  });

  test("without a pick, or with a group this list lacks, Krida's own pick plays", async () => {
    playable();
    const { t, roomId } = await fixture("eng");
    await next(t, roomId, 2);
    expect(tried()).toEqual([0]);
    await t.run(async (ctx) => { await ctx.db.patch(roomId, { binge: { show: "tt123", group: "aio|1080p|WEB-DL|FLUX" } }); });
    await next(t, roomId, 3);
    expect(tried()).toEqual([0]);
  });

  test("a group picked on another show isn't used", async () => {
    playable();
    const { t, roomId } = await fixture("eng");
    await t.run(async (ctx) => { await ctx.db.patch(roomId, { binge: { show: "tt999", group: "aio|1080p|WEB-DL|NTb" } }); });
    await next(t, roomId, 2);
    expect(tried()).toEqual([0]);
  });

  test("picking a copy with no group lets Krida pick again", async () => {
    playable();
    const { t, roomId } = await fixture("eng");
    await t.run(async (ctx) => { await ctx.db.patch(roomId, { binge: { show: "tt123", group: "aio|1080p|WEB-DL|NTb" } }); });
    await t.action(internal.engine.prepare, { roomId, jobId: 1, index: 1, key: sourceKey(item(1)), startAt: 0 });
    const after = await room(t, roomId);
    expect(after?.status).toBe("ready");
    expect(after?.binge).toBeUndefined();
  });
});

describe("builds in flight", () => {
  test("one claim at a time per episode and languages; a dead one expires", async () => {
    const t = convexTest(schema, modules);
    const key = { videoId, rankedFor: "eng|" };
    const first = await t.mutation(internal.engine.claimBuild, key);
    expect(first).toMatchObject({ claimed: true });
    expect(await t.mutation(internal.engine.claimBuild, key)).toMatchObject({ claimed: false, stream: null });
    expect(await t.mutation(internal.engine.claimBuild, { videoId, rankedFor: "" })).toMatchObject({ claimed: true });
    await t.mutation(internal.engine.releaseBuild, { ...key, claimId: first.claimId! });
    expect(await t.mutation(internal.engine.claimBuild, key)).toMatchObject({ claimed: true });
    await t.run(async (ctx) => {
      for (const b of await ctx.db.query("streamBuilds").collect()) await ctx.db.patch(b._id, { startedAt: 0 });
    });
    expect(await t.mutation(internal.engine.claimBuild, key)).toMatchObject({ claimed: true });
  });

  test("an expired build cannot release its replacement's claim", async () => {
    const t = convexTest(schema, modules);
    const key = { videoId, rankedFor: "eng|" };
    const first = await t.mutation(internal.engine.claimBuild, key);
    await t.run(async (ctx) => { await ctx.db.patch(first.claimId!, { startedAt: 0 }); });
    const replacement = await t.mutation(internal.engine.claimBuild, key);
    await t.mutation(internal.engine.releaseBuild, { ...key, claimId: first.claimId! });
    expect(await t.mutation(internal.engine.claimBuild, key)).toMatchObject({ claimed: false });
    expect(await t.run(async (ctx) => await ctx.db.get(replacement.claimId!))).not.toBeNull();
  });

  test("a warm-up leaves a build already under way alone", async () => {
    const { t } = await fixture();
    const claim = await t.mutation(internal.engine.claimBuild, { videoId, rankedFor: "" });
    await t.action(internal.engine.warm, { media });
    expect(fetched).toEqual([]);
    // With nothing under way it builds, and lets go of its claim when done.
    await t.mutation(internal.engine.releaseBuild, { videoId, rankedFor: "", claimId: claim.claimId! });
    await t.action(internal.engine.warm, { media });
    expect(tried()).toEqual([0, 1]);
    expect(await t.run(async (ctx) => await ctx.db.query("streamBuilds").collect())).toEqual([]);
  });
});

describe("a build under way", () => {
  test("a Play waiting on it shows the step it has reached", async () => {
    const { t, roomId } = await fixture("");
    const claim = await t.mutation(internal.engine.claimBuild, { videoId, rankedFor: "" });
    await t.mutation(internal.engine.buildStep, { claimId: claim.claimId!, step: "Adding to TorBox…" });
    const prepare = t.action(internal.engine.prepare, { roomId, jobId: 1, startAt: 0 });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect((await room(t, roomId))?.step).toBe("Adding to TorBox…");
    // When the warm-up lets go without a stream, the Play builds for itself.
    await t.mutation(internal.engine.releaseBuild, { videoId, rankedFor: "", claimId: claim.claimId! });
    await prepare;
    expect(tried()).toEqual([0, 1]);
  });
});

describe("a slow copy", () => {
  // The first copy's service holds its redirect, as StremThru did for a minute while adding a file to TorBox; the
  // second answers at once.
  const stub = (secondHangs = false) => {
    vi.stubEnv("TORBOX_API_KEY", "fake-key");
    vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
      fetched.push(String(url));
      if (String(url) === "https://addon.invalid/play/0" || (secondHangs && String(url) === "https://addon.invalid/play/1"))
        return await new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
      if (String(url) === "https://addon.invalid/play/1")
        return new Response(null, { status: 302, headers: { location: "https://api.torbox.app/v1/api/dl?torrent_id=9&file_id=3" } });
      if (String(url).includes("/stream/createstream"))
        return Response.json({ success: true, data: { presigned_token: "fresh", domain: "https://cdn.invalid", metadata: {} } });
      return new Response("{}", { status: 500 });
    });
  };
  const logs = (t: ReturnType<typeof convexTest>) =>
    t.run(async (ctx) => (await ctx.db.query("clientLogs").collect()).map(({ kind, message, page, platform }) => ({ kind, message, page, platform })));

  test("is given up on after 15 s, the next copy plays, and the slow service is logged", async () => {
    stub();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
    const { t, roomId } = await fixture();
    const prepare = t.action(internal.engine.prepare, { roomId, jobId: 1, startAt: 0 });
    await vi.advanceTimersByTimeAsync(14_000);
    expect(tried()).toEqual([0]);
    expect((await room(t, roomId))?.stepNote).toBeUndefined();
    await vi.advanceTimersByTimeAsync(2_000);
    await prepare;
    vi.useRealTimers();
    expect(tried()).toEqual([0, 1]);
    const after = await room(t, roomId);
    expect(after?.status).toBe("ready");
    const stream = await t.run(async (ctx) => await ctx.db.query("streams").unique());
    expect(stream?._id).toBe(after?.streamId);
    expect([stream?.torrentId, stream?.fileId, stream?.sourceIndex]).toEqual([9, 3, 1]);
    expect(await logs(t)).toEqual([
      { kind: "source", message: "addon.invalid took 15 s to reach TorBox", page: videoId, platform: "server" },
    ]);
  });

  test("while it's trying the next copy, the loading screen says why", async () => {
    stub(true);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
    const { t, roomId } = await fixture();
    const prepare = t.action(internal.engine.prepare, { roomId, jobId: 1, startAt: 0 });
    await vi.advanceTimersByTimeAsync(16_000);
    const during = await room(t, roomId);
    expect([during?.step, during?.stepNote]).toEqual(["Adding to TorBox…", "That copy was slow. Trying another."]);
    // The last copy has no one to hand over to, so it waits as long as its service takes.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(tried()).toEqual([0, 1]);
    expect((await room(t, roomId))?.status).toBe("preparing");
    vi.useRealTimers();
    // Its fetch never answers; the test leaves it waiting.
    void prepare.catch(() => {});
  });
});

describe("source lists", () => {
  const listKey = `movie:tt999`;
  const aio = () => fetched.filter((u) => u.includes("/stream/movie/")).length;
  const stubAio = (status = 200) => {
    vi.stubEnv("AIOSTREAMS_URL", "https://aio.invalid");
    vi.stubEnv("AIOSTREAMS_UUID", "uuid");
    vi.stubEnv("AIOSTREAMS_PASSWORD", "password");
    vi.stubGlobal("fetch", async (url: string | URL) => {
      fetched.push(String(url));
      if (String(url).endsWith("/api/v1/user")) return Response.json({ data: { encryptedPassword: "enc" } });
      await new Promise((resolve) => setTimeout(resolve, 300));
      return status === 200 ? Response.json({ streams: [item(0)] }) : new Response("{}", { status });
    });
  };
  const signedIn = async (t: ReturnType<typeof convexTest>) => {
    const token = "warm-token";
    await t.run(async (ctx) => {
      const profileId = await ctx.db.insert("profiles", {
        name: "Warm test", hue: 145, passwordHash: "unused", salt: "unused", order: 0, failedAttempts: 0, prefs: { audioLang: "eng", sounds: false },
      });
      await ctx.db.insert("sessions", { profileId, tokenHash: await sha256(token), createdAt: Date.now() });
    });
    return token;
  };

  test("a 404 is unavailable in the picker until its list is refreshed", async () => {
    const { t, roomId } = await fixture();
    const token = await signedIn(t);
    vi.stubGlobal("fetch", async (input: string | URL) => {
      fetched.push(String(input));
      return new Response(null, { status: 404 });
    });
    await t.action(internal.engine.prepare, { roomId, jobId: 1, index: 0, startAt: 0 });
    const request = { token, type: "series" as const, videoId };
    const failed = await t.action(api.sources.listRanked, request);
    expect(failed.pick).toBe(1);
    expect(failed.options.map(o => [o.index, o.unavailable === true])).toEqual([[0, true], [1, false]]);
    stubAio();
    const refreshed = await t.action(api.sources.listRanked, { ...request, refresh: true });
    expect(refreshed.pick).toBe(0);
    expect(refreshed.options.map(o => [o.index, o.unavailable === true])).toEqual([[0, false]]);
    expect(JSON.stringify(refreshed)).not.toContain("https://addon.invalid");
  });

  test("are fetched once when a prefetch and a Play ask at the same time", async () => {
    stubAio();
    const t = convexTest(schema, modules);
    await Promise.all([
      t.action(internal.sources.prefetch, { type: "movie", videoId: "tt999" }),
      t.action(internal.sources.prefetch, { type: "movie", videoId: "tt999" }),
    ]);
    expect(aio()).toBe(1);
    const [items, status] = await t.run(async (ctx) => {
      const list = await ctx.db.query("sourceLists").withIndex("by_key", (q) => q.eq("key", listKey)).unique();
      // The list is a file, so checking it reads a few bytes of the database.
      expect(list?.items).toBeUndefined();
      const blob = list?.file ? await ctx.storage.get(list.file) : null;
      return [blob ? JSON.parse(await blob.text()) : null, await ctx.db.query("sourceFetches").withIndex("by_key", (q) => q.eq("key", listKey)).unique()] as const;
    });
    expect(items).toHaveLength(1);
    expect(status?.fetchingSince).toBeUndefined();
  });

  test("a failed fetch lets go, so the next request tries again at once", async () => {
    stubAio(503);
    const t = convexTest(schema, modules);
    await t.action(internal.sources.prefetch, { type: "movie", videoId: "tt999" });
    expect(await t.mutation(internal.sources.claimList, { key: listKey })).toHaveProperty("claimedAt");
  });

  test("opening a title fetches only what isn't fresh or already on its way", async () => {
    stubAio();
    const t = convexTest(schema, modules);
    const token = await signedIn(t);
    const scheduled = () => t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).length);
    await t.mutation(api.sources.warm, { token, type: "movie", videoId: "tt999" });
    expect(await scheduled()).toBe(1);
    // On its way: a second page open doesn't ask again.
    const claim = await t.mutation(internal.sources.claimList, { key: listKey });
    await t.mutation(api.sources.warm, { token, type: "movie", videoId: "tt999" });
    expect(await scheduled()).toBe(1);
    // Fresh: nor does one after it arrived.
    await t.mutation(internal.sources.releaseList, { key: listKey, ...(claim as { claimedAt: number }) });
    await t.action(internal.sources.prefetch, { type: "movie", videoId: "tt999" });
    await t.mutation(api.sources.warm, { token, type: "movie", videoId: "tt999" });
    expect(await scheduled()).toBe(1);
  });
});

describe("old source lists", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const put = (t: ReturnType<typeof convexTest>, key: string, age: number) =>
    t.run(async (ctx) => {
      const fetchedAt = Date.now() - age;
      const file = await ctx.storage.store(new Blob([JSON.stringify([item(0)])]));
      await ctx.db.insert("sourceLists", { key, file, fetchedAt });
      await ctx.db.insert("sourceFetches", { key, fetchedAt });
    });
  const keys = (t: ReturnType<typeof convexTest>) =>
    t.run(async (ctx) => [
      (await ctx.db.query("sourceLists").collect()).map((l) => l.key).sort(),
      (await ctx.db.query("sourceFetches").collect()).map((l) => l.key).sort(),
    ]);

  test("are dropped after two days with their status and their file", async () => {
    const t = convexTest(schema, modules);
    await put(t, "movie:old", 3 * DAY);
    await put(t, "movie:new", DAY);
    const files = () => t.run(async (ctx) => (await ctx.db.system.query("_storage").collect()).length);
    expect(await files()).toBe(2);
    await t.mutation(internal.sources.sweep, {});
    expect(await keys(t)).toEqual([["movie:new"], ["movie:new"]]);
    expect(await files()).toBe(1);
  });

  test("a full batch books the next one", async () => {
    const t = convexTest(schema, modules);
    for (let i = 0; i < 21; i++) await put(t, `movie:old${i}`, 3 * DAY);
    await t.mutation(internal.sources.sweep, {});
    expect((await keys(t))[0]).toHaveLength(1);
    const scheduled = await t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").collect());
    expect(scheduled.map((f) => f.name)).toEqual(["sources:sweep"]);
  });
});

describe("when Play fails", () => {
  test("it says how many copies were tried and what went wrong with them", async () => {
    const { t, roomId } = await fixture();
    await t.action(internal.engine.prepare, { roomId, jobId: 1, startAt: 0 });
    expect(tried()).toEqual([0, 1]);
    expect((await room(t, roomId))?.error).toBe("Krida tried 2 copies and all of them had broken links.");
  });

  test("one copy picked by hand says what went wrong with it", async () => {
    const { t, roomId } = await fixture();
    await t.action(internal.engine.prepare, { roomId, jobId: 1, index: 1, startAt: 0 });
    expect((await room(t, roomId))?.error).toBe("That copy had a broken link.");
  });

  test("copies that failed for different reasons are counted by reason, most first", () => {
    const slow = new SlowSource("stremthru.elfhosted.com", 15_000);
    const notCached = new SourceError("This source didn't reach TorBox. It may not be cached.", "notCached");
    const broken = new SourceError("The source answered 404", "brokenLink");
    expect(whyNoneStarted([slow, notCached, slow, broken])).toBe(
      "Krida tried 4 copies: 2 were too slow, 1 wasn’t ready on TorBox and 1 had a broken link.",
    );
  });

  test("when TorBox turned every copy down, it gives TorBox's own words", () => {
    const refused = new SourceError("TorBox: Your plan has hit its download limit.", "torbox");
    expect(whyNoneStarted([refused, refused])).toBe("TorBox: Your plan has hit its download limit.");
  });

  test("the failure goes in the failure log", async () => {
    const { t, roomId } = await fixture();
    await t.action(internal.engine.prepare, { roomId, jobId: 1, index: 1, startAt: 0 });
    const logs = await t.run(async (ctx) => (await ctx.db.query("clientLogs").collect()).map(({ kind, message, page, platform }) => ({ kind, message, page, platform })));
    expect(logs).toEqual([{ kind: "play", message: "That copy had a broken link.", page: videoId, platform: "server" }]);
  });
});

describe("when AIOStreams gives no list", () => {
  /** How AIOStreams reports a problem: HTTP 200, with a "stream" that has no link. */
  const problem = (title: string, description: string) => ({
    name: title, description, externalUrl: "https://github.com/Viren070/AIOStreams",
    streamData: { type: "error", error: { title, description } },
  });
  const rateLimited = () => Response.json({ streams: [problem("[❌] AIOStreams", "Rate Limit Exceeded")] });
  const addonsFailed = () => Response.json({ streams: [problem("[❌] Comet", "Timed out"), problem("[❌] MediaFusion", "Timed out")] });
  const down = () => new Response("Bad gateway", { status: 502 });
  const listed = () => Response.json({ streams: [item(0)] });
  const asked = () => fetched.filter((u) => u.includes("/stream/series/")).length;
  /** AIOStreams answers each list request with the next answer; every source's link fails. */
  const stub = (...answers: (() => Response)[]) => {
    vi.stubEnv("AIOSTREAMS_URL", "https://aio.invalid");
    vi.stubEnv("AIOSTREAMS_UUID", "uuid");
    vi.stubEnv("AIOSTREAMS_PASSWORD", "password");
    vi.stubGlobal("fetch", async (url: string | URL) => {
      fetched.push(String(url));
      if (String(url).endsWith("/api/v1/user")) return Response.json({ data: { encryptedPassword: "enc" } });
      if (String(url).includes("/stream/series/")) return answers.shift()!();
      return new Response("{}", { status: 500 });
    });
  };
  const roomWithoutList = async (olderList?: number) => {
    const { t, roomId } = await fixture();
    await t.run(async (ctx) => {
      for (const l of await ctx.db.query("sourceLists").collect()) await ctx.db.delete(l._id);
      for (const s of await ctx.db.query("sourceFetches").collect()) await ctx.db.delete(s._id);
      if (olderList === undefined) return;
      const file = await ctx.storage.store(new Blob([JSON.stringify([item(0)])]));
      const fetchedAt = Date.now() - olderList;
      await ctx.db.insert("sourceLists", { key: `series:${videoId}`, file, fetchedAt });
      await ctx.db.insert("sourceFetches", { key: `series:${videoId}`, fetchedAt });
    });
    return { t, roomId };
  };
  const play = async (t: ReturnType<typeof convexTest>, roomId: Id<"rooms">) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
    const prepare = t.action(internal.engine.prepare, { roomId, jobId: 1, startAt: 0 });
    await vi.advanceTimersByTimeAsync(5_000);
    await prepare;
    vi.useRealTimers();
  };

  test("a rate limit asks once more, then says AIOStreams is busy, and isn't kept as an empty list", async () => {
    stub(rateLimited, rateLimited);
    const { t, roomId } = await roomWithoutList();
    await play(t, roomId);
    expect(asked()).toBe(2);
    expect((await room(t, roomId))?.error).toBe("AIOStreams is busy right now. Try again in a minute.");
    expect(await t.mutation(internal.sources.claimList, { key: `series:${videoId}` })).toHaveProperty("claimedAt");
  });

  test("ElfHosted's rate limit clip is no source: AIOStreams is busy", async () => {
    const clip = () => Response.json({ streams: [{ name: "[🐢] AIOStreams", url: "https://elfhosted.com/assets/public-rate-limit-exceeded.mp4" }] });
    stub(clip, clip);
    const { t, roomId } = await roomWithoutList();
    await play(t, roomId);
    expect(tried()).toEqual([]);
    expect(fetched.filter((u) => u.includes("rate-limit"))).toEqual([]);
    expect((await room(t, roomId))?.error).toBe("AIOStreams is busy right now. Try again in a minute.");
  });

  test("addons that all failed are named", async () => {
    stub(addonsFailed, addonsFailed);
    const { t, roomId } = await roomWithoutList();
    await play(t, roomId);
    expect((await room(t, roomId))?.error).toBe("AIOStreams’ sources didn’t answer (Comet, MediaFusion). Try again in a minute.");
  });

  test("while it asks again, the loading screen says so, and a second answer is used", async () => {
    stub(down, listed);
    const { t, roomId } = await roomWithoutList();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
    const prepare = t.action(internal.engine.prepare, { roomId, jobId: 1, startAt: 0 });
    await vi.advanceTimersByTimeAsync(500);
    const during = await room(t, roomId);
    expect([during?.step, during?.stepNote]).toEqual(["Finding sources…", "AIOStreams didn’t answer. Asking again…"]);
    await vi.advanceTimersByTimeAsync(5_000);
    await prepare;
    vi.useRealTimers();
    expect(asked()).toBe(2);
    expect(tried()).toEqual([0]);
  });

  test("when it still doesn't answer, the list from earlier is used and the screen says so", async () => {
    stub(down, down);
    const { t, roomId } = await roomWithoutList(3 * 60 * 60 * 1000);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
    // The first copy's link hangs, so the screen can be read while it's being tried.
    vi.stubGlobal("fetch", ((inner) => async (url: string | URL, init?: RequestInit) =>
      String(url) === "https://addon.invalid/play/0" ? (fetched.push(String(url)), await new Promise<Response>((resolve) => setTimeout(() => resolve(new Response("{}", { status: 500 })), 2_000))) : inner(url, init))(fetch));
    const prepare = t.action(internal.engine.prepare, { roomId, jobId: 1, startAt: 0 });
    await vi.advanceTimersByTimeAsync(3_000);
    const during = await room(t, roomId);
    expect([during?.step, during?.stepNote]).toEqual(["Adding to TorBox…", "AIOStreams isn’t answering, so Krida is using the sources it found earlier."]);
    await vi.advanceTimersByTimeAsync(5_000);
    await prepare;
    vi.useRealTimers();
    expect(tried()).toEqual([0]);
    expect((await room(t, roomId))?.error).toBe("That copy had a broken link.");
  });

  test("with no list from earlier, it says AIOStreams isn't answering", async () => {
    stub(down, down);
    const { t, roomId } = await roomWithoutList();
    await play(t, roomId);
    expect((await room(t, roomId))?.error).toBe("AIOStreams isn’t answering right now. Try again in a few minutes.");
  });
});
