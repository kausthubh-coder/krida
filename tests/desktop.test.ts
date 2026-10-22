/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import schema from "../convex/schema";
import { sha256 } from "../convex/lib/auth";
import type { DesktopApp } from "../src/data/desktop";
import { MpvVideo, type MpvMessage } from "../src/features/player/desktop";

const modules = import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("the desktop app's file link", () => {
  async function fixture() {
    vi.stubEnv("TORBOX_API_KEY", "key");
    vi.stubEnv("TORBOX_API_URL", "https://torbox.test/v1/api");
    const asked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      asked.push(String(url));
      return Response.json({ success: true, data: "https://cdn.test/dld/7/3?token=key" });
    }));
    const t = convexTest(schema, modules);
    const token = "desktop-token";
    const streamId = await t.run(async (ctx) => {
      const profileId = await ctx.db.insert("profiles", {
        name: "Desktop test", hue: 145, passwordHash: "unused", salt: "unused", order: 0, failedAttempts: 0, prefs: { audioLang: "eng", sounds: false },
      });
      await ctx.db.insert("sessions", { profileId, tokenHash: await sha256(token), createdAt: Date.now() });
      return await ctx.db.insert("streams", {
        torrentId: 7, fileId: 3, presignedToken: "p", domain: "https://cdn.test", audios: [], createdAt: Date.now(),
      });
    });
    return { t, token, streamId, asked };
  }

  test("is TorBox's download link for the stream's file", async () => {
    const { t, token, streamId, asked } = await fixture();
    expect(await t.action(api.desktop.fileLink, { token, streamId })).toBe("https://cdn.test/dld/7/3?token=key");
    expect(asked).toEqual([
      "https://torbox.test/v1/api/torrents/requestdl?token=key&torrent_id=7&file_id=3&zip_link=false&redirect=false",
    ]);
  });

  test("needs a signed-in profile", async () => {
    const { t, streamId, asked } = await fixture();
    await expect(t.action(api.desktop.fileLink, { token: "wrong", streamId })).rejects.toThrow("Sign in to continue");
    expect(asked).toEqual([]);
  });

  test("is null for a stream that's gone", async () => {
    const { t, token, streamId } = await fixture();
    await t.run(async (ctx) => await ctx.db.delete(streamId));
    expect(await t.action(api.desktop.fileLink, { token, streamId })).toBe(null);
  });
});

describe("mpv as a <video>", () => {
  /** An MpvVideo on a fake app and a fake clock: `calls` is what it asked mpv, `say` is mpv talking back. */
  function player() {
    const calls: [string, Record<string, unknown> | undefined][] = [];
    let handler: (event: { payload: MpvMessage }) => void = () => {};
    const app: DesktopApp = {
      core: {
        invoke: async <T>(command: string, args?: Record<string, unknown>) => {
          calls.push([command, args]);
          return undefined as T;
        },
      },
      event: {
        listen: async <T>(_event: string, h: (event: { payload: T }) => void) => {
          handler = h as unknown as typeof handler;
          return () => {};
        },
      },
    };
    let now = 0;
    const video = new MpvVideo(app, () => now);
    const events: string[] = [];
    for (const type of ["play", "pause", "playing", "waiting", "seeking", "seeked", "canplay", "loadedmetadata", "ended", "volumechange", "error"])
      video.addEventListener(type, () => events.push(type));
    return {
      video,
      calls,
      events,
      say: (m: MpvMessage) => handler({ payload: m }),
      wait: (ms: number) => (now += ms),
      attach: async () => {
        video.attach();
        await Promise.resolve();
      },
    };
  }

  /** Loaded at `start` and showing its first picture, paused. */
  async function loaded(start = 0) {
    const p = player();
    await p.attach();
    await p.video.load("https://cdn.test/film.mkv", { start, aid: 2, title: "Film" });
    p.say({ event: "file-loaded", time: null });
    p.say({ name: "duration", value: 3600, time: null });
    p.say({ event: "playback-restart", time: start });
    p.calls.length = 0;
    p.events.length = 0;
    return p;
  }

  test("loads the file paused, from where the room is, on the chosen audio track", async () => {
    const p = player();
    await p.video.load("https://cdn.test/film.mkv", { start: 61.5, aid: 2, title: "Film" });
    expect(p.calls).toEqual([["mpv_load", { url: "https://cdn.test/film.mkv", start: 61.5, paused: true, aid: 2, title: "Film" }]]);
    expect(p.video.currentTime).toBe(61.5);
    expect(p.video.readyState).toBe(0);
  });

  test("is ready to play once the first picture is up", async () => {
    const p = await loaded(10);
    expect(p.video.readyState).toBe(4);
    expect(p.video.duration).toBe(3600);
    expect(p.video.paused).toBe(true);
  });

  test("plays at once, as the element does, and counts time on between mpv's reports", async () => {
    const p = await loaded(10);
    await p.video.play();
    expect(p.video.paused).toBe(false);
    expect(p.events).toEqual(["play", "playing"]);
    expect(p.calls).toEqual([["mpv_set", { name: "pause", value: false }]]);
    p.wait(500);
    expect(p.video.currentTime).toBe(10.5);
    p.say({ name: "time-pos", value: 10.6, time: 10.6 });
    p.wait(250);
    expect(p.video.currentTime).toBe(10.85);
  });

  test("stops counting when paused, and counts at the playback rate", async () => {
    const p = await loaded(0);
    await p.video.play();
    p.video.playbackRate = 1.05;
    expect(p.calls.at(-1)).toEqual(["mpv_set", { name: "speed", value: 1.05 }]);
    p.wait(1000);
    expect(p.video.currentTime).toBeCloseTo(1.05, 6);
    p.video.pause();
    p.wait(5000);
    expect(p.video.currentTime).toBeCloseTo(1.05, 6);
    expect(p.events).toEqual(["play", "playing", "pause"]);
  });

  test("a seek goes to mpv, and its old position is ignored until the seek lands", async () => {
    const p = await loaded(0);
    await p.video.play();
    p.video.currentTime = 600;
    expect(p.calls.at(-1)).toEqual(["mpv_seek", { time: 600 }]);
    expect(p.video.seeking).toBe(true);
    p.say({ name: "time-pos", value: 0.4, time: 0.4 });
    p.wait(1000);
    expect(p.video.currentTime).toBe(600);
    p.say({ event: "playback-restart", time: 600.02 });
    expect(p.video.seeking).toBe(false);
    p.wait(1000);
    expect(p.video.currentTime).toBeCloseTo(601.02, 6);
    expect(p.events).toEqual(["play", "playing", "seeking", "seeked", "canplay", "playing"]);
  });

  test("buffering holds the time and says so, then carries on", async () => {
    const p = await loaded(0);
    await p.video.play();
    p.wait(2000);
    p.say({ name: "paused-for-cache", value: true, time: 2 });
    expect(p.video.readyState).toBe(2);
    p.wait(3000);
    expect(p.video.currentTime).toBe(2);
    p.say({ name: "paused-for-cache", value: false, time: 2 });
    p.wait(1000);
    expect(p.video.currentTime).toBe(3);
    expect(p.events).toEqual(["play", "playing", "waiting", "canplay", "playing"]);
  });

  test("someone pausing mpv's own way reaches the player", async () => {
    const p = await loaded(0);
    await p.video.play();
    p.say({ name: "pause", value: true, time: 4 });
    expect(p.video.paused).toBe(true);
    expect(p.video.currentTime).toBe(4);
    expect(p.events).toEqual(["play", "playing", "pause"]);
  });

  test("the end of the file pauses and ends", async () => {
    const p = await loaded(3590);
    await p.video.play();
    p.say({ name: "eof-reached", value: true, time: 3600 });
    expect([p.video.ended, p.video.paused]).toEqual([true, true]);
    expect(p.events).toEqual(["play", "playing", "pause", "ended"]);
  });

  test("volume and mute go to mpv in its units", async () => {
    const p = await loaded(0);
    p.video.volume = 0.5;
    p.video.muted = true;
    expect(p.calls).toEqual([
      ["mpv_set", { name: "volume", value: 50 }],
      ["mpv_set", { name: "mute", value: true }],
    ]);
    expect(p.events).toEqual(["volumechange", "volumechange"]);
    // mpv confirming what was set changes nothing.
    p.say({ name: "volume", value: 50, time: 0 });
    expect(p.events).toEqual(["volumechange", "volumechange"]);
  });

  test("a file that fails, or mpv closing, is an error", async () => {
    const p = await loaded(0);
    p.say({ event: "end-file", reason: "stop", time: 0 });
    p.say({ event: "end-file", reason: "error", time: 0 });
    p.say({ event: "exit" });
    expect(p.events).toEqual(["error", "error"]);
  });

  test("an audio switch changes the track in place", async () => {
    const p = await loaded(0);
    p.video.setAudio(3);
    expect(p.calls).toEqual([["mpv_set", { name: "aid", value: 3 }]]);
  });

  test("the file's own subtitles show by track and timing, and turn off with no track", async () => {
    const p = await loaded(0);
    p.video.setSubtitles(2, -1.5);
    p.video.setSubtitles(null, 0);
    expect(p.calls).toEqual([
      ["mpv_set", { name: "sid", value: 2 }],
      ["mpv_set", { name: "sub-delay", value: -1.5 }],
      ["mpv_set", { name: "sid", value: "no" }],
      ["mpv_set", { name: "sub-delay", value: 0 }],
    ]);
  });
});
