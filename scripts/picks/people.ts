import { scoreOf } from "../../convex/lib/ratings";
import { aliasesOf, canonicalWith } from "../../convex/lib/titleIds";
import { hiddenBy } from "../../convex/lib/unwatched";
import type { History } from "../../shared/taste";

/*
 * Turns a profile's tables into what the picks job needs: the history Claude reads, and the same History the browser
 * builds (src/data/rows.ts historyOf) for working out what a person has already seen. Only the fields named here are
 * copied, so sync errors, tokens and anything added to these tables later never reach the taste repo.
 */

type Kind = "movie" | "series";
type Thumb = "down" | "up" | "love" | null;

export type Tables = {
  tracked: { profileId: string; id: string; imdb?: string; type: Kind; name: string; year?: string; status: History["tracked"][number]["status"]; rating?: number; watchedEpisodes?: number; totalEpisodes?: number; lastWatchedAt?: number; addedAt?: number }[];
  viewing: { profileId: string; id: string; type: Kind; name: string; state: History["viewing"][number]["state"]; at: number }[];
  library: { profileId: string; imdbId: string; type: Kind; name: string; year?: string; addedAt: number }[];
  feedback: { profileId: string; id: string; type: Kind; name: string; value: Thumb; rating?: number | null; at: number }[];
  progress: { profileId: string; media: { type: Kind; imdbId: string; name: string }; position: number; duration: number; finished: boolean; private?: boolean; updatedAt: number }[];
  unwatched: { profileId: string; id: string; at: number }[];
};

export type Profile = { _id: string; name: string; account?: string; sharedViewer?: "family" | "guest"; expiresAt?: number };

// Titles, opened pages and searches together. One could be a slip of the remote; with two there's something to go on.
export const MIN_SIGNALS = 2;

/**
 * The family's shared viewer is created in private mode so friends don't see what it plays, and nobody chose that to
 * hide it from its own picks. On anyone else's profile a private play was a choice, and stays out of the taste repo.
 */
export const usesPrivatePlays = (profile: Profile) => profile.sharedViewer === "family";

/** A row of Convex's `interests`: a title page opened or a search made (convex/interests.ts). */
export type Interest = { profileId: string; kind: "opened" | "searched"; key: string; name: string; type?: Kind; times: number; at: number };

/** The other profiles in `owner`'s account that get lists of their own. Guests never: theirs is nobody's taste. */
export const householdOf = (profiles: Profile[], owner: Profile, named: string[]) =>
  profiles.filter((p) => p.account === owner.account && p._id !== owner._id && !named.includes(p._id) && p.sharedViewer !== "guest" && p.expiresAt === undefined);

/** A profile's folder in the taste repo. Names are typed by people, so nothing but letters and digits reaches a path. */
export function folderFor(profile: Profile, taken: string[]) {
  const plain = profile.name.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
  return plain && !taken.includes(plain) ? plain : `${plain || "profile"}-${profile._id.slice(-6)}`;
}

/** One title in `people/<name>/history.jsonl`. */
export type HistoryLine = {
  id: string;
  imdb?: string;
  name: string;
  year?: string;
  type: Kind;
  state?: History["viewing"][number]["state"];
  score?: number;
  episodes?: string;
  last?: string;
  plays?: { finished: boolean; watched: number };
};

const day = (ms: number | undefined) => (ms === undefined ? undefined : new Date(ms).toISOString().slice(0, 10));

const own = <T extends { profileId: string }>(rows: T[], profileId: string) => rows.filter((r) => r.profileId === profileId);

/** What the recommender learns from, with "I didn't watch this" taken out. Private plays count: a seen title stays seen. */
export function historyFor(tables: Tables, profileId: string): History {
  const unwatched = new Map(own(tables.unwatched, profileId).map((u) => [u.id, u.at]));
  const kept = (id: string, at: number | undefined) => !hiddenBy(unwatched, id, at);
  return {
    progress: own(tables.progress, profileId)
      .filter((p) => kept(p.media.imdbId, p.updatedAt))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 300)
      .map((p) => ({ imdbId: p.media.imdbId, type: p.media.type, position: p.position, duration: p.duration, finished: p.finished, updatedAt: p.updatedAt })),
    library: own(tables.library, profileId).map((l) => ({ imdbId: l.imdbId, type: l.type, addedAt: l.addedAt })),
    tracked: own(tables.tracked, profileId)
      .filter((r) => kept(r.id, r.status === "plantowatch" ? Infinity : r.lastWatchedAt))
      .map((r) => ({
        id: r.id, imdb: r.imdb, name: r.name, type: r.type, status: r.status, rating: r.rating,
        watchedEpisodes: r.watchedEpisodes, totalEpisodes: r.totalEpisodes, lastWatchedAt: r.lastWatchedAt, addedAt: r.addedAt,
      })),
    feedback: own(tables.feedback, profileId).map((f) => ({ id: f.id, type: f.type, score: scoreOf({ rating: f.rating, value: f.value }), at: f.at })),
    viewing: own(tables.viewing, profileId)
      .filter((r) => kept(r.id, r.state === "plantowatch" ? Infinity : r.at))
      .map((r) => ({ id: r.id, type: r.type, name: r.name, state: r.state, at: r.at })),
  };
}

/** `people/<name>/interests.jsonl`, newest first: what someone searched for, and opened without it being in their history. */
export function interestLines(interests: Interest[], profileId: string, history: HistoryLine[]) {
  const known = new Set(history.flatMap((l) => (l.imdb ? [l.id, l.imdb] : [l.id])));
  return own(interests, profileId)
    .filter((i) => i.kind === "searched" || !known.has(i.key))
    .sort((a, b) => b.at - a.at)
    .map((i) => ({ ...(i.kind === "searched" ? { searched: i.name } : { opened: i.name, id: i.key, type: i.type }), times: i.times, last: day(i.at) }));
}

/** Every title in a person's history, one line each, newest first. Titles played only in private mode are left out, unless `withPrivate`. */
export function historyLines(tables: Tables, profileId: string, withPrivate = false): HistoryLine[] {
  const unwatched = new Map(own(tables.unwatched, profileId).map((u) => [u.id, u.at]));
  const kept = (id: string, at: number | undefined) => !hiddenBy(unwatched, id, at);
  const tracked = own(tables.tracked, profileId);
  const canonical = canonicalWith(aliasesOf(tracked));
  const lines = new Map<string, HistoryLine & { at?: number }>();
  const line = (rawId: string, name: string, type: Kind) => {
    const id = canonical(rawId);
    const found = lines.get(id) ?? { id, name, type };
    lines.set(id, found);
    return found;
  };
  const later = (a: number | undefined, b: number | undefined) => (a === undefined ? b : b === undefined ? a : Math.max(a, b));

  for (const t of tracked) {
    if (!kept(t.id, t.status === "plantowatch" ? Infinity : t.lastWatchedAt)) continue;
    const l = line(t.id, t.name, t.type);
    if (t.imdb) l.imdb = t.imdb;
    if (t.year) l.year = t.year;
    l.state = t.status;
    if (t.rating !== undefined) l.score = t.rating;
    if (t.totalEpisodes || t.watchedEpisodes) l.episodes = `${t.watchedEpisodes ?? 0}/${t.totalEpisodes ?? "?"}`;
    l.at = later(l.at, t.lastWatchedAt ?? t.addedAt);
  }
  for (const v of own(tables.viewing, profileId)) {
    if (!kept(v.id, v.state === "plantowatch" ? Infinity : v.at)) continue;
    const l = line(v.id, v.name, v.type);
    l.state = v.state;
    l.at = later(l.at, v.at);
  }
  for (const b of own(tables.library, profileId)) {
    const l = line(b.imdbId, b.name, b.type);
    if (b.year && !l.year) l.year = b.year;
    l.state ??= "plantowatch";
    l.at = later(l.at, b.addedAt);
  }
  const plays = new Map<string, { at: number; finished: boolean; watched: number; name: string; type: Kind }>();
  for (const p of own(tables.progress, profileId)) {
    if ((p.private && !withPrivate) || !kept(p.media.imdbId, p.updatedAt)) continue;
    const id = canonical(p.media.imdbId);
    const seen = plays.get(id);
    const watched = Math.min(1, p.position / Math.max(1, p.duration));
    if (!seen || p.updatedAt > seen.at) plays.set(id, { at: p.updatedAt, finished: p.finished || !!seen?.finished, watched: Math.round(watched * 100) / 100, name: p.media.name, type: p.media.type });
    else if (p.finished) seen.finished = true;
  }
  for (const [id, p] of plays) {
    const l = line(id, p.name, p.type);
    l.plays = { finished: p.finished, watched: p.watched };
    l.at = later(l.at, p.at);
  }
  // A score set in Krida speaks for the title, and a cleared one takes the imported score away.
  for (const f of own(tables.feedback, profileId)) {
    const id = canonical(f.id);
    const score = scoreOf({ rating: f.rating, value: f.value });
    const l = score === null ? lines.get(id) : line(f.id, f.name, f.type);
    if (!l) continue;
    if (score === null) delete l.score;
    else {
      l.score = score;
      l.at = later(l.at, f.at);
    }
  }
  return [...lines.values()]
    .sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
    .map(({ at, ...l }) => ({ ...l, ...(at === undefined ? {} : { last: day(at) }) }));
}

/** What became of a pick, from the person's history now. */
export function outcomeOf(id: string, lines: HistoryLine[]) {
  const line = lines.find((l) => l.id === id || l.imdb === id);
  if (!line) return "ignored";
  if (line.score !== undefined) return `rated ${line.score}`;
  if (line.state === "dropped") return "dropped";
  if (line.state === "completed" || line.plays?.finished) return "finished";
  if (line.state === "plantowatch") return "saved";
  return "started";
}
