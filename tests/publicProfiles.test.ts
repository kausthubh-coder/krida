/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";
import { sha256 } from "../convex/lib/auth";
import { handleFrom, pageTitles } from "../convex/lib/publicPage";
import { linkPreview } from "../convex/lib/linkPreview";
import { creditsFrom, showcase } from "../convex/lib/showcase";
import { arrange, summarize } from "../src/features/profile/profileStats";

const modules = import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]);
const now = Date.parse("2026-12-30T20:00:00Z");
const MINUTE = 60_000;
const prefs = { audioLang: "eng", sounds: false };
const movie = (n: number) => ({ type: "movie" as const, imdbId: `tt100000${n}`, videoId: `tt100000${n}`, name: `Film ${n}` });
const item = (n: number) => ({ id: `tt100000${n}`, type: "movie" as const, name: `Film ${n}` });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  // The credits look titles up in Cinemeta; here it knows none.
  vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function fixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const person = (name: string, order: number, more = {}) =>
      ctx.db.insert("profiles", { name, hue: 60, passwordHash: "unused", salt: "unused", order, failedAttempts: 0, prefs, ...more });
    const sahir = await person("Sahir", 0);
    const namesake = await person("Sahir", 1);
    const guest = await person("Guest", 2, { sharedViewer: "guest" });
    for (const [token, profileId] of [["sahir", sahir], ["namesake", namesake], ["guest", guest]] as const)
      await ctx.db.insert("sessions", { profileId, tokenHash: await sha256(token), createdAt: now });
    return { sahir, namesake, guest };
  });
  const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
  const page = () => t.query(api.publicProfiles.page, { handle: "sahir" });
  const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
  return { t, settle, page, later, ...ids };
}

describe("a public profile", () => {
  test("is off until its owner turns it on, and off again at once", async () => {
    const { t, settle, page } = await fixture();
    await t.mutation(api.ratings.save, { token: "sahir", item: item(1), rating: 9 });
    expect(await page()).toBeNull();

    expect(await t.mutation(api.publicProfiles.setPublic, { token: "sahir", on: true })).toBe("sahir");
    await settle();
    expect(await page()).toEqual({
      name: "Sahir", hue: 60, titles: [{ id: "tt1000001", type: "movie", name: "Film 1", score: 9 }],
      showcase: { top: ["tt1000001"], recommends: [], misses: [] }, credits: { genres: [], cast: [], directors: [] },
    });

    await t.mutation(api.publicProfiles.setPublic, { token: "sahir", on: false });
    expect(await page()).toBeNull();
    expect(await t.run((ctx) => ctx.db.query("publicPages").collect())).toEqual([]);
  });

  test("a build that lands after it's turned off stores nothing", async () => {
    const { t, settle } = await fixture();
    await t.mutation(api.publicProfiles.setPublic, { token: "sahir", on: true });
    await t.mutation(api.publicProfiles.setPublic, { token: "sahir", on: false });
    await settle();
    expect(await t.run((ctx) => ctx.db.query("publicPages").collect())).toEqual([]);
  });

  test("shows what was watched and scored, not plans or private plays", async () => {
    const { t, settle, page, later } = await fixture();
    await t.mutation(api.library.toggle, { token: "sahir", item: { imdbId: "tt1000001", type: "movie", name: "Film 1" }, saved: true });
    await t.mutation(api.progress.save, { token: "sahir", media: movie(2), position: 5900, duration: 6000 });
    later(MINUTE);
    await t.mutation(api.progress.save, { token: "sahir", media: movie(3), position: 600, duration: 6000 });
    await t.mutation(api.profiles.update, { token: "sahir", prefsPatch: { private: true } });
    await t.mutation(api.progress.save, { token: "sahir", media: movie(4), position: 5900, duration: 6000 });
    await t.mutation(api.ratings.save, { token: "sahir", item: item(4), rating: 10 });
    await t.mutation(api.profiles.update, { token: "sahir", prefsPatch: { private: false } });

    await t.mutation(api.publicProfiles.setPublic, { token: "sahir", on: true });
    await settle();
    expect((await page())?.titles).toEqual([
      { id: "tt1000003", type: "movie", name: "Film 3", watching: true },
      { id: "tt1000002", type: "movie", name: "Film 2" },
    ]);
  });

  test("keeps its link when it's renamed or turned back on, and namesakes get their own", async () => {
    const { t } = await fixture();
    expect(await t.mutation(api.publicProfiles.setPublic, { token: "sahir", on: true })).toBe("sahir");
    expect(await t.mutation(api.publicProfiles.setPublic, { token: "namesake", on: true })).toBe("sahir-2");
    await t.mutation(api.publicProfiles.setPublic, { token: "sahir", on: false });
    await t.mutation(api.profiles.update, { token: "sahir", name: "Sam" });
    expect(await t.mutation(api.publicProfiles.setPublic, { token: "sahir", on: true })).toBe("sahir");
    expect((await t.query(api.profiles.me, { token: "sahir" }))?.handle).toBe("sahir");
  });

  test("its owner's choices show at once, stay through off and on, and null hands a part back", async () => {
    const { t, settle, page } = await fixture();
    for (const [n, rating] of [[1, 9], [2, 10], [3, 3]] as const) await t.mutation(api.ratings.save, { token: "sahir", item: item(n), rating });
    await expect(t.mutation(api.publicProfiles.setShowcase, { token: "sahir", bio: "Hi" })).rejects.toThrow("Turn on your public profile first.");
    await t.mutation(api.publicProfiles.setPublic, { token: "sahir", on: true });
    await settle();
    await t.mutation(api.publicProfiles.setShowcase, {
      token: "sahir", bio: `  One\n line ${"x".repeat(200)}`, top: ["tt1000001", "tt1000001", "tt404"], recommends: [{ id: "tt1000002", note: " Go in blind. " }],
    });
    const chosen = { bio: `One line ${"x".repeat(111)}`, top: ["tt1000001"], recommends: [{ id: "tt1000002", note: "Go in blind." }], misses: ["tt1000003"] };
    expect((await page())?.showcase).toEqual(chosen);

    await t.mutation(api.publicProfiles.setPublic, { token: "sahir", on: false });
    await t.mutation(api.publicProfiles.setPublic, { token: "sahir", on: true });
    await settle();
    expect((await page())?.showcase).toEqual(chosen);

    await t.mutation(api.publicProfiles.setShowcase, { token: "sahir", bio: null, top: null, recommends: null });
    expect((await page())?.showcase).toEqual({ top: ["tt1000002", "tt1000001"], recommends: [], misses: ["tt1000003"] });
  });

  test("a chat app gets a preview of a public page and nothing of one that's off", async () => {
    const { t, settle } = await fixture();
    await t.mutation(api.ratings.save, { token: "sahir", item: item(1), rating: 9 });
    expect((await t.fetch("/u/sahir")).status).toBe(404);
    await t.mutation(api.publicProfiles.setPublic, { token: "sahir", on: true });
    await settle();
    const res = await t.fetch("/u/sahir");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('<meta property="og:title" content="Sahir on Krida">');
    expect(html).toContain('<meta property="og:description" content="Favourites: Film 1">');
    expect(html).toContain('<meta property="og:image" content="https://images.metahub.space/background/medium/tt1000001/img">');
  });

  test("isn't offered to shared viewers", async () => {
    const { t } = await fixture();
    await expect(t.mutation(api.publicProfiles.setPublic, { token: "guest", on: true })).rejects.toThrow("Only a personal profile can have a public page.");
  });

  test("a visit builds a new copy only when something changed and the last is old enough", async () => {
    const { t, settle, page, later } = await fixture();
    await t.mutation(api.publicProfiles.setPublic, { token: "sahir", on: true });
    await settle();
    later(MINUTE);
    await t.mutation(api.ratings.save, { token: "sahir", item: item(1), rating: 8 });
    const count = async () => (await page())?.titles?.length;

    await t.mutation(api.publicProfiles.visit, { handle: "sahir", token: "sahir" });
    await settle();
    expect(await count()).toBe(0);
    // Two minutes for someone signed in, an hour for anyone else.
    later(2 * MINUTE);
    await t.mutation(api.publicProfiles.visit, { handle: "sahir" });
    await settle();
    expect(await count()).toBe(0);
    await t.mutation(api.publicProfiles.visit, { handle: "sahir", token: "sahir" });
    await settle();
    expect(await count()).toBe(1);

    // Nothing changed since: no build, however long it's been.
    later(3 * 60 * MINUTE);
    await t.mutation(api.publicProfiles.visit, { handle: "sahir" });
    const waiting = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((j) => j.name.includes("publicProfiles") && j.state.kind === "pending"));
    expect(waiting).toEqual([]);
  });

  test("goes when the profile is deleted", async () => {
    const { t, settle, page } = await fixture();
    await t.run(async (ctx) => {
      for (const p of await ctx.db.query("profiles").collect()) if (p.order === 1) await ctx.db.delete(p._id);
    });
    await t.mutation(api.publicProfiles.setPublic, { token: "sahir", on: true });
    await t.mutation(api.publicProfiles.setShowcase, { token: "sahir", bio: "Hi" });
    await settle();
    await t.mutation(internal.profiles.remove, { name: "Sahir", confirmProd: true });
    expect(await page()).toBeNull();
    expect(await t.run(async (ctx) => [await ctx.db.query("publicPages").collect(), await ctx.db.query("showcases").collect(), await ctx.db.query("jobs").collect()])).toEqual([[], [], []]);
  });
});

describe("what a page shows", () => {
  const own = { viewing: [], list: [], feedback: [], unwatched: [] as [string, number][] };
  const play = (imdbId: string, more = {}) => ({
    media: { type: "series" as const, imdbId, videoId: `${imdbId}:1:1`, name: "Show", season: 1, episode: 1 },
    position: 1400, duration: 1440, finished: true, updatedAt: now, ...more,
  });
  const entry = (id: string, more = {}) => ({ id, type: "series" as const, name: id, status: "completed" as const, lastWatchedAt: now, ...more });

  test("a private play hides every id Simkl could bring it back under", () => {
    const simkl = [entry("kitsu:5", { imdb: "tt5" }), entry("kitsu:6", { imdb: "tt5" }), entry("tt7"), entry("tt8")];
    const plays = [play("tt5", { private: true }), play("kitsu:7", { private: true, ref: "tt7" })];
    expect(pageTitles(simkl, own, plays).map((t) => t.id)).toEqual(["tt8"]);
  });

  test("a private play hides the anime's other seasons, which carry no id in common", () => {
    const named = (id: string, name: string, more = {}) => entry(id, { name, ...more });
    const simkl = [
      named("kitsu:1", "Black Clover", { imdb: "tt1" }), named("kitsu:2", "Black Clover"), named("kitsu:3", "Black Clover: Season 2"),
      named("kitsu:4", "Blackout"), named("tt5", "Black Clover Diaries"), named("kitsu:6", "Umaru-chan"), named("kitsu:7", "Umaru-chan R"),
    ];
    const named1 = play("tt1", { private: true });
    const plays = [{ ...named1, media: { ...named1.media, name: "BLACK CLOVER" } }, play("kitsu:7", { private: true })];
    const feedback = [{ id: "kitsu:8", value: "love" as const, rating: 10, type: "series" as const, name: "Black Clover Season 3", at: 3 }];
    expect(pageTitles(simkl, { ...own, feedback }, plays).map((t) => t.id)).toEqual(["kitsu:4", "tt5"]);
  });

  test("a scored show with no status is there; a dropped one only with its score", () => {
    const feedback = [{ id: "tt1", value: "up" as const, rating: 7, type: "series" as const, name: "Scored", at: 3 }];
    const simkl = [entry("tt2", { status: "dropped", rating: 2, lastWatchedAt: 2 }), entry("tt3", { status: "dropped", lastWatchedAt: 1 })];
    expect(pageTitles(simkl, { ...own, feedback }, []).map((t) => [t.id, t.score])).toEqual([["tt1", 7], ["tt2", 2]]);
  });

  test("“I didn’t watch this” takes a title off", () => {
    expect(pageTitles([entry("tt1"), entry("tt2")], { ...own, unwatched: [["tt1", now + 1]] }, []).map((t) => t.id)).toEqual(["tt2"]);
  });

  test("links are made from names", () => {
    expect(["Kausthubh N.", "Zoë", "  ", "साहिर"].map(handleFrom)).toEqual(["kausthubh-n", "zoe", "profile", "profile"]);
  });
});

describe("what a page leads with", () => {
  const scored = (id: string, score?: number, name = id) => ({ id, type: "movie" as const, name, score });
  const titles = [scored("a", 8), scored("b", 10), scored("c", 9), scored("d", 10), scored("e", 8), scored("f", 4), scored("g", 1), scored("h"), scored("i", 5)];

  test("fills itself in: the best four, the rest worth recommending, and what scored low", () => {
    expect(showcase(titles)).toEqual({ top: ["b", "d", "c", "a"], recommends: [{ id: "e" }], misses: ["g", "f"] });
    expect(showcase(titles, { top: ["h"] }).recommends.map((r) => r.id)).toEqual(["b", "d", "c", "a", "e"]);
  });

  test("a chosen title that left the page, as a private play makes it, leaves here too", () => {
    const chosen = { top: ["b", "secret"], recommends: [{ id: "secret", note: "Shh" }, { id: "h" }], misses: ["secret"] };
    expect(showcase(titles, chosen)).toEqual({ top: ["b"], recommends: [{ id: "h" }], misses: [] });
  });

  test("credits name who keeps turning up, counting a series once", () => {
    const liked = [scored("1", 9, "Dune"), scored("2", 9, "Arrival"), scored("3", 9, "Show Season 1"), scored("4", 9, "Show Season 2"), scored("5", 9, "Heat")];
    const facts = new Map([
      ["1", { genres: ["Sci-Fi"], cast: ["Zendaya"], director: ["Villeneuve"] }], ["2", { genres: ["Sci-Fi"], cast: ["Amy Adams"], director: ["Villeneuve"] }],
      ["3", { genres: ["Sci-Fi"], cast: ["Lead"], director: [] }], ["4", { genres: ["Sci-Fi"], cast: ["Lead"], director: [] }], ["5", { genres: ["Crime"], cast: ["Zendaya"], director: ["Mann"] }],
    ]);
    expect(creditsFrom(liked, facts)).toEqual({ genres: ["Sci-Fi"], cast: ["Zendaya"], directors: ["Villeneuve"] });
  });

  test("a preview can't be broken out of by a name or a line", () => {
    const html = linkPreview({ name: '"><script>', showcase: { bio: "<b>'&", top: [], recommends: [], misses: [] } });
    expect(html).not.toContain("<script>");
    expect(html).toContain('content="&quot;&gt;&lt;script&gt; on Krida"');
    expect(html).toContain('content="&lt;b&gt;&#39;&amp;"');
  });
});

describe("comparing scores", () => {
  const titles = [1, 2, 3, 4, 5, 6].map((n) => ({ id: n === 6 ? "kitsu:6" : `tt${n}`, type: n === 5 ? "series" as const : "movie" as const, name: `T${n}`, score: n === 6 ? undefined : n + 4 }));
  const mine = (id: string) => ({ tt1: 5, tt2: 7, tt3: 2, tt4: 8, tt5: 5 })[id];

  test("counts, average and how often you agree", () => {
    expect(summarize(titles, mine)).toEqual({
      counts: { movie: 4, show: 1, anime: 1 }, hist: [0, 0, 0, 0, 1, 1, 1, 1, 1, 0], scored: 5, average: 7, both: 5, agree: 3, comparable: true,
    });
    expect(summarize(titles)).toMatchObject({ both: 0, agree: 0, comparable: false });
  });

  test("“Where you differ” puts the widest gap first and leaves out what only one of you scored", () => {
    expect(arrange(titles, "all", "apart", mine).map((t) => t.id)).toEqual(["tt3", "tt5", "tt2", "tt1", "tt4"]);
    expect(arrange(titles, "movie", "score").map((t) => t.id)).toEqual(["tt4", "tt3", "tt2", "tt1"]);
  });
});
