import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { sha256 } from "../convex/lib/auth";
import schema from "../convex/schema";
import { findById } from "../scripts/picks/find";
import { folderFor, historyFor, historyLines, householdOf, interestLines, outcomeOf, usesPrivatePlays, type HistoryLine, type Interest, type Profile, type Tables } from "../scripts/picks/people";
import { validate, type Facts, type Pick } from "../scripts/picks/validate";
import { tasteOf } from "../shared/taste";

const NOW = Date.UTC(2026, 10, 1);
const empty: Tables = { tracked: [], viewing: [], library: [], feedback: [], progress: [], unwatched: [] };

const play = (imdbId: string, over: Partial<Tables["progress"][number]> = {}): Tables["progress"][number] => ({
  profileId: "a", media: { type: "movie", imdbId, name: imdbId }, position: 50, duration: 100, finished: false, updatedAt: NOW, ...over,
});

describe("what the taste repo holds", () => {
  test("merges a title's Simkl row, status, plays and score into one line, under the id Simkl tracks it by", () => {
    const tables: Tables = {
      ...empty,
      tracked: [{ profileId: "a", id: "kitsu:1", imdb: "tt1", type: "series", name: "Frieren", year: "2023", status: "watching", rating: 8, watchedEpisodes: 10, totalEpisodes: 28, lastWatchedAt: NOW - 2000 }],
      viewing: [{ profileId: "a", id: "kitsu:1", type: "series", name: "Frieren", state: "completed", at: NOW - 1000 }],
      progress: [play("tt1", { media: { type: "series", imdbId: "tt1", name: "Frieren" }, position: 25, finished: true, updatedAt: NOW })],
      feedback: [{ profileId: "a", id: "kitsu:1", type: "series", name: "Frieren", value: null, rating: 10, at: NOW - 500 }],
    };
    expect(historyLines(tables, "a")).toEqual([{
      id: "kitsu:1", imdb: "tt1", name: "Frieren", year: "2023", type: "series", state: "completed", score: 10,
      episodes: "10/28", plays: { finished: true, watched: 0.25 }, last: "2026-11-01",
    }]);
  });

  test("leaves out private plays, other profiles and titles marked as not watched", () => {
    const tables: Tables = {
      ...empty,
      progress: [
        play("ttprivate", { private: true }),
        play("ttsomeone", { profileId: "b" }),
        play("ttunwatched", { updatedAt: NOW - 5000 }),
        play("ttkept"),
      ],
      unwatched: [{ profileId: "a", id: "ttunwatched", at: NOW - 1000 }],
    };
    expect(historyLines(tables, "a")).toEqual([
      { id: "ttkept", name: "ttkept", type: "movie", plays: { finished: false, watched: 0.5 }, last: "2026-11-01" },
    ]);
  });

  test("copies only named fields, so a sync error or token on a row never reaches the repo", () => {
    const row = { profileId: "a", id: "tt1", type: "movie", name: "Heat", status: "completed", syncError: "secret", accessToken: "secret" } as Tables["tracked"][number];
    expect(JSON.stringify(historyLines({ ...empty, tracked: [row] }, "a"))).toBe(JSON.stringify([{ id: "tt1", name: "Heat", type: "movie", state: "completed" }]));
  });

  test("a cleared score takes the imported one away", () => {
    const tables: Tables = {
      ...empty,
      tracked: [{ profileId: "a", id: "tt1", type: "movie", name: "Heat", status: "completed", rating: 9 }],
      feedback: [{ profileId: "a", id: "tt1", type: "movie", name: "Heat", value: null, rating: null, at: NOW }],
    };
    expect(historyLines(tables, "a")).toEqual([{ id: "tt1", name: "Heat", type: "movie", state: "completed" }]);
  });

  test("a private play still counts as seen, so it can't be picked", () => {
    const taste = tasteOf(historyFor({ ...empty, progress: [play("ttprivate", { private: true })] }, "a"), NOW);
    expect(taste.exclude).toEqual(["ttprivate"]);
  });
});

describe("a shared viewer, which is private from the start", () => {
  const family = { _id: "a", name: "Changal", account: "home", sharedViewer: "family" as const };
  const plays = [play("ttprivate", { private: true })];

  test("its plays reach its own list", () => {
    expect(historyLines({ ...empty, progress: plays }, "a", usesPrivatePlays(family))).toEqual([
      { id: "ttprivate", name: "ttprivate", type: "movie", plays: { finished: false, watched: 0.5 }, last: "2026-11-01" },
    ]);
  });

  test("a person who turned Private mode on still keeps those plays out", () => {
    expect(historyLines({ ...empty, progress: plays }, "a", usesPrivatePlays({ _id: "a", name: "Mum", account: "home" }))).toEqual([]);
  });
});

describe("what someone looked for", () => {
  const row = (over: Partial<Interest>): Interest => ({ profileId: "a", kind: "opened", key: "tt9", name: "Dune", type: "movie", times: 1, at: NOW, ...over });

  test("lists searches and opened titles newest first, without other people's or what's already in the history", () => {
    const lines: HistoryLine[] = [{ id: "kitsu:1", imdb: "tt1", name: "Frieren", type: "series" }];
    expect(interestLines([
      row({ at: NOW - 3 * 86_400_000, times: 4 }),
      row({ kind: "searched", key: "telugu comedy", name: "telugu comedy", type: undefined }),
      row({ key: "tt1", name: "Frieren" }),
      row({ key: "tt8", profileId: "b" }),
    ], "a", lines)).toEqual([
      { searched: "telugu comedy", times: 1, last: "2026-11-01" },
      { opened: "Dune", id: "tt9", type: "movie", times: 4, last: "2026-10-29" },
    ]);
  });
});

describe("who gets lists", () => {
  const profile = (_id: string, name: string, over: Partial<Profile> = {}): Profile => ({ _id, name, account: "home", ...over });
  const me = profile("me", "Kausthubh");

  test("every profile in the owner's account, but no guest, no expired profile and nobody already named", () => {
    const profiles = [
      me,
      profile("sahir", "Sahir"),
      profile("mum", "Mum"),
      profile("family", "Changal", { sharedViewer: "family" }),
      profile("guest", "Guest", { sharedViewer: "guest" }),
      profile("gone", "Visitor", { expiresAt: NOW }),
      profile("theirs", "Sister", { account: "sahirs-home" }),
      profile("old", "Before accounts", { account: undefined }),
    ];
    expect(householdOf(profiles, me, ["me", "sahir"]).map((p) => p.name)).toEqual(["Mum", "Changal"]);
  });

  test("a name becomes a safe folder that nobody else has", () => {
    expect(folderFor(profile("abcdef123456", "Mum & Dad"), [])).toBe("mum-dad");
    expect(folderFor(profile("abcdef123456", "../../runs"), [])).toBe("runs");
    expect(folderFor(profile("abcdef123456", "అమ్మ"), [])).toBe("అమ్మ");
    expect(folderFor(profile("abcdef123456", "🍿"), [])).toBe("profile-123456");
    expect(folderFor(profile("abcdef123456", "Sahir"), ["kausthubh", "sahir"])).toBe("sahir-123456");
  });
});

describe("what stands between Claude and Home", () => {
  const pick = (id: string, name: string, reason = "Your kind of slow burn"): Pick => ({ id, type: "movie", name, reason });
  const facts = new Map<string, Facts | null>([
    ["tt1", { name: "Heat", year: "1995", imdb: 8.3 }],
    ["tt2", { name: "Collateral", year: "2004", imdb: 7.5 }],
    ["tt3", { name: "Morbius", year: "2022", imdb: 5.2 }],
    ["tt4", { name: "Dune", year: "2021", imdb: 8.0 }],
    ["tt5", { name: "Dune: Part Two", year: "2024", imdb: 8.5 }],
    ["tt6", { name: "Amélie", year: "2001" }],
    ["tt7", null],
  ]);
  const rules = (over: Partial<Parameters<typeof validate>[2]> = {}) => ({ exclude: new Set<string>(), seenFranchises: new Set<string>(), size: 24, ...over });

  test("drops each kind of bad pick and says why", () => {
    const out = validate([
      pick("tt7", "Made up"),
      pick("tt1", "The Godfather"),
      pick("tt2", "Collateral"),
      pick("tt3", "Morbius"),
      pick("tt4", "Dune"),
      pick("tt5", "Dune: Part Two"),
    ], facts, rules({ exclude: new Set(["tt2"]) }));
    expect(out.kept.map((p) => p.name)).toEqual(["Dune"]);
    expect(out.dropped).toEqual([
      { id: "tt7", name: "Made up", why: "TMDB doesn't know this id" },
      { id: "tt1", name: "The Godfather", why: "The id is Heat" },
      { id: "tt2", name: "Collateral", why: "Already seen, saved or dropped" },
      { id: "tt3", name: "Morbius", why: "IMDb 5.2 is under 6.5" },
      { id: "tt5", name: "Dune: Part Two", why: "Franchise already seen or in this list" },
    ]);
  });

  test("skips a franchise the person has already watched", () => {
    expect(validate([pick("tt4", "Dune")], facts, rules({ seenFranchises: new Set(["dune"]) })).kept).toEqual([]);
  });

  test("keeps Claude's order, stops at the list's size, and takes TMDB's name and year", () => {
    const out = validate([pick("tt1", "HEAT!"), pick("tt6", "Amelie"), pick("tt2", "Collateral")], facts, rules({ size: 2 }));
    expect(out.kept).toEqual([
      { id: "tt1", type: "movie", name: "Heat", year: "1995", reason: "Your kind of slow burn" },
      { id: "tt6", type: "movie", name: "Amélie", year: "2001", reason: "Your kind of slow burn" },
    ]);
  });

  test("rewords a reason the hero would misread", () => {
    expect(validate([pick("tt1", "Heat", "Like Collateral, but slower")], facts, rules()).kept[0]?.reason).toBe("Similar to Collateral, but slower");
  });
});

describe("asking TMDB about a picked id", () => {
  const answer = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  const noWait = async () => {};
  const heat = { id: 949, title: "Heat" };

  beforeEach(() => vi.stubEnv("TMDB_API_KEY", "test"));
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test("a failed request is tried again, not read as an unknown title", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi.fn().mockRejectedValueOnce(new TypeError("fetch failed")).mockResolvedValueOnce(answer({ movie_results: [heat], tv_results: [] }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await findById("tt0113277", noWait)).toEqual({ movie: heat, series: undefined });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("a request that keeps failing stops the run instead of dropping the pick", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    await expect(findById("tt0113277", noWait)).rejects.toThrow("TMDB didn't answer for tt0113277 after 4 tries: fetch failed");
  });

  test("only TMDB saying it has nothing makes a title unknown", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(answer({ movie_results: [], tv_results: [] })));
    expect(await findById("tt9999999", noWait)).toBe(null);
  });
});

describe("Claude's lists on Home", () => {
  const modules = import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]);
  const NOW_MS = Date.UTC(2026, 10, 1);
  const rec = (id: string, reason?: string) => ({ id, type: "movie" as const, name: id, genres: [], reason });
  const list = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => rec(`${prefix}${i}`, `why ${i}`));
  const taste = (exclude: string[] = []) => ({ seeds: [], exclude, disliked: [], seenFranchises: [] });
  const built = [
    { kind: "taste" as const, title: "Taste", genres: ["Drama"], items: [] },
    { kind: "picks" as const, title: "Top picks for you", items: list("algo", 8) },
    { kind: "because" as const, title: "Because you watched Heat", items: [rec("claude0"), rec("algo9"), rec("algo10"), rec("algo11"), rec("algo12")] },
    { kind: "together" as const, title: "For you and Sahir", items: list("two", 8) },
  ];

  async function world() {
    const t = convexTest(schema, modules);
    const ids = await t.run(async (ctx) => {
      const add = async (name: string, token: string, order: number) => {
        const id = await ctx.db.insert("profiles", { name, hue: 1, passwordHash: "x", salt: "x", order, failedAttempts: 0, prefs: { audioLang: "en", sounds: false } });
        await ctx.db.insert("sessions", { profileId: id, tokenHash: await sha256(token), createdAt: NOW_MS });
        return id;
      };
      return { me: await add("Kausthubh", "me", 0), sahir: await add("Sahir", "friend", 1) };
    });
    return { t, ...ids };
  }
  const shown = async (t: Awaited<ReturnType<typeof world>>["t"], token = "me") =>
    Object.fromEntries((await t.query(api.recs.rows, { token })).rows.map((r) => [r.key, r.items.map((i) => i.id)]));

  test("a browser's recompute keeps Claude's lists in place of the algorithm's", async () => {
    const { t, me, sahir } = await world();
    await t.mutation(internal.aiPicks.publish, { profileId: me, picks: list("claude", 7), together: { friend: sahir, items: list("both", 7) }, runAt: NOW_MS });
    await t.mutation(api.recs.save, { token: "me", rows: built, taste: taste(), digest: "a" });
    const rows = await shown(t);
    expect(rows.picks).toEqual(["claude0", "claude1", "claude2", "claude3", "claude4", "claude5", "claude6"]);
    expect(rows.together).toEqual(["both0", "both1", "both2", "both3", "both4", "both5", "both6"]);
    expect(rows["because:2"]).toEqual(["algo9", "algo10", "algo11", "algo12"]);
    const top = (await t.query(api.recs.rows, { token: "me" })).rows.find((r) => r.key === "picks");
    expect(top?.title).toBe("Top picks for you");
    expect(top?.items[0]?.reason).toBe("why 0");
  });

  test("publishing shows the lists at once and keeps the digest, so nothing recomputes for it", async () => {
    const { t, me, sahir } = await world();
    await t.mutation(api.recs.save, { token: "me", rows: built, taste: taste(["claude1"]), digest: "a", othersDigest: "o" });
    await t.mutation(internal.aiPicks.publish, { profileId: me, picks: list("claude", 7), together: { friend: sahir, items: list("both", 7) }, runAt: NOW_MS });
    const after = await t.query(api.recs.rows, { token: "me" });
    expect((await shown(t)).picks).toEqual(["claude0", "claude2", "claude3", "claude4", "claude5", "claude6"]);
    expect([after.digest, after.othersDigest]).toEqual(["a", "o"]);
  });

  test("what you've watched since leaves the list, and under 6 left the algorithm's row returns", async () => {
    const { t, me } = await world();
    await t.mutation(internal.aiPicks.publish, { profileId: me, picks: list("claude", 7), runAt: NOW_MS });
    await t.mutation(api.recs.save, { token: "me", rows: built, taste: taste(["claude0"]), digest: "a" });
    expect((await shown(t)).picks).toEqual(["claude1", "claude2", "claude3", "claude4", "claude5", "claude6"]);
    await t.mutation(api.recs.save, { token: "me", rows: built, taste: taste(["claude0", "claude1"]), digest: "b" });
    expect((await shown(t)).picks).toEqual(list("algo", 8).map((i) => i.id));
  });

  test("the shared list skips what the friend has seen too", async () => {
    const { t, me, sahir } = await world();
    await t.mutation(api.recs.save, { token: "friend", rows: [built[0]!], taste: taste(["both0"]), digest: "f" });
    await t.mutation(internal.aiPicks.publish, { profileId: me, picks: list("claude", 7), together: { friend: sahir, items: list("both", 7) }, runAt: NOW_MS });
    await t.mutation(api.recs.save, { token: "me", rows: built, taste: taste(), digest: "a" });
    expect((await shown(t)).together).toEqual(["both1", "both2", "both3", "both4", "both5", "both6"]);
  });

  test("a profile with no lists keeps the algorithm's rows", async () => {
    const { t, me, sahir } = await world();
    await t.mutation(internal.aiPicks.publish, { profileId: me, picks: list("claude", 7), together: { friend: sahir, items: list("both", 7) }, runAt: NOW_MS });
    await t.mutation(api.recs.save, { token: "friend", rows: built.map((r) => (r.kind === "together" ? { ...r, title: "For you and Kausthubh" } : r)), taste: taste(), digest: "f" });
    expect((await shown(t, "friend")).picks).toEqual(list("algo", 8).map((i) => i.id));
  });

  test("a profile with no rows yet still gets its lists, in a row of their own", async () => {
    const { t, me, sahir } = await world();
    await t.mutation(internal.aiPicks.publish, { profileId: me, picks: list("claude", 7), together: { friend: sahir, items: list("both", 7) }, runAt: NOW_MS });
    const rows = await shown(t);
    expect(rows.picks).toEqual(list("claude", 7).map((i) => i.id));
    expect(rows.together).toEqual(list("both", 7).map((i) => i.id));
  });

  test("the off switch hands the rows back to the algorithm on the next refresh", async () => {
    const { t, me } = await world();
    await t.mutation(internal.aiPicks.publish, { profileId: me, picks: list("claude", 7), runAt: NOW_MS });
    expect(await t.mutation(internal.aiPicks.clear, {})).toBe(1);
    await t.mutation(api.recs.save, { token: "me", rows: built, taste: taste(), digest: "a" });
    expect((await shown(t)).picks).toEqual(list("algo", 8).map((i) => i.id));
  });
});

describe("how past picks did", () => {
  const lines: HistoryLine[] = [
    { id: "kitsu:1", imdb: "tt1", name: "Frieren", type: "series", score: 9, state: "completed" },
    { id: "tt2", name: "Heat", type: "movie", state: "completed" },
    { id: "tt3", name: "Dune", type: "movie", plays: { finished: false, watched: 0.2 } },
    { id: "tt4", name: "Her", type: "movie", state: "plantowatch" },
    { id: "tt5", name: "Up", type: "movie", state: "dropped" },
  ];
  test("reads each pick's outcome from the history, by either id", () => {
    expect(["tt1", "tt2", "tt3", "tt4", "tt5", "tt6"].map((id) => outcomeOf(id, lines))).toEqual(["rated 9", "finished", "started", "saved", "dropped", "ignored"]);
  });
});
