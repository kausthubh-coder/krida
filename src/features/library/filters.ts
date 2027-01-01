import { languagesLabel, yearsLabel, type Years } from "../../../shared/tags";

export type Kind = "all" | "movie" | "series";

export const titleLink = (i: { type: "movie" | "series"; id: string }) => `/title/${i.type}/${i.id}`;

/** "about 2,660 hours", from minutes. */
export function hoursLabel(minutes: number) {
  const h = minutes / 60;
  return h < 1 ? `${Math.round(minutes)} minutes` : h < 10 ? `${Math.round(h * 10) / 10} hours` : `${Math.round(h).toLocaleString()} hours`;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export const monthName = (m: number) => MONTHS[m];

export function shortDate(t: number, now = Date.now()) {
  const d = new Date(t), n = new Date(now);
  if (d.toDateString() === n.toDateString()) return "today";
  return `${MONTHS[d.getMonth()].slice(0, 3)} ${d.getDate()}${d.getFullYear() !== n.getFullYear() ? `, ${d.getFullYear()}` : ""}`;
}

/** Case- and accent-insensitive, so "pokemon" finds "Pokémon". */
const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** Without spaces or punctuation, so "spiderman" finds "Spider-Man". */
const squash = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, "");

/** One filter for every Library view and the nav's suggestions: the type chosen and what's typed. */
export function libraryFilter(kind: Kind, query: string) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return (i: { type: "movie" | "series"; name: string }) => {
    if (kind !== "all" && i.type !== kind) return false;
    const name = fold(i.name);
    return words.every((w) => name.includes(w) || (squash(w).length > 0 && squash(name).includes(squash(w))));
  };
}

/** Anime, then movies and shows that aren't anime, the same split as Stats. */
export type Format = "movie" | "series" | "anime";

export type ScoreFilter = "all" | "high" | "scored" | "unscored";

/**
 * Empty lists and unset fields mean anything. A title fits any of its types and languages, all of its genres,
 * and its year has to be in the range. `rating` is the public one; `score` is yours. `ready` keeps titles with a
 * good copy on TorBox.
 */
export type Filters = {
  formats: Format[]; genres: string[]; languages: string[]; years?: Years; rating?: number; score: ScoreFilter; ready: boolean;
};

export const NO_FILTERS: Filters = { formats: [], genres: [], languages: [], score: "all", ready: false };

export const FORMATS: { value: Format; label: string }[] = [
  { value: "movie", label: "Movies" }, { value: "series", label: "Shows" }, { value: "anime", label: "Anime" },
];

export const SCORES: { value: ScoreFilter; label: string }[] = [
  { value: "all", label: "Any score" }, { value: "high", label: "8 and up" }, { value: "scored", label: "Scored" }, { value: "unscored", label: "Not scored" },
];

// Anime opens by its Kitsu id.
const formatOf = (i: { type: "movie" | "series"; id: string }): Format => (i.id.startsWith("kitsu:") ? "anime" : i.type);

const yearOf = (i: { year?: string }) => Number.parseInt(i.year ?? "", 10);

export const activeFilters = (f: Filters) =>
  [f.formats.length > 0, f.genres.length > 0, f.languages.length > 0, !!f.years, !!f.rating, f.score !== "all", f.ready].filter(Boolean).length;

// Cinemeta, the Kitsu addon and TMDB name some genres differently; TMDB's TV genres come in pairs.
const GENRE_NAMES: Record<string, string[]> = {
  "Science Fiction": ["Sci-Fi"], "Sports": ["Sport"], "Action & Adventure": ["Action", "Adventure"],
  "Sci-Fi & Fantasy": ["Sci-Fi", "Fantasy"], "War & Politics": ["War", "Politics"],
};

/**
 * What filters know about a title beyond its Library entry: genres, languages (the original one, and English for an
 * anime dubbed in it), public rating, and the year for entries without one.
 */
export type Facts = Map<string, { genres: string[]; languages: string[]; rating?: number; year?: number }>;

/** Each title's facts, its genres under one set of names. `dubs` are the MyAnimeList ids of anime dubbed in English. */
export function factsIndex(titles: { id: string; genres: string[]; language?: string; rating?: number; year?: number; mal?: number }[], dubs?: Set<number>): Facts {
  return new Map(titles.map(({ language, mal, ...t }) => [t.id, {
    ...t,
    genres: [...new Set(t.genres.flatMap((g) => GENRE_NAMES[g] ?? [g]))],
    languages: [...new Set([...(language ? [language] : []), ...(mal && dubs?.has(mal) ? ["en"] : [])])],
  }]));
}

/** "Movies or Anime · Drama · Telugu or Hindi · 2010s · Rated 7+ · Scored 8 and up · On TorBox": what the filters keep, for the line under a collection's title. */
export const filtersLabel = (f: Filters) => [
  f.formats.map((v) => FORMATS.find((o) => o.value === v)!.label).join(" or "),
  f.genres.join(" + "),
  languagesLabel(f.languages),
  f.years && yearsLabel(f.years),
  f.rating && `Rated ${f.rating}+`,
  f.score !== "all" && (f.score === "high" ? "Scored 8 and up" : SCORES.find((o) => o.value === f.score)!.label),
  f.ready && "On TorBox",
].filter(Boolean).join(" · ");

/**
 * Facts and the titles on TorBox come separately; a title without them yet doesn't match a genre, language, rating
 * or On TorBox. Several genres all have to fit, as in Search. A copy on TorBox may be under either of an anime's ids.
 */
export function matchesFilters(f: Filters, facts?: Facts, ready?: Set<string>) {
  return (i: { type: "movie" | "series"; id: string; imdb?: string; year?: string; rating?: number }) => {
    const known = facts?.get(i.id);
    // A title scored in Krida has no year in its entry; its facts do.
    const year = yearOf(i) || (known?.year ?? Number.NaN);
    return (!f.formats.length || f.formats.includes(formatOf(i))) &&
      f.genres.every((g) => !!known?.genres.includes(g)) &&
      (!f.languages.length || !!known?.languages.some((l) => f.languages.includes(l))) &&
      (!f.years || (year >= f.years.from && year <= f.years.to)) &&
      (!f.rating || (known?.rating ?? 0) >= f.rating) &&
      (f.score === "all" || (f.score === "unscored" ? !i.rating : f.score === "scored" ? !!i.rating : (i.rating ?? 0) >= 8)) &&
      (!f.ready || (!!ready && (ready.has(i.id) || (!!i.imdb && ready.has(i.imdb)))));
  };
}

export type Sort = "recent" | "score" | "title" | "released";

export function sortBy<T extends { name: string; at: number; rating?: number; year?: string }>(items: T[], sort: Sort) {
  if (sort === "recent") return items;
  const byTitle = (a: T, b: T) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", ignorePunctuation: true });
  // Unknown years go last.
  const byReleased = (a: T, b: T) => (yearOf(b) || 0) - (yearOf(a) || 0) || byTitle(a, b);
  return [...items].sort(sort === "title" ? byTitle : sort === "released" ? byReleased : (a, b) => (b.rating ?? 0) - (a.rating ?? 0) || b.at - a.at);
}

type Shelves<T> = Record<"watching" | "rewatching" | "list" | "hold" | "dropped" | "watched", T[]>;

/** Every title once, across all of the Library's collections. */
export function allEntries<T extends { id: string }>(data: Shelves<T>) {
  const seen = new Set<string>();
  return [...data.watching, ...data.rewatching, ...data.list, ...data.hold, ...data.dropped, ...data.watched].filter((e) => !seen.has(e.id) && !!seen.add(e.id));
}
