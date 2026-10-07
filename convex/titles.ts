import { v } from "convex/values";
import { action, internalMutation, internalQuery, type ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { BATCH, mdbBatch, type Ratings } from "./lib/mdblist";
import {
  findByImdb,
  imdbIdFor,
  mapLimit,
  tmdb,
  tmdbImage,
  yearOf,
  type TmdbItem,
  type TmdbType,
} from "./lib/tmdb";
import { trackedFor } from "./simkl";
import { ratingsValidator } from "./schema";
import { parseTags, tagsTitle, type Tags } from "./lib/tags";

/**
 * What TMDB and MDBList know about a title, cached by IMDb id: its TMDB id, every rating, and the
 * titles TMDB's audience also liked (the collaborative half of recommendations).
 */

const DAY = 24 * 60 * 60 * 1000;
const RATINGS_FRESH = 7 * DAY;
const SIMILAR_FRESH = 14 * DAY;

type Info = Doc<"titleInfo">;
type Kind = "movie" | "series";
const tmdbTypeOf = (type: Kind): TmdbType => (type === "movie" ? "movie" : "tv");
const kindOf = (t: TmdbType): Kind => (t === "movie" ? "movie" : "series");

export const get = internalQuery({
  args: { imdbIds: v.array(v.string()) },
  handler: async (ctx, { imdbIds }) => {
    const out: Info[] = [];
    for (const imdbId of imdbIds) {
      const row = await ctx.db
        .query("titleInfo")
        .withIndex("by_imdb", (q) => q.eq("imdbId", imdbId))
        .first();
      if (row) out.push(row);
    }
    return out;
  },
});

export const byTmdb = internalQuery({
  args: { items: v.array(v.object({ tmdbId: v.number(), tmdbType: v.union(v.literal("movie"), v.literal("tv")) })) },
  handler: async (ctx, { items }) => {
    const out: { tmdbId: number; tmdbType: TmdbType; imdbId: string }[] = [];
    for (const { tmdbId, tmdbType } of items) {
      const row = await ctx.db
        .query("titleInfo")
        .withIndex("by_tmdb", (q) => q.eq("tmdbType", tmdbType).eq("tmdbId", tmdbId))
        .first();
      if (row) out.push({ tmdbId, tmdbType, imdbId: row.imdbId });
    }
    return out;
  },
});

export const upsert = internalMutation({
  args: {
    rows: v.array(
      v.object({
        imdbId: v.string(),
        tmdbId: v.optional(v.number()),
        tmdbType: v.optional(v.union(v.literal("movie"), v.literal("tv"))),
        ratings: v.optional(ratingsValidator),
        certification: v.optional(v.string()),
        trailer: v.optional(v.string()),
        ratedAt: v.optional(v.number()),
        similar: v.optional(v.array(v.object({ id: v.string(), type: v.union(v.literal("movie"), v.literal("series")) }))),
        similarAt: v.optional(v.number()),
      }),
    ),
  },
  handler: async (ctx, { rows }) => {
    for (const row of rows) {
      const existing = await ctx.db
        .query("titleInfo")
        .withIndex("by_imdb", (q) => q.eq("imdbId", row.imdbId))
        .first();
      const patch = Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined));
      if (existing) await ctx.db.patch(existing._id, patch);
      else await ctx.db.insert("titleInfo", row);
    }
  },
});

// ---------------------------------------------------------------------------------------------
// Id mapping

/** IMDb ids for TMDB results (Krida plays by IMDb id), from cache or TMDB's external ids. */
export async function imdbForTmdb(ctx: ActionCtx, items: { tmdbId: number; tmdbType: TmdbType }[]) {
  const unique = [...new Map(items.map((i) => [`${i.tmdbType}:${i.tmdbId}`, i])).values()];
  const out = new Map<string, string>();
  const cached: { tmdbId: number; tmdbType: TmdbType; imdbId: string }[] = await ctx.runQuery(internal.titles.byTmdb, {
    items: unique,
  });
  for (const c of cached) out.set(`${c.tmdbType}:${c.tmdbId}`, c.imdbId);
  const missing = unique.filter((i) => !out.has(`${i.tmdbType}:${i.tmdbId}`));
  const found = await mapLimit(missing, 10, async (i) => {
    try {
      const imdbId = await imdbIdFor(i.tmdbId, i.tmdbType);
      return imdbId ? { ...i, imdbId } : null;
    } catch {
      return null;
    }
  });
  const rows = found.filter((f): f is NonNullable<typeof f> => f !== null);
  for (const r of rows) out.set(`${r.tmdbType}:${r.tmdbId}`, r.imdbId);
  if (rows.length) await ctx.runMutation(internal.titles.upsert, { rows });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Ratings

/**
 * MDBList ratings for these titles, fetching the ones that have none or stale ones a batch (one
 * request) at a time. Returns every rating it knows for them.
 */
export async function ensureRatings(ctx: ActionCtx, items: { id: string; type: Kind }[], maxBatches = 6) {
  const imdb = items.filter((i) => i.id.startsWith("tt"));
  const out = new Map<string, Ratings>();
  const known: Info[] = [];
  const ids = [...new Set(imdb.map((x) => x.id))];
  for (let i = 0; i < ids.length; i += 400)
    known.push(...(await ctx.runQuery(internal.titles.get, { imdbIds: ids.slice(i, i + 400) })));
  for (const k of known) if (k.ratings) out.set(k.imdbId, k.ratings);
  const fresh = new Set(known.filter((k) => k.ratedAt && k.ratedAt > Date.now() - RATINGS_FRESH).map((k) => k.imdbId));
  let batches = 0;
  for (const type of ["movie", "series"] as const) {
    const stale = [...new Set(imdb.filter((i) => i.type === type && !fresh.has(i.id)).map((i) => i.id))];
    for (let i = 0; i < stale.length && batches < maxBatches; i += BATCH, batches++) {
      const batch = stale.slice(i, i + BATCH);
      try {
        const titles = await mdbBatch(type, batch);
        const now = Date.now();
        const byId = new Map(titles.map((t) => [t.imdbId, t]));
        // Titles MDBList doesn't know still get a timestamp, so they aren't asked about every time.
        const rows = batch.map((imdbId) => {
          const t = byId.get(imdbId);
          if (t) out.set(imdbId, t.ratings);
          return {
            imdbId,
            ratedAt: now,
            ratings: t?.ratings ?? {},
            certification: t?.certification,
            trailer: t?.trailer,
            ...(t?.tmdbId ? { tmdbId: t.tmdbId, tmdbType: tmdbTypeOf(type) } : {}),
          };
        });
        for (let j = 0; j < rows.length; j += 100) await ctx.runMutation(internal.titles.upsert, { rows: rows.slice(j, j + 100) });
      } catch (error) {
        console.warn("mdblist batch failed", error instanceof Error ? error.message : error);
        return out;
      }
    }
  }
  return out;
}

/** Ratings for a title page. */
export const info = action({
  args: { token: v.string(), type: v.union(v.literal("movie"), v.literal("series")), id: v.string() },
  handler: async (
    ctx,
    { token, type, id },
  ): Promise<{ ratings: Ratings; certification: string | null; trailer: string | null } | null> => {
    const profileId: Id<"profiles"> | null = await ctx.runQuery(internal.profiles.validate, { token });
    if (!profileId || !id.startsWith("tt")) return null;
    await ensureRatings(ctx, [{ id, type }], 1);
    const rows: Info[] = await ctx.runQuery(internal.titles.get, { imdbIds: [id] });
    const row = rows[0];
    if (!row) return null;
    return { ratings: row.ratings ?? {}, certification: row.certification ?? null, trailer: row.trailer ?? null };
  },
});

// ---------------------------------------------------------------------------------------------
// "Fans of this also liked"

/** TMDB's recommendations for each title, as IMDb ids, best first. Cached for two weeks. */
export async function similarFor(ctx: ActionCtx, seeds: { id: string; type: Kind }[]) {
  const out = new Map<string, { id: string; type: Kind }[]>();
  const imdb = seeds.filter((s) => s.id.startsWith("tt"));
  if (imdb.length === 0) return out;
  const known: Info[] = await ctx.runQuery(internal.titles.get, { imdbIds: imdb.map((s) => s.id) });
  const byId = new Map(known.map((k) => [k.imdbId, k]));
  const stale: { id: string; type: Kind; info?: Info }[] = [];
  for (const s of imdb) {
    const k = byId.get(s.id);
    if (k?.similar && k.similarAt && k.similarAt > Date.now() - SIMILAR_FRESH) out.set(s.id, k.similar);
    else stale.push({ ...s, info: k });
  }
  await mapLimit(stale, 4, async (s) => {
    try {
      let tmdbId = s.info?.tmdbId;
      let tmdbType = s.info?.tmdbType;
      if (!tmdbId || !tmdbType) {
        const found = await findByImdb(s.id);
        if (!found) return;
        tmdbId = found.tmdbId;
        tmdbType = found.tmdbType;
      }
      const body = await tmdb<{ results: TmdbItem[] }>(`/${tmdbType}/${tmdbId}/recommendations`);
      const results = body.results.filter((r) => (r.vote_count ?? 0) >= 20).slice(0, 20);
      const t = tmdbType;
      const ids = await imdbForTmdb(ctx, results.map((r) => ({ tmdbId: r.id, tmdbType: t })));
      const similar = results
        .map((r) => ids.get(`${t}:${r.id}`))
        .filter((x): x is string => !!x)
        .map((id) => ({ id, type: kindOf(t) }));
      out.set(s.id, similar);
      await ctx.runMutation(internal.titles.upsert, {
        rows: [{ imdbId: s.id, tmdbId, tmdbType, similar, similarAt: Date.now() }],
      });
    } catch (error) {
      console.warn("tmdb recommendations failed", s.id, error instanceof Error ? error.message : error);
    }
  });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Search

export type SearchResult = {
  id: string;
  type: Kind;
  name: string;
  poster?: string;
  year?: string;
  rating?: number;
  overview?: string;
  status?: "watched" | "watching" | "saved" | "planned" | "dropped";
  progress?: number;
};

export type SearchPerson = {
  id: number;
  name: string;
  role: string;
  photo?: string;
  titles: SearchResult[];
};

const toResult = (x: TmdbItem, type: Kind, id: string): SearchResult => ({
  id,
  type,
  name: x.title ?? x.name ?? x.original_name ?? "Untitled",
  poster: tmdbImage(x.poster_path, "w342"),
  year: yearOf(x),
  rating: x.vote_count && x.vote_count >= 20 && x.vote_average ? Math.round(x.vote_average * 10) / 10 : undefined,
  overview: x.overview || undefined,
});

/** Cinemeta's search: less precise than TMDB, but it forgives typos ("intersteller"). */
async function cinemetaSearch(query: string): Promise<SearchResult[]> {
  const q = encodeURIComponent(query.toLowerCase());
  const lists = await Promise.all(
    (["movie", "series"] as const).map(async (type) => {
      try {
        const res = await fetch(`https://v3-cinemeta.strem.io/catalog/${type}/top/search=${q}.json`);
        const body = res.ok ? ((await res.json()) as { metas?: any[] }) : {};
        return (body.metas ?? [])
          .filter((m) => typeof m?.id === "string" && m.id.startsWith("tt") && typeof m.name === "string" && m.poster)
          .slice(0, 10)
          .map((m): SearchResult => ({
            id: m.id,
            type,
            name: m.name,
            poster: m.poster,
            year: typeof m.releaseInfo === "string" ? m.releaseInfo : undefined,
            rating: Number.parseFloat(m.imdbRating) || undefined,
          }));
      } catch {
        return [];
      }
    }),
  );
  const out: SearchResult[] = [];
  for (let i = 0; i < 10; i++) for (const list of lists) if (list[i]) out.push(list[i]);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Anime and genres

const KITSU = "https://anime-kitsu.strem.fun";

function kitsuResults(metas: any[]): SearchResult[] {
  return metas
    .filter((m) => typeof m?.id === "string" && m.id.startsWith("kitsu:") && typeof m.name === "string" && m.poster)
    .map((m) => ({
      id: m.id,
      type: m.type === "movie" || m.animeType === "movie" ? ("movie" as const) : ("series" as const),
      name: m.name,
      poster: m.poster,
      year: typeof m.releaseInfo === "string" ? m.releaseInfo : undefined,
      rating: Number.parseFloat(m.imdbRating) || undefined,
    }));
}

async function kitsuCatalog(path: string): Promise<SearchResult[]> {
  try {
    const res = await fetch(`${KITSU}/catalog/anime/${path}.json`);
    return res.ok ? kitsuResults(((await res.json()) as { metas?: any[] }).metas ?? []) : [];
  } catch {
    return [];
  }
}

const simplify = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** "Scary Movie" for "scary movie": a title that a tag query also names. */
const sameName = (name: string, query: string) => simplify(name).replace(/^the /, "") === simplify(query).replace(/^the /, "");

/** Anime by Kitsu id (each season its own entry, like the anime rows on Home), when the name really matches. */
async function kitsuSearch(query: string): Promise<SearchResult[]> {
  const q = simplify(query);
  const found = await kitsuCatalog(`kitsu-anime-list/search=${encodeURIComponent(query)}`);
  return found.filter((r) => simplify(r.name).includes(q)).slice(0, 18);
}

const TMDB_GENRE: Record<string, { movie?: number; tv?: number }> = {
  Action: { movie: 28, tv: 10759 },
  Adventure: { movie: 12, tv: 10759 },
  Animation: { movie: 16, tv: 16 },
  Anime: { movie: 16, tv: 16 },
  Comedy: { movie: 35, tv: 35 },
  Crime: { movie: 80, tv: 80 },
  Documentary: { movie: 99, tv: 99 },
  Drama: { movie: 18, tv: 18 },
  Family: { movie: 10751, tv: 10751 },
  Fantasy: { movie: 14, tv: 10765 },
  Horror: { movie: 27 },
  Mystery: { movie: 9648, tv: 9648 },
  Romance: { movie: 10749 },
  "Sci-Fi": { movie: 878, tv: 10765 },
  Thriller: { movie: 53 },
  War: { movie: 10752, tv: 10768 },
  Western: { movie: 37, tv: 37 },
};

/** Fewest votes a title needs: [English, any other language]. Regional cinema gets far fewer TMDB votes. */
const VOTE_FLOOR = {
  movie: { popular: [300, 10], best: [1500, 40], new: [30, 3] },
  tv: { popular: [100, 5], best: [400, 20], new: [15, 2] },
} as const;

/**
 * Popular, well-rated titles for a set of tags (TMDB discover), movies and shows alternating. Anime on
 * its own comes from Kitsu, a season per entry; with other tags it is Japanese animation on TMDB.
 */
async function discover(ctx: ActionCtx, tags: Tags): Promise<SearchResult[]> {
  const animeOnly = tags.genres.length === 1 && tags.genres[0] === "Anime" && !tags.language && !tags.years && !tags.sort;
  if (animeOnly) {
    const [popular, rated] = await Promise.all([kitsuCatalog("kitsu-anime-popular"), kitsuCatalog("kitsu-anime-rating")]);
    const seen = new Set<string>();
    return [...popular, ...rated]
      .filter((r) => {
        if (seen.has(r.id) || (tags.type && r.type !== tags.type)) return false;
        seen.add(r.id);
        return true;
      })
      .slice(0, 40);
  }
  const language = tags.language ?? (tags.genres.includes("Anime") ? "ja" : undefined);
  const regional = !!language && language !== "en";
  const sort = tags.sort ?? "popular";
  const today = new Date().toISOString().slice(0, 10);
  const recent = new Date(Date.now() - 540 * DAY).toISOString().slice(0, 10);
  // A genre TMDB has no TV id for (horror, thriller, romance) means movies only.
  const kinds = (["movie", "tv"] as const).filter(
    (t) => tags.genres.every((g) => TMDB_GENRE[g]?.[t]) && (!tags.type || kindOf(t) === tags.type),
  );
  const lists = await Promise.all(
    kinds.map(async (t) => {
      const date = t === "movie" ? "primary_release_date" : "first_air_date";
      const pages = await Promise.allSettled(
        [1, 2].map((page) =>
          tmdb<{ results: TmdbItem[] }>(`/discover/${t}`, {
            with_genres: [...new Set(tags.genres.map((g) => TMDB_GENRE[g][t]))].join(",") || undefined,
            with_original_language: language,
            sort_by: sort === "best" ? "vote_average.desc" : "popularity.desc",
            "vote_count.gte": VOTE_FLOOR[t][sort][regional ? 1 : 0],
            "vote_average.gte": sort === "best" ? 7 : sort === "new" ? undefined : 6,
            [`${date}.gte`]: tags.years ? `${tags.years.from}-01-01` : sort === "new" ? recent : undefined,
            [`${date}.lte`]: tags.years ? `${tags.years.to}-12-31` : sort === "new" ? today : undefined,
            include_adult: "false",
            page,
          }),
        ),
      );
      const answered = pages.filter((p) => p.status === "fulfilled");
      if (!answered.length) throw new Error("TMDB discovery is unavailable");
      return answered.flatMap((p) => p.value.results).filter((x) => x.poster_path).map((x) => ({ x, t }));
    }),
  );
  const mixed: { x: TmdbItem; t: TmdbType }[] = [];
  for (let i = 0; i < 40 && mixed.length < 48; i++) for (const list of lists) if (list[i]) mixed.push(list[i]);
  const map = await imdbForTmdb(ctx, mixed.map(({ x, t }) => ({ tmdbId: x.id, tmdbType: t })));
  return mixed.flatMap(({ x, t }) => {
    const id = map.get(`${t}:${x.id}`);
    return id ? [toResult(x, kindOf(t), id)] : [];
  });
}

/** A genre chip on the Search page before tags. Kept for the frontend that's live. */
export const browse = action({
  args: { token: v.string(), genre: v.string(), type: v.optional(v.union(v.literal("movie"), v.literal("series"))) },
  handler: async (ctx, { token, genre, type }): Promise<{ title: string; results: SearchResult[] }> => {
    const profileId: Id<"profiles"> | null = await ctx.runQuery(internal.profiles.validate, { token });
    if (!profileId) return { title: "", results: [] };
    const tags: Tags = { genres: [genre], type };
    const results = await discover(ctx, tags);
    const status: Record<string, { status?: SearchResult["status"]; progress?: number }> = await ctx.runQuery(
      internal.titles.statusFor,
      { profileId, ids: results.map((r) => r.id) },
    );
    return { title: tagsTitle(tags), results: results.map((r) => ({ ...r, ...status[r.id] })) };
  },
});

// ---------------------------------------------------------------------------------------------

type SearchOut = {
  results: SearchResult[];
  person: SearchPerson | null;
  anime: SearchResult[];
  /** What a tag query ("telugu comedy") found. Named before tags, when it was one genre. */
  genre: { title: string; results: SearchResult[] } | null;
  tags?: Tags | null;
};

/**
 * Search through TMDB: it ranks by relevance and popularity and finds people, so "nolan" brings up
 * his films; Cinemeta catches typos; Kitsu adds anime seasons; a query made of tags ("telugu
 * comedy", "90s horror movies") browses them, and then only titles named like it come along. Each result says where you stand with it (watched, on your list…).
 */
export const search = action({
  args: { token: v.string(), q: v.string() },
  handler: async (ctx, { token, q }): Promise<SearchOut> => {
    const empty: SearchOut = { results: [], person: null, anime: [], genre: null };
    const profileId: Id<"profiles"> | null = await ctx.runQuery(internal.profiles.validate, { token });
    if (!profileId) return empty;
    const query = q.trim().slice(0, 100);
    if (query.length < 2) return empty;
    const tags = parseTags(query);

    const [pages, fuzzy, anime, genreResults] = await Promise.all([
      Promise.all(
        [1, 2].map((page) =>
          tmdb<{ results: TmdbItem[] }>("/search/multi", { query, include_adult: "false", page }).catch(() => ({
            results: [] as TmdbItem[],
          })),
        ),
      ),
      cinemetaSearch(query),
      tags ? Promise.resolve([]) : kitsuSearch(query),
      tags ? discover(ctx, tags) : Promise.resolve([]),
    ]);
    const all = pages.flatMap((p) => p.results);
    const titles = all.filter(
      (x) =>
        (x.media_type === "movie" || x.media_type === "tv") &&
        x.poster_path &&
        ((x.vote_count ?? 0) >= 10 || (x.popularity ?? 0) >= 8) &&
        (!tags || sameName(x.title ?? x.name ?? "", query)),
    );

    // A person among the first few hits, and well known: show what they're known for.
    let person: SearchPerson | null = null;
    const top = tags ? undefined : all.slice(0, 4).find((x) => x.media_type === "person" && (x.popularity ?? 0) >= 2 && x.profile_path);
    let credits: { item: TmdbItem; tmdbType: TmdbType }[] = [];
    if (top) {
      try {
        const body = await tmdb<{ cast: TmdbItem[]; crew: TmdbItem[] }>(`/person/${top.id}/combined_credits`);
        const directing = top.known_for_department === "Directing" || top.known_for_department === "Writing";
        const pool = directing
          ? body.crew.filter((c) => c.job === "Director" || c.job === "Screenplay" || c.job === "Writer" || c.job === "Creator")
          : body.cast.filter((c) => (c.order ?? 99) < 6 && !(c.media_type === "tv" && (c.episode_count ?? 99) < 3));
        const seen = new Set<string>();
        credits = pool
          .filter((c) => (c.media_type === "movie" || c.media_type === "tv") && c.poster_path && (c.vote_count ?? 0) >= 50)
          .sort((a, b) => (b.vote_count ?? 0) - (a.vote_count ?? 0))
          .filter((c) => {
            const key = `${c.media_type}:${c.id}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          })
          .slice(0, 18)
          .map((item) => ({ item, tmdbType: item.media_type as TmdbType }));
        person = {
          id: top.id,
          name: top.name ?? "",
          role: directing ? "Director" : top.known_for_department === "Acting" ? "Actor" : (top.known_for_department ?? ""),
          photo: tmdbImage(top.profile_path, "w185"),
          titles: [],
        };
      } catch {
        person = null;
      }
    }

    const ids = await imdbForTmdb(ctx, [
      ...titles.map((x) => ({ tmdbId: x.id, tmdbType: x.media_type as TmdbType })),
      ...credits.map((c) => ({ tmdbId: c.item.id, tmdbType: c.tmdbType })),
    ]);
    const map = (x: TmdbItem, t: TmdbType) => {
      const id = ids.get(`${t}:${x.id}`);
      return id ? toResult(x, kindOf(t), id) : null;
    };
    const dedupe = (list: (SearchResult | null)[]) => {
      const seen = new Set<string>();
      return list.filter((r): r is SearchResult => {
        if (!r || seen.has(r.id)) return false;
        seen.add(r.id);
        return true;
      });
    };
    // TMDB leads; Cinemeta's fuzzier matching fills in, and leads when TMDB found little (a typo).
    const fromTmdb = titles.map((x) => map(x, x.media_type as TmdbType));
    const named = tags ? fuzzy.filter((r) => sameName(r.name, query)) : fuzzy;
    const results = dedupe(fromTmdb.length >= 3 || tags ? [...fromTmdb, ...named] : [...named, ...fromTmdb]).slice(0, 36);
    if (person) person.titles = dedupe(credits.map((c) => map(c.item, c.tmdbType)));
    if (person && person.titles.length < 3) person = null;
    // Their films already have a row; the grid below shows everything else.
    const inPersonRow = new Set(person?.titles.map((t) => t.id) ?? []);
    const others = results.filter((r) => !inPersonRow.has(r.id));
    results.length = 0;
    results.push(...others);

    const status: Record<string, { status?: SearchResult["status"]; progress?: number }> = await ctx.runQuery(
      internal.titles.statusFor,
      { profileId, ids: [...results, ...(person?.titles ?? []), ...anime, ...genreResults].map((r) => r.id) },
    );
    const withStatus = (r: SearchResult) => ({ ...r, ...status[r.id] });
    return {
      results: results.map(withStatus),
      person: person ? { ...person, titles: person.titles.map(withStatus) } : null,
      // Two or more seasons or films make the anime row worth showing.
      anime: anime.length >= 2 ? anime.map(withStatus) : [],
      genre: tags && genreResults.length ? { title: tagsTitle(tags), results: genreResults.map(withStatus) } : null,
      tags,
    };
  },
});

/** Where a profile stands with each title: Krida's own history first, then its Simkl library. */
export const statusFor = internalQuery({
  args: { profileId: v.id("profiles"), ids: v.array(v.string()) },
  handler: async (ctx, { profileId, ids }) => {
    const unique = [...new Set(ids)];
    const tracked = await trackedFor(ctx, profileId, unique);
    const out: Record<string, { status?: SearchResult["status"]; progress?: number }> = {};
    for (const id of unique) {
      const progress = await ctx.db
        .query("progress")
        .withIndex("by_profile_imdb", (q) => q.eq("profileId", profileId).eq("media.imdbId", id))
        .order("desc")
        .first();
      const saved = await ctx.db
        .query("library")
        .withIndex("by_profile_imdb", (q) => q.eq("profileId", profileId).eq("imdbId", id))
        .first();
      const t = tracked.get(id);
      let status: SearchResult["status"];
      if (progress?.finished && progress.media.type === "movie") status = "watched";
      else if (progress) status = "watching";
      else if (t?.status === "completed") status = "watched";
      else if (t?.status === "watching" || t?.status === "hold") status = "watching";
      else if (t?.status === "dropped") status = "dropped";
      else if (saved) status = "saved";
      else if (t?.status === "plantowatch") status = "planned";
      const fraction =
        progress && !progress.finished && progress.media.type === "movie" ? progress.position / Math.max(1, progress.duration) : undefined;
      if (status) out[id] = { status, progress: fraction };
    }
    return out;
  },
});
