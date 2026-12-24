/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { internal } from "../convex/_generated/api";
import { sha256 } from "../convex/lib/auth";
import { segmentAt } from "../convex/lib/hls";
import schema from "../convex/schema";

const modules = import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]);
const HOUR = 60 * 60 * 1000;
const media = { type: "movie" as const, imdbId: "tt999", videoId: "tt999", name: "Example" };
// TorBox's playlists: five-second segments, numbered from 1.
const PLAYLIST = ["#EXTM3U", "#EXT-X-TARGETDURATION:5", ...Array.from({ length: 40 }, (_, i) => `#EXTINF:5.000000,\nvideo${i + 1}.ts`), "#EXT-X-ENDLIST"].join("\n");
let calls: string[] = [];

/** TorBox, where only the sessions in `good` still answer; "gone" is on a stream server that never does. */
function torbox(good: string[]) {
  calls = [];
  vi.stubEnv("TORBOX_API_KEY", "key");
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const session = url.pathname.split("/")[2];
    if (url.pathname.endsWith("/stream/createstream")) {
      calls.push("createstream");
      return Response.json({ success: true, data: { presigned_token: "new", domain: "https://cdn.test", metadata: {} } });
    }
    if (url.host !== "cdn.test") return new Response("{}", { status: 500 });
    calls.push(url.pathname.replace("/stream/", ""));
    if (session === "gone") return await new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)));
    if (!good.includes(session)) return Response.json({ detail: "Unauthorized" }, { status: 401 });
    return new Response(url.pathname.endsWith(".m3u8") ? PLAYLIST : "segment");
  });
}

async function fixture({ presignedToken = "good", age = HOUR, screen = "sdr" as "sdr" | "app", position = 0 } = {}) {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const profileId = await ctx.db.insert("profiles", {
      name: "HLS test", hue: 145, passwordHash: "unused", salt: "unused", order: 0, failedAttempts: 0, prefs: { audioLang: "eng", sounds: false },
    });
    const streamId = await ctx.db.insert("streams", {
      torrentId: 1, fileId: 2, presignedToken, domain: "https://cdn.test", audios: [{ language: "jpn" }, { language: "eng" }],
      videoId: "tt999", sourceIndex: 0, rankedFor: `eng|#${screen}`, createdAt: now - age,
    });
    if (position) await ctx.db.insert("progress", { profileId, media, position, duration: 200, finished: false, updatedAt: now });
    const roomId = await ctx.db.insert("rooms", {
      hostId: profileId, kind: "solo", media, status: "preparing", requestedBy: profileId, jobId: 1,
      playback: { playing: false, position, anchorAt: now, seq: 0 }, createdAt: now, lastActiveAt: now,
    });
    return { profileId, streamId, roomId };
  });
  return { t, ...ids };
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test("segmentAt finds the segment on screen at a time", () => {
  const at = (t: number) => segmentAt(PLAYLIST, "https://cdn.test/stream/x/null/null/1/", t)?.split("/").pop();
  expect([at(0), at(4.99), at(5), at(72), at(199.9), at(200)]).toEqual(["video1.ts", "video1.ts", "video2.ts", "video15.ts", "video40.ts", undefined]);
});

test("Play in a browser has TorBox cut the first picture, in the track and at the second the player opens with", async () => {
  torbox(["good"]);
  const { t, roomId } = await fixture();
  await t.action(internal.engine.prepare, { roomId, jobId: 1, startAt: 72, screen: "sdr" });
  expect(calls).toEqual(["good/null/null/1/playlist.m3u8", "good/null/null/1/video15.ts"]);
});

test("Krida's apps play the file itself, so nothing is cut for them", async () => {
  torbox(["good"]);
  const { t, roomId, profileId } = await fixture({ screen: "app" });
  await t.action(internal.engine.prepare, { roomId, jobId: 1, startAt: 72, screen: "app" });
  await t.action(internal.engine.warm, { media, profileId, screen: "app" });
  expect(calls).toEqual([]);
});

test("a warm-up does it ahead of Play, where the profile left off", async () => {
  torbox(["good"]);
  const { t, profileId } = await fixture({ position: 31 });
  await t.action(internal.engine.warm, { media, profileId, screen: "sdr" });
  expect(calls).toEqual(["good/null/null/1/playlist.m3u8", "good/null/null/1/video7.ts"]);
});

test("a session that ran out since is replaced ahead of Play too", async () => {
  torbox(["new"]);
  const { t, profileId, streamId } = await fixture({ presignedToken: "expired", age: 12 * HOUR });
  await t.action(internal.engine.warm, { media, profileId, screen: "sdr" });
  expect(calls).toEqual(["expired/null/null/1/playlist.m3u8", "createstream", "new/null/null/1/playlist.m3u8", "new/null/null/1/video1.ts"]);
  expect((await t.run(async (ctx) => await ctx.db.get(streamId)))?.presignedToken).toBe("new");
});

test("a stream server that's gone costs the player 6 seconds, not TorBox's 19", async () => {
  torbox(["new"]);
  const { t, streamId, profileId } = await fixture({ presignedToken: "gone", age: 12 * HOUR });
  const limits: number[] = [];
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    limits.push(ms);
    return AbortSignal.abort(new DOMException("too slow", "TimeoutError"));
  });
  vi.stubGlobal("fetch", ((fetch) => async (input: string | URL, init?: RequestInit) => {
    init?.signal?.throwIfAborted();
    return await fetch(input, init);
  })(globalThis.fetch));
  await t.run(async (ctx) => { await ctx.db.insert("sessions", { profileId, tokenHash: await sha256("me"), createdAt: Date.now() }); });
  const res = await t.fetch(`/hls/playlist.m3u8?s=${streamId}&a=0&t=me`);
  expect(res.status).toBe(200);
  expect((await res.text()).split("\n")[3]).toBe("https://cdn.test/stream/new/null/null/0/video1.ts");
  expect(limits).toEqual([6_000]);
});
