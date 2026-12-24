/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { sha256 } from "../convex/lib/auth";
import schema from "../convex/schema";
import type { AskedTitle } from "../src/data/asks";
import { askState, withAsks } from "../src/features/home/asks";

const modules = import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]);
const now = Date.parse("2026-12-24T20:00:00Z");
const whiplash = { id: "tt2582802", type: "movie" as const, name: "Whiplash", year: "2014" };
const media = { type: "movie" as const, imdbId: whiplash.id, videoId: whiplash.id, name: whiplash.name };

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(now); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

async function friends() {
  const t = convexTest(schema, modules);
  const profile = (name: string, token: string, extra: { expiresAt?: number; sharedViewer?: "family"; account?: string } = {}) =>
    t.run(async (ctx) => {
      const id = await ctx.db.insert("profiles", { name, hue: 145, passwordHash: "unused", salt: "unused", order: 0,
        failedAttempts: 0, prefs: { audioLang: "en", sounds: false }, ...extra });
      await ctx.db.insert("sessions", { profileId: id, tokenHash: await sha256(token), createdAt: now });
      return id;
    });
  const one = await profile("Kausthubh", "one");
  const two = await profile("Sahir", "two");
  const set = (token: string, withId: Id<"profiles">, state: "in" | "no" | "clear", item: { id: string; type: "movie"; name: string; year?: string } = whiplash) =>
    t.mutation(api.asks.set, { token, item, withIds: [withId], state });
  /** Where a profile sees the two of them with each title. */
  const sees = async (token: string, friend: Id<"profiles">) =>
    (await t.query(api.asks.mine, { token })).find((a) => a.friend._id === friend)!.titles.map(({ id, me, them }) => ({ id, me, them }));
  const finish = (token: string) => t.mutation(api.progress.save, { token, media, position: 5900, duration: 6000, final: true });
  return { t, one, two, profile, set, sees, finish };
}
const id = whiplash.id;

describe("asking a friend", () => {
  test("the friend sees it, both are in once they answer, and taking it back empties the asker's side", async () => {
    const { t, one, two, set, sees } = await friends();
    await set("one", two, "in");
    expect(await t.query(api.asks.mine, { token: "two" })).toEqual([{
      friend: { _id: one, name: "Kausthubh", hue: 145, temporary: false }, titles: [{ ...whiplash, me: null, them: true, at: now }],
    }]);
    expect(await sees("one", two)).toEqual([{ id, me: "in", them: false }]);
    await set("two", one, "in");
    expect(await sees("one", two)).toEqual([{ id, me: "in", them: true }]);
    expect(await sees("two", one)).toEqual([{ id, me: "in", them: true }]);
    await set("two", one, "clear");
    await set("one", two, "clear");
    expect(await sees("one", two)).toEqual([]);
  });

  test("a no isn't visible to the asker", async () => {
    const { t, one, two, set, sees } = await friends();
    await set("one", two, "in");
    const before = await t.query(api.asks.mine, { token: "one" });
    vi.setSystemTime(now + 60_000);
    await set("two", one, "no");
    expect(await t.query(api.asks.mine, { token: "one" })).toEqual(before);
    expect(await sees("two", one)).toEqual([{ id, me: "no", them: true }]);
  });

  test("a guest, a shared viewer, a stranger and yourself are refused", async () => {
    const { t, one, two, profile, set } = await friends();
    const guest = await profile("Guest", "guest", { expiresAt: now + 60_000 });
    const shared = await profile("Family", "shared", { sharedViewer: "family" });
    const stranger = await t.run(async (ctx) => {
      const primary = await ctx.db.insert("profiles", { name: "Stranger", hue: 1, passwordHash: "unused", salt: "unused", order: 0, failedAttempts: 0, prefs: { audioLang: "en", sounds: false } });
      const account = await ctx.db.insert("accounts", { email: "s@example.test", primary, friends: [], passwordHash: "unused", salt: "unused", failedAttempts: 0 });
      await ctx.db.patch(primary, { account });
      return primary;
    });
    await expect(set("guest", two, "in")).rejects.toThrow(/Guests can only watch/);
    await expect(set("shared", two, "in")).rejects.toThrow(/can't ask friends/);
    for (const who of [guest, shared, stranger, one]) await expect(set("one", who, "in")).rejects.toThrow(/Ask a friend/);
    expect(await t.query(api.asks.mine, { token: "guest" })).toEqual([]);
    expect(await t.query(api.asks.mine, { token: "shared" })).toEqual([]);
    expect((await t.query(api.asks.mine, { token: "one" })).map((a) => a.friend.name)).toEqual(["Sahir"]);
  });

  test("the 41st title is refused, and only the newest 20 noes are kept", async () => {
    const { t, one, two, set } = await friends();
    const film = (n: number) => ({ id: `tt${1000000 + n}`, type: "movie" as const, name: `Film ${n}` });
    for (let n = 0; n < 40; n++) await set("one", two, "in", film(n));
    await expect(set("one", two, "in", film(40))).rejects.toThrow(/You have 40 titles waiting/);
    await set("one", two, "in", film(0));
    for (let n = 0; n < 21; n++) { vi.setSystemTime(now + n); await set("two", one, "no", film(n)); }
    const count = (state: string) => t.run(async (ctx) => (await ctx.db.query("asks").collect()).filter((r) => r.state === state).length);
    expect(await count("in")).toBe(40);
    expect(await count("no")).toBe(20);
  });
});

describe("once it's watched", () => {
  test("finishing a film clears it for both", async () => {
    const { t, one, two, set, finish } = await friends();
    await set("one", two, "in");
    await set("two", one, "in");
    await finish("two");
    expect(await t.run((ctx) => ctx.db.query("asks").collect())).toEqual([]);
  });

  test("marking it watched clears it too", async () => {
    const { t, two, set } = await friends();
    await set("one", two, "in");
    await t.mutation(api.library.setStatus, { token: "two", item: whiplash, state: "completed" });
    expect(await t.run((ctx) => ctx.db.query("asks").collect())).toEqual([]);
  });

  test.each(["unanswered", "both in"])("finishing it in Private mode leaves the asker's view as it was (%s)", async (how) => {
    const { t, one, two, set, sees, finish } = await friends();
    await set("one", two, "in");
    if (how === "both in") await set("two", one, "in");
    await t.mutation(api.profiles.update, { token: "two", prefsPatch: { private: true } });
    const before = await t.query(api.asks.mine, { token: "one" });
    vi.setSystemTime(now + 60_000);
    await finish("two");
    expect(await t.query(api.asks.mine, { token: "one" })).toEqual(before);
    expect(await sees("two", one)).toEqual([{ id, me: how === "both in" ? "in" : "no", them: true }]);
  });

  test("removing a profile leaves no rows", async () => {
    const { t, one, two, set } = await friends();
    await set("one", two, "in");
    await set("two", one, "in");
    await t.mutation(internal.profiles.remove, { name: "Sahir" });
    expect(await t.run((ctx) => ctx.db.query("asks").collect())).toEqual([]);
  });
});

describe("the row", () => {
  const pick = (id: string) => ({ id, type: "movie" as const, name: id, genres: ["Drama"], background: `${id}.jpg` });
  const title = (id: string, me: AskedTitle["me"], them: boolean, at: number): AskedTitle => ({ id, type: "movie", name: id, me, them, at });
  const show = (items: ReturnType<typeof pick>[], titles: AskedTitle[], seen: string[] = []) =>
    withAsks(items, titles, (id) => seen.includes(id)).map((c) => `${c.item.id} ${c.state}`);

  test("where the two of you stand", () => {
    expect(askState({ me: "in", them: true })).toBe("both");
    expect(askState({ me: null, them: true })).toBe("waitingForYou");
    expect(askState({ me: "in", them: false })).toBe("waitingForThem");
    expect(askState({ me: "no", them: true })).toBe("none");
    expect(askState({ me: "no", them: false })).toBe("none");
    expect(askState({ me: null, them: false })).toBe("none");
  });

  test("no asks: the picks as they are", () => {
    const items = [pick("a"), pick("b")];
    expect(withAsks(items, [], () => false)).toEqual(items.map((item) => ({ item, state: "none" })));
  });

  test("both in, then waiting for you, then for them, each newest first, then the picks", () => {
    expect(show([pick("p"), pick("q")], [title("them", "in", false, 9), title("you1", null, true, 1), title("both", "in", true, 0), title("you2", null, true, 2)]))
      .toEqual(["both both", "you2 waitingForYou", "you1 waitingForYou", "them waitingForThem", "p none", "q none"]);
  });

  test("a pick that's asked for shows once, with its artwork", () => {
    expect(withAsks([pick("a"), pick("b")], [title("b", "in", false, 1)], () => false))
      .toEqual([{ item: pick("b"), state: "waitingForThem" }, { item: pick("a"), state: "none" }]);
  });

  test("a no and a title you've seen are left out, picks included", () => {
    expect(show([pick("a"), pick("b"), pick("c")], [title("a", "no", true, 1), title("b", null, true, 1)], ["b"])).toEqual(["c none"]);
  });

  test("with no picks, only what's asked for", () => {
    expect(show([], [title("a", null, true, 1)])).toEqual(["a waitingForYou"]);
  });
});
