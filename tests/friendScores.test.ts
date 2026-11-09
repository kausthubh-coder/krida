/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import schema from "../convex/schema";
import { sha256 } from "../convex/lib/auth";
import type { Doc } from "../convex/_generated/dataModel";

const modules = import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]);
const now = Date.parse("2026-11-09T20:00:00Z");
const movie = { id: "tt4550098", type: "movie" as const, name: "Nocturnal Animals" };

async function fixture() {
  const t = convexTest(schema, modules);
  const add = (name: string, token: string, extra: Partial<Doc<"profiles">> = {}) => t.run(async (ctx) => {
    const profileId = await ctx.db.insert("profiles", {
      name, hue: name === "One" ? 145 : 205, passwordHash: "unused", salt: "unused", order: name === "One" ? 0 : 1,
      failedAttempts: 0, prefs: { audioLang: "en", sounds: false }, ...extra,
    });
    await ctx.db.insert("sessions", { profileId, tokenHash: await sha256(token), createdAt: now });
    return profileId;
  });
  const one = await add("One", "one");
  const two = await add("Two", "two");
  const rate = (token: string, rating: number | null, item: { id: string; type: "movie" | "series"; name: string } = movie) =>
    t.mutation(api.ratings.save, { token, item, rating });
  const friends = (id = movie.id, token = "one") => t.query(api.ratings.friends, { token, id });
  /** What two's own page shows for the title. */
  const ownScore = async (id = movie.id) => (await t.query(api.ratings.details, { token: "two", id })).rating;
  return { t, add, one, two, rate, friends, ownScore };
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(now); vi.stubEnv("SIMKL_CLIENT_ID", "fake-client"); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("the other profile's score", () => {
  test("a score the other profile gave is theirs, with who they are", async () => {
    const { rate, friends, ownScore, two } = await fixture();
    await rate("two", 9);
    expect(await friends()).toEqual([{ _id: two, name: "Two", hue: 205, rating: 9 }]);
    expect(await ownScore()).toBe(9);
  });

  test("a title they haven't scored has no score", async () => {
    const { friends, ownScore, two } = await fixture();
    expect(await friends()).toEqual([{ _id: two, name: "Two", hue: 205, rating: null }]);
    expect(await ownScore()).toBeNull();
  });

  test("a score imported from Simkl counts until they clear it", async () => {
    const { t, two, rate, friends, ownScore } = await fixture();
    await t.run(async (ctx) => await ctx.db.insert("tracked", {
      profileId: two, source: "simkl", externalId: 1, type: "movie", id: movie.id, name: movie.name, status: "completed", rating: 7, lastWatchedAt: now - 86_400_000,
    }));
    expect((await friends())[0].rating).toBe(7);
    expect(await ownScore()).toBe(7);
    await rate("two", null);
    expect((await friends())[0].rating).toBeNull();
    expect(await ownScore()).toBeNull();
  });

  test("a changed score shows the new one, and each profile's score stays their own", async () => {
    const { t, rate, friends, ownScore } = await fixture();
    await rate("two", 9);
    await rate("two", 6);
    expect((await friends())[0].rating).toBe(6);
    expect(await ownScore()).toBe(6);
    expect((await t.query(api.ratings.details, { token: "one", id: movie.id })).rating).toBeNull();
    await rate("one", 3);
    expect((await friends())[0].rating).toBe(6);
    expect(await ownScore()).toBe(6);
    expect((await friends(movie.id, "two"))[0].rating).toBe(3);
  });

  test("an anime they scored under its Kitsu id shows on its IMDb page", async () => {
    const { t, two, rate, friends, ownScore } = await fixture();
    const imdb = "tt16341212";
    const kitsu = "kitsu:44944";
    await t.run(async (ctx) => await ctx.db.insert("tracked", {
      profileId: two, source: "simkl", externalId: 1698489, id: kitsu, imdb, type: "series", name: "Aharen-san wa Hakarenai", status: "completed",
    }));
    await rate("two", 8, { id: kitsu, type: "series", name: "Aharen-san wa Hakarenai" });
    expect((await friends(imdb))[0].rating).toBe(8);
    expect(await ownScore(imdb)).toBe(8);
  });

  test("Private mode, a temporary profile and being alone show no one", async () => {
    const { t, add, two, rate, friends } = await fixture();
    await rate("two", 9);
    await add("Guest", "guest", { expiresAt: now + 3_600_000 });
    expect((await friends()).map((f) => f.name)).toEqual(["Two"]);
    expect(await friends(movie.id, "guest")).toEqual([]);
    await t.run(async (ctx) => await ctx.db.patch(two, { prefs: { audioLang: "en", sounds: false, private: true } }));
    expect(await friends()).toEqual([]);
    await t.run(async (ctx) => await ctx.db.delete(two));
    expect(await friends()).toEqual([]);
  });

  test("a bad session is refused", async () => {
    const { friends } = await fixture();
    await expect(friends(movie.id, "nobody")).rejects.toThrow("Sign in to continue");
  });
});
