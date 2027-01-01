import { v, type Infer } from "convex/values";
import { overviewFrom, type FeedbackRow, type OwnRows, type ProgressRow, type SimklRow } from "./libraryViews";
import { scoreOf } from "./ratings";
import { aliasesOf, canonicalWith } from "./titleIds";

/** A title on someone's public page. The list is newest first; when they watched isn't sent. */
export const pageTitleValidator = v.object({
  id: v.string(),
  type: v.union(v.literal("movie"), v.literal("series")),
  name: v.string(),
  poster: v.optional(v.string()),
  year: v.optional(v.string()),
  score: v.optional(v.number()),
  // In the middle of it, rather than watched.
  watching: v.optional(v.boolean()),
});
export type PageTitle = Infer<typeof pageTitleValidator>;

// One document holds the page, and Convex caps a document at 1 MB.
const MAX_TITLES = 3000;

type Play = ProgressRow & { private?: boolean; ref?: string };
type Scored = FeedbackRow & { type: "movie" | "series"; name: string; poster?: string; at: number };

/**
 * What a public page shows: what the Library calls watched and watching, and everything scored. Plan to watch, and
 * unscored titles that were dropped or put on hold, stay out.
 *
 * A title with any play made in private mode is left out whole. Those plays reach Simkl and come back as plain history,
 * so every id the title could be tracked by is left out, not just the play.
 */
export function pageTitles(simkl: SimklRow[], own: Omit<OwnRows, "feedback"> & { feedback: Scored[] }, plays: Play[]): PageTitle[] {
  const secret = new Set<string>();
  for (const p of plays) if (p.private) {
    secret.add(p.media.imdbId);
    if (p.ref) secret.add(p.ref);
  }
  const played = new Set(plays.filter((p) => p.private).map((p) => p.media.imdbId));
  for (const t of simkl) if (t.imdb && played.has(t.imdb)) secret.add(t.id);
  const shown = (id: string) => !secret.has(id);

  const tracked = simkl.filter((t) => shown(t.id));
  const feedback = own.feedback.filter((f) => shown(f.id));
  const library = overviewFrom(
    { viewing: own.viewing.filter((r) => shown(r.id)), list: own.list, feedback, unwatched: own.unwatched },
    plays.filter((p) => !p.private && shown(p.media.imdbId)), tracked, true);

  const entries = [
    ...library.watched, ...library.rewatching,
    ...library.watching.map((e) => ({ ...e, watching: true })),
    ...[...library.hold, ...library.dropped].filter((e) => e.rating !== undefined),
  ].map((e) => ({ ...e, score: e.rating }));

  // A show can be scored without a status, which the Library has no shelf for.
  const canonical = canonicalWith(aliasesOf(tracked));
  const has = new Set(entries.flatMap((e) => [e.id, canonical(e.id)]));
  const gone = new Set(own.unwatched.map(([id]) => canonical(id)));
  const extra = feedback.filter((f) => scoreOf(f) !== null && !has.has(canonical(f.id)) && !gone.has(canonical(f.id)))
    .map((f) => ({ id: f.id, type: f.type, name: f.name, poster: f.poster, year: undefined, score: scoreOf(f)!, at: f.at, watching: undefined }));

  return [...entries, ...extra].sort((a, b) => b.at - a.at).slice(0, MAX_TITLES)
    .map((e) => ({ id: e.id, type: e.type, name: e.name, poster: e.poster, year: e.year, score: e.score,
      watching: "watching" in e && e.watching ? true : undefined }));
}

/** "Kausthubh N." → "kausthubh-n": the end of a page's link. */
export function handleFrom(name: string) {
  return name.normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "profile";
}

/** The `jobs` row that says when a profile's page was last built. */
export const publicPageJob = (profileId: string) => `public page ${profileId}`;
