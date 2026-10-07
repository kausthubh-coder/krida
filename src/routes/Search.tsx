import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import { useAction, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ClockCounterClockwiseIcon, MagnifyingGlassIcon, XIcon } from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import {
  DECADES,
  decadeLabel,
  formatTags,
  GENRES,
  LANGUAGES,
  looksLikeTags,
  parseTags,
  tagsTitle,
  type Tags,
} from "../../convex/lib/tags";
import { useAuthed } from "../lib/session";
import { art, searchAll, useAsync } from "../lib/cinemeta";
import { Art, PosterCard, StatusBadge } from "../components/artwork";
import { Rail } from "../components/rail";
import { Button, cx, EmptyState, IconButton, Segmented } from "../components/ui";

const RECENT_KEY = "krida.recentSearches";
type Filter = "all" | "movie" | "series";
type Found = FunctionReturnType<typeof api.titles.search>;
type Result = Found["results"][number];

/** The chips: the genres people browse most, and the languages the two of them watch in. */
const GENRE_CHIPS = GENRES.slice(0, 14).map((g) => g.name);
const LANGUAGE_CHIPS = LANGUAGES.slice(0, 6);

function useRecent() {
  const [recent, setRecent] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    } catch {
      return [];
    }
  });
  const save = (next: string[]) => {
    setRecent(next);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  };
  return {
    recent,
    add: (q: string) => save([q, ...recent.filter((r) => r.toLowerCase() !== q.toLowerCase())].slice(0, 8)),
    clear: () => save([]),
  };
}

// Going back to a search is instant.
const cache = new Map<string, Promise<unknown>>();
function remember<T>(key: string, load: () => Promise<T>): Promise<T> {
  let hit = cache.get(key) as Promise<T> | undefined;
  if (!hit) {
    hit = load();
    cache.set(key, hit);
    hit.catch(() => cache.delete(key));
  }
  return hit;
}

/** Search through Krida's server (TMDB, Cinemeta, Kitsu); straight to Cinemeta if the server can't answer. */
function useSearch(query: string) {
  const { token } = useAuthed();
  const run = useAction(api.titles.search);
  const [attempt, setAttempt] = useState(0);
  const key = query.length >= 2 ? `search:${token}:${query.toLowerCase()}:${attempt}` : null;
  const state = useAsync<Found>(key, () =>
    remember(key!, () =>
      run({ token, q: query })
        .then((found) => {
          if (parseTags(query) && !found.tags) throw new Error("Tag search is unavailable");
          return found;
        })
        .catch(async (error: unknown) => {
          // Cinemeta searches names, so it cannot recover a language/genre discovery request.
          if (parseTags(query)) throw error;
          return {
            results: (await searchAll(query)).map((m) => ({ id: m.id, type: m.type, name: m.name, poster: m.poster, year: m.releaseInfo })),
            person: null,
            anime: [],
            genre: null,
          };
        }),
    ),
  );
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}

export function Search() {
  const [params, setParams] = useSearchParams();
  // Genre links from before tags (?genre=Comedy) read as the same tag.
  const urlQuery = params.get("q") ?? params.get("genre")?.toLowerCase() ?? "";
  const [input, setInput] = useState(urlQuery);
  const [filter, setFilter] = useState<Filter>("all");
  const inputRef = useRef<HTMLInputElement>(null);
  const { recent, add, clear } = useRecent();

  // A URL update from our own typing must keep the draft's trailing space.
  useEffect(() => setInput((draft) => draft.trim() === urlQuery ? draft : urlQuery), [urlQuery]);

  // Keep the URL in step with typing, so back and refresh land on the same results.
  useEffect(() => {
    const q = input.trim();
    const t = setTimeout(() => {
      if (q !== urlQuery) setParams(q ? { q } : {}, { replace: true });
    }, 300);
    return () => clearTimeout(t);
  }, [input, urlQuery, setParams]);

  useEffect(() => {
    if (!urlQuery) inputRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const query = urlQuery.trim();
  const tags = useMemo(() => parseTags(query), [query]);
  const found = useSearch(query);
  const results = found.data?.results;

  useEffect(() => {
    const d = found.data;
    if (query && d && (d.results.length > 0 || d.person || d.genre || d.anime.length)) add(query);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [found.data]);

  /** Chips and the Movies/Shows switch rewrite the query, so typing and tapping are one system. */
  const setQuery = (q: string) => {
    setInput(q);
    setParams(q ? { q } : {});
  };
  const typedTags = parseTags(input);
  const editTags = (edit: (t: Tags) => Tags) => setQuery(formatTags(edit(typedTags ?? { genres: [] })));

  const filtered = useMemo(() => (results ?? []).filter((m) => filter === "all" || m.type === filter), [results, filter]);
  const counts = useMemo(
    () => ({
      movie: (results ?? []).filter((m) => m.type === "movie").length,
      series: (results ?? []).filter((m) => m.type === "series").length,
    }),
    [results],
  );

  return (
    <main className="flex flex-col gap-8 px-4 pt-20 pb-16 md:px-12 md:pt-24">
      <h1 className="sr-only">Search</h1>
      <div className="flex flex-col gap-5">
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            setParams(input.trim() ? { q: input.trim() } : {}, { replace: true });
            inputRef.current?.blur();
          }}
          className={cx(
            "flex h-14 w-full max-w-3xl items-center gap-3 rounded-full bg-surface pr-2 pl-5 shadow-raised",
            // The field is focused on arrival, so its focus is a lighter fill and edge, not a gold ring.
            // The transparent outline still paints in forced-colors mode.
            "outline-2 outline-transparent focus-within:bg-raised focus-within:ring-1 focus-within:ring-white/25",
          )}
        >
          <MagnifyingGlassIcon size={20} className="shrink-0 text-fg-muted" />
          <input
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Titles, people, or tags like “telugu comedy”"
            aria-label="Search titles, people, genres and languages"
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-subhead text-fg outline-hidden placeholder:text-fg-faint"
          />
          {input && (
            <IconButton
              type="button"
              label="Clear search"
              size="sm"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
            >
              <XIcon />
            </IconButton>
          )}
        </form>

        {looksLikeTags(input) && (
          <TagPicker
            tags={typedTags}
            recent={input ? [] : recent}
            onRecent={setQuery}
            onClearRecent={clear}
            onToggleGenre={(g) =>
              editTags((t) => ({ ...t, genres: t.genres.includes(g) ? t.genres.filter((x) => x !== g) : [...t.genres, g] }))
            }
            onToggleLanguage={(code) => editTags((t) => ({ ...t, language: t.language === code ? undefined : code }))}
            onToggleDecade={(from) =>
              editTags((t) => ({ ...t, years: t.years?.from === from && t.years.to === from + 9 ? undefined : { from, to: from + 9 } }))
            }
          />
        )}
      </div>

      {query.length < 2 ? (
        <Trending />
      ) : tags ? (
        <TagResults
          tags={tags}
          found={found}
          onType={(type) => setQuery(formatTags({ ...tags, type: type === "all" ? undefined : type }))}
        />
      ) : (
        <section className="flex flex-col gap-5">
          {(results?.length ?? 0) > 0 && (
            <Segmented
              label="Filter results"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: "All", count: results!.length },
                { value: "movie", label: "Movies", count: counts.movie },
                { value: "series", label: "Shows", count: counts.series },
              ]}
            />
          )}
          {found.error ? (
            <EmptyState
              title="Search isn’t answering"
              description="Neither TMDB nor Cinemeta responded. Check your connection and try again."
              action={<Button onClick={found.retry}>Try again</Button>}
            />
          ) : found.loading || !found.data ? (
            <ResultsSkeleton />
          ) : filtered.length === 0 && !found.data.person && found.data.anime.length === 0 ? (
            <EmptyState
              title={`No results for “${query}”`}
              description={
                filter !== "all" && (results?.length ?? 0) > 0
                  ? `There are ${results!.length} results in other types.`
                  : "Check the spelling, or try fewer words."
              }
              action={filter !== "all" ? <Button onClick={() => setFilter("all")}>Show all results</Button> : undefined}
            />
          ) : (
            <Found data={found.data} filtered={filtered} filter={filter} />
          )}
        </section>
      )}
    </main>
  );
}

/**
 * Tags to tap: recent searches, genres, languages and decades. Tapping adds the word to the search,
 * so "Telugu" then "Comedy" reads "telugu comedy" in the box, exactly as if it were typed.
 */
function TagPicker({
  tags,
  recent,
  onRecent,
  onClearRecent,
  onToggleGenre,
  onToggleLanguage,
  onToggleDecade,
}: {
  tags: Tags | null;
  recent: string[];
  onRecent: (q: string) => void;
  onClearRecent: () => void;
  onToggleGenre: (genre: string) => void;
  onToggleLanguage: (code: string) => void;
  onToggleDecade: (from: number) => void;
}) {
  // A typed language without a chip ("french") still shows, selected.
  const languages =
    tags?.language && !LANGUAGE_CHIPS.some((l) => l.code === tags.language)
      ? [...LANGUAGE_CHIPS, LANGUAGES.find((l) => l.code === tags.language)!]
      : LANGUAGE_CHIPS;
  const genres = [...GENRE_CHIPS, ...(tags?.genres.filter((g) => !GENRE_CHIPS.includes(g)) ?? [])];
  return (
    <div className="flex flex-col gap-4 md:gap-3">
      {recent.length > 0 && (
        <ChipRow label="Recent">
          {recent.map((r) => (
            <Chip key={r} onClick={() => onRecent(r)} className="max-w-64 pl-3">
              <ClockCounterClockwiseIcon size={16} className="shrink-0 text-fg-faint" />
              <span className="truncate">{r}</span>
            </Chip>
          ))}
          <button
            onClick={onClearRecent}
            className="h-11 shrink-0 rounded-full px-3 text-body text-fg-faint hover:bg-white/6 hover:text-fg md:h-9"
          >
            Clear
          </button>
        </ChipRow>
      )}
      <ChipRow label="Genre">
        {genres.map((g) => (
          <Chip key={g} on={!!tags?.genres.includes(g)} onClick={() => onToggleGenre(g)}>
            {g}
          </Chip>
        ))}
      </ChipRow>
      <ChipRow label="Language">
        {languages.map((l) => (
          <Chip key={l.code} on={tags?.language === l.code} onClick={() => onToggleLanguage(l.code)}>
            {l.name}
          </Chip>
        ))}
      </ChipRow>
      <ChipRow label="Decade">
        {DECADES.map((from) => (
          <Chip key={from} on={tags?.years?.from === from && tags.years.to === from + 9} onClick={() => onToggleDecade(from)}>
            {decadeLabel(from)}
          </Chip>
        ))}
      </ChipRow>
    </div>
  );
}

/** A label and its chips: side by side on wide screens, stacked and swipeable on phones. */
function ChipRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-2 md:flex-row md:items-start md:gap-0">
      <span className="text-body text-fg-faint md:w-24 md:shrink-0 md:pt-2">{label}</span>
      <div className="-mx-4 flex min-w-0 gap-2 overflow-x-auto px-4 scrollbar-none max-md:scroll-fade-x md:mx-0 md:flex-wrap md:overflow-visible md:px-0">
        {children}
      </div>
    </div>
  );
}

function Chip({
  on,
  onClick,
  className,
  children,
}: {
  on?: boolean;
  onClick: () => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      aria-pressed={on}
      onClick={onClick}
      className={cx(
        "press inline-flex h-11 shrink-0 items-center gap-2 rounded-full px-3.5 text-body font-medium md:h-9",
        on ? "bg-fg text-page" : "bg-white/6 text-fg-muted hover:bg-white/10 hover:text-fg",
        className,
      )}
    >
      {children}
    </button>
  );
}

/** What a tag query found: a heading that says what Krida understood, Movies or Shows, and the grid. */
function TagResults({
  tags,
  found,
  onType,
}: {
  tags: Tags;
  found: ReturnType<typeof useSearch>;
  onType: (type: Filter) => void;
}) {
  const title = tagsTitle(tags);
  const items = found.data?.genre?.results;
  // A title that is also named like the tags ("Scary Movie") comes first, in a row of its own. Only
  // from Krida's server: the Cinemeta fallback matches loosely.
  const named = found.data?.tags ? found.data.results : [];
  return (
    <>
      {named.length > 0 && (
        <FullBleed>
          <Rail title="Titles with this name">
            {named.map((m) => (
              <ResultCard key={m.id} item={m} />
            ))}
          </Rail>
        </FullBleed>
      )}
      <section className="flex flex-col gap-5">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div className="flex min-w-0 flex-col gap-1">
            <h2 className="text-title font-semibold md:text-display">{title}</h2>
            <p className="text-body text-fg-muted tabular-nums">
              {found.error ? " " : items ? `${items.length} ${items.length === 1 ? "title" : "titles"}` : found.loading ? "Finding them on TMDB…" : " "}
            </p>
          </div>
          <Segmented
            label="Movies or shows"
            value={tags.type ?? "all"}
            onChange={onType}
            options={[
              { value: "all", label: "All" },
              { value: "movie", label: "Movies" },
              { value: "series", label: "Shows" },
            ]}
          />
        </div>
        {found.error ? (
          <EmptyState
            title="Couldn’t load these"
            description="Tag search didn’t answer. Try again in a moment."
            action={<Button onClick={found.retry}>Try again</Button>}
          />
        ) : found.loading || !found.data ? (
          <ResultsSkeleton />
        ) : !items?.length ? (
          <EmptyState
            title={`Nothing for “${formatTags(tags)}”`}
            description={
              tags.type === "series" && tags.genres.some((g) => GENRES.find((x) => x.name === g)?.movieOnly)
                ? "TMDB doesn’t sort shows into that genre. Try movies."
                : "That mix is too narrow. Remove a tag and try again."
            }
            action={tags.type ? <Button onClick={() => onType("all")}>Show movies and shows</Button> : undefined}
          />
        ) : (
          <ResultsGrid items={items} />
        )}
      </section>
    </>
  );
}

/** Title search results: the person you meant first, anime seasons, then every title. */
function Found({ data, filtered, filter }: { data: Found; filtered: Result[]; filter: Filter }) {
  const { person, anime } = data;
  const all = filter === "all";
  return (
    <>
      {person && all && (
        <FullBleed>
          <Rail
            title={
              <span className="flex items-center gap-3">
                <Art src={person.photo} alt="" className="size-10 shrink-0 rounded-full img-outline" imgClassName="object-[center_20%]" />
                <span className="min-w-0">
                  <span className="block truncate">{person.name}</span>
                  <span className="block text-body font-normal text-fg-muted">{person.role}</span>
                </span>
              </span>
            }
          >
            {person.titles.map((m) => (
              <ResultCard key={m.id} item={m} />
            ))}
          </Rail>
        </FullBleed>
      )}
      {anime.length > 0 && all && (
        <FullBleed>
          <Rail title="Anime">
            {anime.map((m) => (
              <ResultCard key={m.id} item={m} />
            ))}
          </Rail>
        </FullBleed>
      )}
      {filtered.length > 0 && (
        <section className="flex flex-col gap-3">
          {all && (person || anime.length > 0) && <h2 className="text-title font-semibold">Titles</h2>}
          <ResultsGrid items={filtered} />
        </section>
      )}
    </>
  );
}

/** Nothing typed yet: what's trending this week. */
function Trending() {
  const { token } = useAuthed();
  const home = useQuery(api.catalogs.home, { token });
  const trending = (home?.rows ?? []).filter((r) => r.key.startsWith("tmdb:trending:"));
  return (
    <div className="flex flex-col gap-10">
      {trending.map((row) => (
        <FullBleed key={row.key}>
          <Rail title={row.title}>
            {row.items.map((item) => (
              <PosterCard
                key={item.id}
                to={`/title/${item.type}/${item.id}`}
                poster={item.poster ?? art.poster(item.id)}
                title={item.name}
                subtitle={item.year}
              />
            ))}
          </Rail>
        </FullBleed>
      ))}
    </div>
  );
}

/** Rails bring their own page padding. */
const FullBleed = ({ children }: { children: ReactNode }) => <div className="-mx-4 md:-mx-12">{children}</div>;

const grid = "grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7";

function ResultCard({ item: m }: { item: Result }) {
  return (
    <PosterCard
      to={`/title/${m.type}/${m.id}`}
      poster={m.poster}
      title={m.name}
      subtitle={[m.year, m.type === "movie" ? "Movie" : "Show"].filter(Boolean).join(" · ")}
      badge={m.status ? <StatusBadge status={m.status} /> : undefined}
      progress={m.progress}
    />
  );
}

function ResultsGrid({ items }: { items: Result[] }) {
  return (
    <ul className={grid}>
      {items.map((m, i) => (
        <li key={`${m.type}:${m.id}`} className="rise-in" style={{ ["--i" as string]: Math.min(i, 10) }}>
          <ResultCard item={m} />
        </li>
      ))}
    </ul>
  );
}

function ResultsSkeleton() {
  // Shown only if the wait is long enough to notice.
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setVisible(true), 300);
    return () => clearTimeout(t);
  }, []);
  return (
    <ul className={cx(grid, !visible && "invisible")} aria-hidden>
      {Array.from({ length: 14 }).map((_, i) => (
        <li key={i} className="flex flex-col gap-2">
          <div className="skeleton aspect-2/3 rounded-card" />
          <div className="skeleton h-4 w-3/4 rounded-full" />
        </li>
      ))}
    </ul>
  );
}
