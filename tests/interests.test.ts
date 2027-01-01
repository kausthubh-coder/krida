import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { sha256 } from "../convex/lib/auth";
import schema from "../convex/schema";

const modules = import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]);
const NOW = Date.UTC(2027, 0, 1);
const DAY = 86_400_000;
const heat = { id: "tt0113277", type: "movie" as const, name: "Heat" };

async function world() {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    const add = async (token: string, over: object = {}) => {
      const id = await ctx.db.insert("profiles", { name: token, hue: 1, passwordHash: "x", salt: "x", order: 0, failedAttempts: 0, prefs: { audioLang: "en", sounds: false }, ...over });
      await ctx.db.insert("sessions", { profileId: id, tokenHash: await sha256(token), createdAt: NOW });
      return id;
    };
    const main = await add("main");
    const account = await ctx.db.insert("accounts", { primary: main, email: "home@example.test", friends: [], passwordHash: "x", salt: "x", failedAttempts: 0 });
    await ctx.db.patch(main, { account });
    const hidden = { audioLang: "en", sounds: false, private: true };
    await add("mum", { account, managed: true });
    await add("private", { account, managed: true, prefs: hidden });
    await add("family", { account, sharedViewer: "family", prefs: hidden });
    await add("guest", { account, sharedViewer: "guest", prefs: hidden });
    await add("visitor", { account, expiresAt: NOW + DAY });
  });
  const note = (token: string, what: { opened?: typeof heat; searched?: string }) => t.mutation(api.interests.note, { token, ...what });
  const kept = () => t.run(async (ctx) => {
    const names = new Map((await ctx.db.query("profiles").collect()).map((p) => [p._id, p.name]));
    return (await ctx.db.query("interests").collect()).map((i) => [names.get(i.profileId), i.kind, i.name, i.times]);
  });
  return { note, kept };
}

describe("what someone looked for", () => {
  beforeEach(() => vi.useFakeTimers({ now: NOW, toFake: ["Date"] }));
  afterEach(() => vi.useRealTimers());

  test("is kept for the account's other profiles and the family's viewer, and for nobody else", async () => {
    const { note, kept } = await world();
    for (const token of ["main", "mum", "private", "family", "guest", "visitor"]) await note(token, { opened: heat });
    expect(await kept()).toEqual([["mum", "opened", "Heat", 1], ["family", "opened", "Heat", 1]]);
  });

  test("a search typed in steps is one search, and deleting letters doesn't shorten it", async () => {
    const { note, kept } = await world();
    for (const searched of ["st", "sta", "star w", "Star  Wars", "star"]) {
      await note("mum", { searched });
      vi.advanceTimersByTime(2000);
    }
    expect(await kept()).toEqual([["mum", "searched", "Star Wars", 1]]);
  });

  test("the same search or title on another day counts again, in one row; going straight back doesn't", async () => {
    const { note, kept } = await world();
    await note("mum", { searched: "telugu comedy" });
    await note("mum", { opened: heat });
    await note("mum", { opened: heat });
    vi.advanceTimersByTime(DAY);
    await note("mum", { searched: "Telugu comedy" });
    await note("mum", { opened: heat });
    expect(await kept()).toEqual([["mum", "searched", "Telugu comedy", 2], ["mum", "opened", "Heat", 2]]);
  });

  test("is forgotten after 90 days", async () => {
    const { note, kept } = await world();
    await note("mum", { searched: "old search" });
    vi.advanceTimersByTime(91 * DAY);
    await note("mum", { opened: heat });
    expect(await kept()).toEqual([["mum", "opened", "Heat", 1]]);
  });

  test("an id that isn't a title's is ignored", async () => {
    const { note, kept } = await world();
    await note("mum", { opened: { ...heat, id: "../x" } });
    expect(await kept()).toEqual([]);
  });
});
