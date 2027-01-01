import type { PageTitle } from "../../../convex/lib/publicPage";

export type Kind = "movie" | "show" | "anime";
export type Sort = "recent" | "score" | "apart";
/** Your own score for a title, when someone signed in is looking. */
export type Mine = (id: string) => number | undefined;

export const kindOf = (t: Pick<PageTitle, "id" | "type">): Kind => (t.id.startsWith("kitsu:") ? "anime" : t.type === "movie" ? "movie" : "show");

// The same rule as Stats: within a point is agreeing, and fewer than five titles say nothing yet.
const AGREE = 1;
const ENOUGH = 5;

export function summarize(titles: PageTitle[], mine?: Mine) {
  const counts: Record<Kind, number> = { movie: 0, show: 0, anime: 0 };
  const hist = Array.from({ length: 10 }, () => 0);
  let total = 0, scored = 0, both = 0, agree = 0;
  for (const t of titles) {
    counts[kindOf(t)]++;
    if (t.score === undefined) continue;
    hist[Math.min(10, Math.max(1, Math.round(t.score))) - 1]++;
    total += t.score;
    scored++;
    const yours = mine?.(t.id);
    if (yours === undefined) continue;
    both++;
    if (Math.abs(yours - t.score) <= AGREE) agree++;
  }
  return { counts, hist, scored, average: scored ? Math.round((total / scored) * 10) / 10 : undefined, both, agree, comparable: both >= ENOUGH };
}

const gap = (t: PageTitle, mine: Mine) => Math.abs((t.score ?? 0) - (mine(t.id) ?? 0));

/** The grid's titles. They come newest first, and sorting keeps that order between equals. */
export function arrange(titles: PageTitle[], kind: Kind | "all", sort: Sort, mine?: Mine): PageTitle[] {
  const shown = kind === "all" ? titles : titles.filter((t) => kindOf(t) === kind);
  if (sort === "score") return [...shown].sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  if (sort === "apart" && mine)
    return shown.filter((t) => t.score !== undefined && mine(t.id) !== undefined).sort((a, b) => gap(b, mine) - gap(a, mine));
  return shown;
}
