/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Doc, Id } from "../convex/_generated/dataModel";
import schema from "../convex/schema";
import { sha256 } from "../convex/lib/auth";
import { mineFrom } from "../convex/lib/libraryViews";
import { parseSource } from "../convex/lib/parse";
import { rankSources, type RankContext } from "../convex/lib/rank";
import { buildStats, type StatTitle } from "../convex/lib/stats";
import { aliasesOf, canonicalWith } from "../convex/lib/titleIds";
import { GENRES, LANGUAGES, formatTags, parseTags, type Tags } from "../shared/tags";
import { MineStore } from "../src/data/mine";
import { ownRowsOf, playedOf, simklRowsOf } from "../src/data/rows";
import type { Tables } from "../src/data/sync";

const modules = import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]);
const token = "test-session";
const now = Date.parse("2026-10-07T20:00:00Z");
const runs = (numRuns: number) => ({ numRuns });
const SEED_REACHING_ALIAS_CORRECTION = -976902025;
const withoutUndefinedKeys = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
const maybe = <T,>(arb: fc.Arbitrary<T>) => fc.option(arb, { nil: undefined });

async function profile() {
  const t = convexTest(schema, modules);
  const profileId = await t.run(async (ctx) => {
    const profileId = await ctx.db.insert("profiles", {
      name: "Test", hue: 145, passwordHash: "unused", salt: "unused", order: 0, failedAttempts: 0, prefs: { audioLang: "en", sounds: false },
    });
    await ctx.db.insert("sessions", { profileId, tokenHash: await sha256(token), createdAt: now });
    return profileId;
  });
  return { t, profileId };
}

describe("source ranking", () => {
  const listing = fc.record({
    cached: fc.boolean(),
    addon: fc.constantFrom("Torrentio", "Comet", "MediaFusion"),
    res: fc.constantFrom("2160p", "1080p", "720p"),
    season: fc.integer({ min: 1, max: 2 }),
    episode: fc.integer({ min: 1, max: 3 }),
    gb: fc.constantFrom(1, 2, 4, 8, 40, 60),
  }).map((l) => ({
    name: `[TB${l.cached ? "⚡" : ""}] ${l.addon} ${l.res}`,
    description: `📦 ${l.gb} GB`,
    filename: `Show.S0${l.season}E0${l.episode}.${l.res}.mkv`,
    size: l.gb * 1e9,
  }));
  const context = fc.record({ season: fc.integer({ min: 1, max: 2 }), episode: fc.integer({ min: 1, max: 3 }) })
    .map((c): RankContext => ({ type: "series", name: "Show", ...c }));
  const listings = fc.array(listing, { minLength: 1, maxLength: 7 });

  test("folding duplicates keeps every listing exactly once, and best is the options sorted by score", () => {
    fc.assert(fc.property(listings, context, (items, ctx) => {
      const { options, best } = rankSources(items, ctx);
      expect(options.flatMap((o) => o.indices).sort((a, b) => a - b)).toEqual(items.map((_, i) => i));
      for (const o of options) {
        expect(o.keys.length).toBe(o.indices.length);
        expect(o.indices[0]).toBe(o.index);
      }
      expect(best.map((o) => o.score)).toEqual([...best.map((o) => o.score)].sort((a, b) => b - a));
      expect(best.length).toBe(options.length);
      expect(options.filter((o) => !best.includes(o))).toEqual([]);
    }), runs(150));
  });

  test("the pick never names a wrong episode while a right one is listed", () => {
    fc.assert(fc.property(listings, context, (items, ctx) => {
      const { options, pick } = rankSources(items, ctx);
      const right = options.filter((o) => !o.mismatch);
      expect(pick?.mismatch).toBe(undefined);
      expect(pick === undefined).toBe(right.length === 0);
    }), runs(150));
  });

  test("the right episode outranks the same file for a wrong one, even listed later and uncached", () => {
    fc.assert(fc.property(listing, context, fc.integer({ min: 1, max: 3 }), fc.boolean(), fc.boolean(), (base, ctx, other, rightFirst, rightCached) => {
      fc.pre(other !== ctx.episode);
      const file = (episode: number, cached: boolean) =>
        ({ ...base, name: `[TB${cached ? "⚡" : ""}] Torrentio`, filename: `Show.S0${ctx.season}E0${episode}.mkv` });
      const right = file(ctx.episode!, rightCached);
      const wrong = file(other, true);
      const items = rightFirst ? [right, wrong] : [wrong, right];
      const { options } = rankSources(items, ctx);
      const scored = (filename: string) => options.find((o) => o.filename === filename)!;
      expect(scored(wrong.filename).mismatch).toBe(`Episode ${other}`);
      expect(scored(right.filename).score > scored(wrong.filename).score).toBe(true);
    }), runs(100));
  });
});

describe("release-name parsing", () => {
  const names = <T extends string>(...xs: T[]) => fc.uniqueArray(fc.constantFrom(...xs), { maxLength: xs.length });
  const source = fc.record({
    cached: fc.boolean(),
    addon: fc.constantFrom("Torrentio", "Comet", "MediaFusion"),
    res: fc.constantFrom(["2160p", "2160p"], ["4K", "2160p"], ["1080p", "1080p"], ["720p", "720p"]),
    quality: maybe(fc.constantFrom("Remux", "BluRay", "WEB-DL", "WEBRip", "HDTV")),
    codec: maybe(fc.constantFrom(["x265", "HEVC"], ["x264", "H.264"], ["AV1", "AV1"])),
    visual: fc.constantFrom<[string[], string[], boolean]>(
      [[], [], false], [["DV"], ["DV"], false], [["HDR"], ["HDR"], false], [["HDR10+"], ["HDR10+"], false],
      [["DV", "HDR"], ["DV", "HDR"], false], [["10bit"], [], true], [["HDR", "10bit"], ["HDR"], true]),
    audio: names("TrueHD", "DD+", "AAC", "FLAC"),
    channels: names("2.0", "5.1", "7.1"),
    languages: names("English", "Japanese", "Hindi", "Dual Audio"),
    subtitles: names("English", "Spanish"),
    seeders: maybe(fc.integer({ min: 1, max: 5000 })),
    group: maybe(fc.constantFrom("YTS", "RARBG", "SubsPlease")),
    indexer: maybe(fc.constantFrom("Nyaa", "1337x")),
    service: maybe(fc.constantFrom("TorBox", "RD")),
    quarterGb: fc.integer({ min: 1, max: 400 }),
    pack: maybe(fc.integer({ min: 100, max: 900 })),
    mbps: maybe(fc.integer({ min: 1, max: 120 })),
    episode: fc.integer({ min: 1, max: 9 }),
  });

  test("every field written in AIOStreams' format reads back", () => {
    fc.assert(fc.property(source, (s) => {
      const gb = s.quarterGb / 4;
      const sizes = `${gb} GB${s.pack ? ` / ${s.pack} GB` : ""}${s.mbps ? ` (${s.mbps} Mbps)` : ""}`;
      const lines = [
        s.quality && `🎥 ${s.quality}`, s.codec && `🎞 ${s.codec[0]}`, s.visual[0].length && `📺 ${s.visual[0].join("|")}`,
        s.audio.length && `🎧 ${s.audio.join("|")}`, s.channels.length && `🔊 ${s.channels.join("|")}`, `📦 ${sizes}`,
        s.seeders && `👥 ${s.seeders}`, s.indexer && `🔍 ${s.indexer}`, s.group && `🏷 ${s.group}`, s.service && `📡 ${s.service}`,
        s.languages.length && `🌎 ${s.languages.join("|")}`, s.subtitles.length && `📝 ${s.subtitles.join("|")}`,
      ].filter(Boolean);
      const filename = `Show.S01E0${s.episode}.mkv`;
      const info = parseSource(`[TB${s.cached ? "⚡" : ""}] ${s.addon} ${s.res[0]}`, lines.join("\n"), filename, undefined);
      expect(info).toEqual(({
        addon: s.addon, cached: s.cached, resolution: s.res[1], quality: s.quality, codec: s.codec?.[1],
        tenBit: s.visual[2], hdr: s.visual[1], audio: s.audio, channels: s.channels, seeders: s.seeders,
        indexer: s.indexer, group: s.group, service: s.service, languages: s.languages, subtitles: s.subtitles,
        size: gb * 1e9, packSize: s.pack && s.pack * 1e9, bitrate: s.mbps, filename, upscale: false,
      }));
    }), runs(200));
  });
});

describe("title ids", () => {
  const tracked = fc.uniqueArray(
    fc.record({ id: fc.constantFrom("kitsu:1", "kitsu:2", "kitsu:3", "tt1", "tt2"), imdb: maybe(fc.constantFrom("tt1", "tt2", "tt3")) }),
    { selector: (t) => t.id, maxLength: 5 },
  );

  test("an IMDb id is an alias exactly when one tracked entry claims it and no entry is it", () => {
    fc.assert(fc.property(tracked, (entries) => {
      const aliases = aliasesOf(entries);
      for (const imdb of ["tt1", "tt2", "tt3"]) {
        const claims = entries.filter((t) => t.imdb === imdb && t.id !== imdb);
        const own = entries.some((t) => t.id === imdb);
        expect(aliases.get(imdb)).toBe(claims.length === 1 && !own ? claims[0].id : undefined);
      }
      expect([...aliases.keys()].every((k) => k.startsWith("tt"))).toBe(true);
    }), runs(200));
  });

  test("canonical is idempotent and never lands on an alias", () => {
    fc.assert(fc.property(tracked, (entries) => {
      const aliases = aliasesOf(entries);
      const canonical = canonicalWith(aliases);
      for (const id of ["kitsu:1", "kitsu:2", "kitsu:3", "tt1", "tt2", "tt3", "tt9"]) {
        expect(canonical(canonical(id))).toBe(canonical(id));
        expect(aliases.has(canonical(id))).toBe(false);
      }
    }), runs(200));
  });
});

describe("watch status: the browser agrees with the server", () => {
  const states = ["plantowatch", "watching", "rewatching", "hold", "completed", "dropped"] as const;
  const trackedStates = ["plantowatch", "watching", "hold", "completed", "dropped"] as const;
  const timeInSlot = (slot: number) => fc.integer({ min: 1, max: 9 }).map((n) => now - (3 * n + slot) * 60_000);
  const kind = fc.constantFrom("movie", "series" as const);
  const title = (id: string, slot: number, aliasable: boolean) => fc.record({
    type: kind,
    tracked: maybe(fc.record({
      status: fc.constantFrom(...trackedStates), lastWatchedAt: maybe(timeInSlot(slot)),
      imdb: aliasable ? maybe(fc.constant("tt1")) : fc.constant(undefined),
    })),
    local: maybe(fc.record({ state: fc.constantFrom(...states), at: timeInSlot(slot), syncedAt: maybe(timeInSlot(slot)) })),
    saved: fc.boolean(),
    plays: fc.uniqueArray(fc.record({ finished: fc.boolean(), hidden: fc.boolean(), updatedAt: timeInSlot(slot) }), { selector: (p) => p.updatedAt, maxLength: 2 }),
    unwatched: maybe(timeInSlot(slot)),
  }).map((t) => ({ id, ...t }));
  type Title = ReturnType<typeof title> extends fc.Arbitrary<infer T> ? T : never;
  const world = (aliasable: boolean) => fc.tuple(title("tt1", 0, false), title("tt2", 1, false), title("kitsu:1", 2, aliasable));

  async function insert(t: ReturnType<typeof convexTest>, profileId: Id<"profiles">, titles: Title[]) {
    await t.run(async (ctx) => {
      for (const [i, x] of titles.entries()) {
        const named = { profileId, id: x.id, type: x.type, name: x.id };
        if (x.tracked) await ctx.db.insert("tracked", ({ ...named, source: "simkl", externalId: i + 1, ...x.tracked }));
        if (x.local) await ctx.db.insert("viewing", ({ ...named, ...x.local }));
        if (x.saved) await ctx.db.insert("library", { profileId, imdbId: x.id, type: x.type, name: x.id, addedAt: now });
        if (x.unwatched !== undefined) await ctx.db.insert("unwatched", { ...named, at: x.unwatched });
        for (const p of x.plays)
          await ctx.db.insert("progress", { profileId, media: { type: x.type, imdbId: x.id, videoId: x.id, name: x.id }, position: 1, duration: 2, ...p });
      }
    });
    const tables = await t.run(async (ctx) => ({
      tracked: await ctx.db.query("tracked").collect(), viewing: await ctx.db.query("viewing").collect(),
      library: await ctx.db.query("library").collect(), progress: await ctx.db.query("progress").collect(),
      unwatched: await ctx.db.query("unwatched").collect(), feedback: [] as Doc<"feedback">[], partRatings: [] as Doc<"partRatings">[],
    })) satisfies Tables;
    const store = new MineStore();
    store.update(mineFrom(simklRowsOf(tables), ownRowsOf(tables)), playedOf(tables), aliasesOf(tables.tracked));
    return store;
  }

  const agree = (aliasable: boolean) => fc.asyncProperty(world(aliasable), async (titles) => {
    const { t, profileId } = await profile();
    const store = await insert(t, profileId, titles);
    for (const id of ["tt1", "tt2", "kitsu:1"]) {
      const server = await t.query(api.library.statusFor, { token, id });
      const browser = store.get(id)!;
      expect({ id, state: browser.status, saved: browser.saved }).toEqual({ id, state: server.state, saved: server.saved });
    }
  });

  test("for any mix of Simkl status, own status, Plan to watch, plays and corrections", async () => {
    await expect(fc.assert(agree(false), runs(40))).resolves.toBe(undefined);
  });

  test.fails("a correction under the Kitsu id hides a play under its IMDb id in the browser too", async () => {
    await expect(fc.assert(agree(true), { numRuns: 400, seed: SEED_REACHING_ALIAS_CORRECTION })).resolves.toBe(undefined);
  });

  test.fails("a finished play under the Kitsu id outranks an older unfinished one under the IMDb id", async () => {
    const title = (id: string, extra: Partial<Title>): Title =>
      ({ id, type: "series", tracked: undefined, local: undefined, saved: false, plays: [], unwatched: undefined, ...extra });
    const world: [Title, Title, Title] = [
      title("tt1", { plays: [{ finished: false, hidden: false, updatedAt: now - 9 * 60_000 }] }),
      title("tt2", {}),
      title("kitsu:1", { tracked: { status: "completed", lastWatchedAt: undefined, imdb: "tt1" }, plays: [{ finished: true, hidden: false, updatedAt: now - 3 * 60_000 }] }),
    ];
    await expect(fc.assert(agree(true), { numRuns: 1, examples: [[world]] })).resolves.toBe(undefined);
  });
});

describe("stats", () => {
  const minute = 60_000;
  const statTitle = (i: number) => fc.record({
    type: fc.constantFrom("movie", "series" as const),
    anime: fc.boolean(),
    status: fc.constantFrom("watching", "hold", "completed", "dropped", "plantowatch" as const),
    score: maybe(fc.integer({ min: 1, max: 10 })),
    runtime: maybe(fc.integer({ min: 20, max: 180 })),
    watchedEpisodes: maybe(fc.integer({ min: 0, max: 24 })),
    totalEpisodes: maybe(fc.integer({ min: 1, max: 24 })),
    events: fc.array(fc.record({
      t: maybe(fc.integer({ min: 0, max: 800 * 24 * 60 }).map((m) => now - m * minute)),
      minutes: maybe(fc.integer({ min: 5, max: 150 })),
      krida: fc.boolean(),
    }).map((e) => ({ ...e, key: `tt${i}:1:1` })), { maxLength: 6 }),
  }).map((t): StatTitle => ({ id: `tt${i}`, name: `Title ${i}`, ...t }));
  const titles = fc.integer({ min: 0, max: 6 }).chain((n) => fc.tuple(...Array.from({ length: n }, (_, i) => statTitle(i + 1))));

  test("a period's minutes are the sum of its kinds, and bulk marking never exceeds them", () => {
    fc.assert(fc.property(titles, (ts) => {
      const stats = buildStats({ now, titles: ts, facts: new Map() });
      for (const p of stats.periods) {
        expect(p.kinds!.anime + p.kinds!.show + p.kinds!.movie).toBe(p.minutes);
        expect(p.bulkMinutes <= p.minutes).toBe(true);
      }
    }), runs(150));
  }, 20_000);

  test("the score summary is exactly the scores given", () => {
    fc.assert(fc.property(titles, (ts) => {
      const stats = buildStats({ now, titles: ts, facts: new Map() });
      const scores = ts.filter((t) => t.status !== "plantowatch" && t.score !== undefined).map((t) => t.score!);
      const sum = scores.reduce((a, b) => a + b, 0);
      expect(stats.periods[0].scores).toEqual({
        count: scores.length,
        average: scores.length ? Math.round((sum / scores.length) * 10) / 10 : undefined,
        hist: Array.from({ length: 10 }, (_, i) => scores.filter((x) => x === i + 1).length),
        tens: scores.filter((x) => x === 10).length,
      });
    }), runs(150));
  }, 20_000);
});

describe("tags", () => {
  const tags = fc.record({
    language: maybe(fc.constantFrom(...LANGUAGES.map((l) => l.code))),
    genres: fc.uniqueArray(fc.constantFrom(...GENRES.map((g) => g.name)), { maxLength: 3 }),
    type: maybe(fc.constantFrom("movie", "series" as const)),
    years: maybe(fc.oneof(
      fc.constantFrom(1930, 1940, 1950, 1960, 1970, 1980, 1990, 2000, 2010, 2020).map((from) => ({ from, to: from + 9 })),
      fc.integer({ min: 1925, max: 2099 }).map((y) => ({ from: y, to: y })),
    )),
    sort: maybe(fc.constantFrom("best", "new" as const)),
  }).filter((t) => !!t.language || t.genres.length > 0).map((t): Tags => withoutUndefinedKeys(t));

  test("formatting tags and parsing the words back gives the same tags", () => {
    fc.assert(fc.property(tags, (t) => {
      expect(parseTags(formatTags(t))).toEqual(t);
    }), runs(300));
  });
});

describe("Simkl sync", () => {
  const entry = (externalId: number) => fc.record({
    kitsu: fc.boolean(),
    type: fc.constantFrom("movie", "series" as const),
    status: fc.constantFrom("plantowatch", "watching", "hold", "completed", "dropped" as const),
    rating: maybe(fc.integer({ min: 1, max: 10 })),
    ratedAt: maybe(fc.integer({ min: 1, max: 9 }).map((n) => now - n * 86_400_000)),
    watchedEpisodes: maybe(fc.integer({ min: 0, max: 12 })),
    totalEpisodes: maybe(fc.integer({ min: 1, max: 12 })),
    watched: maybe(fc.constantFrom("1:1-3", "1:1-12", "1:1,3")),
    watchedAt: maybe(fc.constant("1:1@1abcd")),
    runtime: maybe(fc.integer({ min: 20, max: 60 })),
    lastWatchedAt: maybe(fc.integer({ min: 1, max: 9 }).map((n) => now - n * 86_400_000)),
    addedAt: maybe(fc.constant(now - 30 * 86_400_000)),
    year: maybe(fc.constant("2020")),
    poster: maybe(fc.constant("https://simkl.in/posters/x.webp")),
  }).map(({ kitsu, ...e }) => ({
    externalId, id: kitsu ? `kitsu:${externalId}` : `tt${externalId}`, name: `Title ${externalId}`,
    ...(kitsu ? { imdb: `tt${externalId}` } : {}), ...e,
  }));
  const entries = fc.integer({ min: 1, max: 4 }).chain((n) => fc.tuple(...Array.from({ length: n }, (_, i) => entry(i + 1))));

  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(now); });
  afterEach(() => { vi.useRealTimers(); });

  test("applying the same entries again writes nothing", async () => {
    await fc.assert(fc.asyncProperty(entries, async (es) => {
      const { t, profileId } = await profile();
      const snapshot = () => t.run(async (ctx) => ({
        tracked: await ctx.db.query("tracked").collect(), feedback: await ctx.db.query("feedback").collect(),
        changes: await ctx.db.query("changes").collect(),
      }));
      await t.mutation(internal.simkl.applyEntries, { profileId, entries: es });
      const first = await snapshot();
      expect(first.tracked.length).toBe(es.length);
      vi.setSystemTime(now + 60_000);
      await t.mutation(internal.simkl.applyEntries, { profileId, entries: es });
      expect(await snapshot()).toEqual(first);
    }), runs(20));
  });
});
