import { v, type Infer } from "convex/values";
import type { PageTitle } from "./publicPage";
import { franchiseOf } from "./stats";

/*
 * The part of a public page its owner can make their own: a line about them, four favourites, what they'd recommend and
 * what wasn't for them. Until they choose, each fills itself in from their scores.
 */

export const BIO_MAX = 120;
export const NOTE_MAX = 100;
export const TOP_MAX = 4;
export const PICKS_MAX = 12;

export const recommendValidator = v.object({ id: v.string(), note: v.optional(v.string()) });
/** What the owner chose. A part that's missing is filled in for them. */
export const choicesFields = {
  bio: v.optional(v.string()),
  top: v.optional(v.array(v.string())),
  recommends: v.optional(v.array(recommendValidator)),
  misses: v.optional(v.array(v.string())),
};
export const showcaseValidator = v.object({
  bio: v.optional(v.string()), top: v.array(v.string()), recommends: v.array(recommendValidator), misses: v.array(v.string()),
});
export type Showcase = Infer<typeof showcaseValidator>;
export type Choices = Partial<Showcase>;

// "Really good" and up is worth recommending; "Below average" and down wasn't for them (src/ui/scoreValues.ts).
const GOOD = 8;
const BAD = 4;

/**
 * What the page leads with. Only titles on the page count, so one that was later played in private, or unwatched, goes
 * from here too, even when it was chosen by hand.
 */
export function showcase(titles: PageTitle[], chosen: Choices = {}): Showcase {
  const here = new Set(titles.map((t) => t.id));
  const good = titles.filter((t) => (t.score ?? 0) >= GOOD).sort((a, b) => b.score! - a.score!);
  const top = chosen.top?.filter((id) => here.has(id)) ?? good.slice(0, TOP_MAX).map((t) => t.id);
  return {
    bio: chosen.bio,
    top,
    recommends: chosen.recommends?.filter((r) => here.has(r.id))
      ?? good.filter((t) => !top.includes(t.id)).slice(0, PICKS_MAX).map((t) => ({ id: t.id })),
    misses: chosen.misses?.filter((id) => here.has(id))
      ?? titles.filter((t) => t.score !== undefined && t.score <= BAD).sort((a, b) => a.score! - b.score!).slice(0, PICKS_MAX).map((t) => t.id),
  };
}

export const creditsValidator = v.object({ genres: v.array(v.string()), cast: v.array(v.string()), directors: v.array(v.string()) });
export type Credits = Infer<typeof creditsValidator>;

/** Titles worth asking the facts of: the ones they liked. */
export const likedTitles = (titles: PageTitle[]) => titles.filter((t) => (t.score ?? 0) >= GOOD);

/** Who and what keeps turning up in the titles they liked. Seasons of one series count once. */
export function creditsFrom(liked: PageTitle[], facts: Map<string, { genres: string[]; cast: string[]; director: string[] }>): Credits {
  const most = (pick: (f: { genres: string[]; cast: string[]; director: string[] }) => string[], least: number) => {
    const seen = new Map<string, Set<string>>();
    for (const t of liked) for (const name of pick(facts.get(t.id) ?? { genres: [], cast: [], director: [] })) {
      const series = franchiseOf(t.name) || t.id;
      seen.set(name, (seen.get(name) ?? new Set()).add(series));
    }
    return [...seen].filter(([, in_]) => in_.size >= least).sort((a, b) => b[1].size - a[1].size).slice(0, 3).map(([name]) => name);
  };
  return { genres: most((f) => f.genres, 3), cast: most((f) => f.cast.slice(0, 4), 2), directors: most((f) => f.director, 2) };
}
