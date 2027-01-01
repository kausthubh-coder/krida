import { useEffect, useState, type ReactNode } from "react";
import { useLocation } from "react-router";
import { StarIcon } from "@phosphor-icons/react";

/** Poster grids in the Library and on profiles: two on phones, then posters at least as wide as Home's, as many as fit beside the side list. */
export const POSTER_GRID = "grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-posters";

/** A score on a poster. `whose` is for screen readers: yours, unless it's on someone else's page. */
export function ScoreBadge({ score, whose = "Your score" }: { score: number; whose?: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-caption font-medium text-fg tabular-nums">
      <StarIcon weight="fill" className="text-accent" aria-hidden />
      <span className="sr-only">{whose}: </span>{score}
    </span>
  );
}

// How far each list had grown, per history entry, so Back finds the page as tall as it was left.
const grown = new Map<string, number>();

/**
 * How many of `total` to render: `step` more whenever the end comes within a screen. A fresh observer per step
 * reports where the end is after it lands, so a tall window keeps filling and a short one waits for scrolling.
 * `id` tells apart the lists on one page.
 */
export function useGrowing(total: number, step: number, id: string) {
  const memory = `${useLocation().key}:${id}`;
  const [shown, setShown] = useState(() => grown.get(memory) ?? step);
  useEffect(() => { grown.set(memory, shown); }, [memory, shown]);
  const [end, setEnd] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!end || shown >= total || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      setShown((n) => n + step);
    }, { rootMargin: "100% 0px" });
    observer.observe(end);
    return () => observer.disconnect();
  }, [end, shown, total, step]);
  const sentinel = shown < total ? <div ref={setEnd} aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-px" /> : null;
  return { shown, sentinel };
}

/** A long list that renders as you scroll, so a library of hundreds stays quick to open. */
export function Growing<T>({ id, items, render, className, step = 60 }: {
  id: string; items: T[]; render: (i: T) => ReactNode; className: string; step?: number;
}) {
  const { shown, sentinel } = useGrowing(items.length, step, id);
  return <div className="relative"><ul className={className}>{items.slice(0, shown).map(render)}</ul>{sentinel}</div>;
}

/** Placeholders in the final shapes, so nothing jumps when the titles land. */
export function PosterSkeletons({ count = 12 }: { count?: number }) {
  return <ul aria-hidden className={POSTER_GRID}>{Array.from({ length: count }, (_, i) => (
    <li key={i} className="flex flex-col gap-2"><div className="skeleton aspect-2/3 rounded-card" /><div className="skeleton h-3.5 w-3/4 rounded-full" /><div className="skeleton h-3 w-1/3 rounded-full" /></li>
  ))}</ul>;
}
