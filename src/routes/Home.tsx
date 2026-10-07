import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useMutation, useQuery } from "convex/react";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { InfoIcon, MagnifyingGlassIcon, PlayIcon, StarIcon, XIcon } from "@phosphor-icons/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { useAuthed } from "../lib/session";
import { art, getMeta, nextEpisode, type MediaType } from "../lib/cinemeta";
import { episodeLabel, timeLeft } from "../lib/format";
import { mediaFor, usePlay, type Media } from "../lib/play";
import { orderRows } from "../lib/homeRows";
import { Art, PosterCard } from "../components/artwork";
import { Rail } from "../components/rail";
import { Button, cx, IconButton } from "../components/ui";
import { MakeItYours, StarterSheet } from "../components/taste";

type ProgressRow = Doc<"progress">;
type HomeData = FunctionReturnType<typeof api.catalogs.home>;
type RowItem = HomeData["rows"][number]["items"][number];

export function Home() {
  const { token, me } = useAuthed();
  const home = useQuery(api.catalogs.home, { token });
  const dismissKey = `krida.makeItYours.${me._id}`;
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(dismissKey) === "1");
  const [rating, setRating] = useState(false);
  const continueRows = useQuery(api.progress.continueWatching, { token });
  const myList = useQuery(api.library.list, { token });
  const warmup = useMutation(api.catalogs.warmup);

  // A fresh deployment has no catalogs cached yet: ask for them once.
  const asked = useRef(false);
  useEffect(() => {
    if (home?.empty && !asked.current) {
      asked.current = true;
      void warmup({ token });
    }
  }, [home?.empty, warmup, token]);

  const slides = useMemo(() => buildSlides(continueRows, home), [continueRows, home]);

  const rows = useMemo(() => {
    if (!home) return [];
    const all: { key: string; node: React.ReactNode }[] = [];
    if (continueRows?.length)
      all.push({
        key: "continue",
        node: (
          <Rail title="Continue watching" itemWidth="w-[72vw] sm:w-[300px] lg:w-[340px]">
            {continueRows.map((row) => (
              <ContinueCard key={row._id} row={row} />
            ))}
          </Rail>
        ),
      });
    if (myList?.length)
      all.push({
        key: "mylist",
        node: (
          <Rail
            title="My list"
            action={
              <Link to="/library" className="text-body font-medium text-fg-muted hover:text-fg">
                See all
              </Link>
            }
          >
            {myList.map((item) => (
              <PosterCard
                key={item._id}
                to={`/title/${item.type}/${item.imdbId}`}
                poster={item.poster ?? art.poster(item.imdbId)}
                title={item.name}
                subtitle={item.year}
              />
            ))}
          </Rail>
        ),
      });
    for (const row of [...home.rows, ...home.friends]) {
      all.push({
        key: row.key,
        node:
          row.style === "top10" ? (
            <Rail title={row.title} itemWidth="w-[52vw] sm:w-[230px] lg:w-[250px]">
              {row.items.map((item, i) => (
                <Top10Card key={item.id} item={item} rank={i + 1} />
              ))}
            </Rail>
          ) : (
            <Rail title={row.title}>
              {row.items.map((item) => (
                <PosterCard
                  key={item.id}
                  to={`/title/${item.type}/${item.id}`}
                  poster={item.poster ?? art.poster(item.id)}
                  title={item.name}
                  subtitle={item.reason ?? item.year}
                />
              ))}
            </Rail>
          ),
      });
    }
    return orderRows(all, home.order, home.hidden);
  }, [home, continueRows, myList]);

  return (
    <main className="flex flex-col gap-10 pb-16">
      {slides === undefined ? <HeroSkeleton /> : slides.length ? <Hero slides={slides} /> : <WelcomeHero />}

      {home?.coldStart && !dismissed && (
        <MakeItYours
          onRate={() => setRating(true)}
          onDismiss={() => {
            localStorage.setItem(dismissKey, "1");
            setDismissed(true);
          }}
        />
      )}
      <StarterSheet open={rating} onClose={() => setRating(false)} />

      {home === undefined ? (
        <RowsSkeleton />
      ) : (
        rows.map((r) => (
          <div key={r.key} className="rise-in">
            {r.node}
          </div>
        ))
      )}
      {home?.empty && (
        <p className="px-4 text-body text-fg-faint md:px-12">Loading catalogs for the first time. Rows appear in a minute.</p>
      )}
    </main>
  );
}

// ---------------------------------------------------------------------------------------------
// Hero

type Slide =
  | { kind: "resume"; key: string; row: ProgressRow }
  | { kind: "title"; key: string; item: RowItem; eyebrow: string };

/** What the hero rotates through: where you left off, then your best picks and today's #1. */
function buildSlides(continueRows: ProgressRow[] | undefined, home: HomeData | undefined): Slide[] | undefined {
  if (continueRows === undefined || home === undefined) return undefined;
  const slides: Slide[] = [];
  const used = new Set<string>();
  const first = continueRows[0];
  if (first) {
    slides.push({ kind: "resume", key: `resume:${first._id}`, row: first });
    used.add(first.media.imdbId);
  }
  const picks = home.rows.find((r) => r.key === "picks");
  for (const item of picks?.items ?? []) {
    if (slides.length >= 4) break;
    if (used.has(item.id) || !(item.background ?? art.background(item.id))) continue;
    used.add(item.id);
    slides.push({
      kind: "title",
      key: `pick:${item.id}`,
      item,
      eyebrow: item.reason?.startsWith("Like ") ? `Because you watched ${item.reason.slice(5)}` : "Top pick for you",
    });
  }
  for (const row of home.rows.filter((r) => r.style === "top10")) {
    const item = row.items[0];
    if (!item || used.has(item.id) || slides.length >= 5) continue;
    used.add(item.id);
    slides.push({ kind: "title", key: `top:${item.id}`, item, eyebrow: `#1 ${item.type === "movie" ? "movie" : "show"} on Netflix today` });
  }
  return slides;
}

const SLIDE_SECONDS = 9;

function Hero({ slides }: { slides: Slide[] }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const current = slides[Math.min(index, slides.length - 1)];
  const next = () => setIndex((i) => (i + 1) % slides.length);

  // Don't rotate while the tab is hidden.
  useEffect(() => {
    const onVisibility = () => setPaused(document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  return (
    <section
      className="relative isolate flex min-h-[72dvh] items-end overflow-hidden md:min-h-[80dvh]"
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
      aria-roledescription="carousel"
      aria-label="Featured"
    >
      {/* Backdrops crossfade; each stays mounted so returning to it is instant. */}
      {slides.map((s, i) => (
        <Art
          key={s.key}
          src={backdropFor(s)}
          alt=""
          eager={i <= 1}
          className={cx(
            "absolute inset-0 -z-20 bg-page transition-opacity duration-700 ease-out motion-reduce:duration-150",
            s === current ? "opacity-100" : "opacity-0",
          )}
          imgClassName="object-[center_25%]"
        />
      ))}
      <div aria-hidden className="absolute inset-0 -z-10 bg-linear-to-t from-page via-page/45 to-page/0" />
      <div aria-hidden className="absolute inset-0 -z-10 bg-linear-to-r from-page/85 via-page/25 to-transparent" />

      <div className="flex w-full items-end gap-6 px-4 pt-32 pb-8 md:px-12 md:pb-12">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={current.key}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0, transition: { duration: 0.32, ease: [0.23, 1, 0.32, 1] } }}
            exit={{ opacity: 0, transition: { duration: 0.14, ease: "easeIn" } }}
            className="flex w-full max-w-2xl flex-col gap-4"
            aria-live="polite"
          >
            {current.kind === "resume" ? <ResumeContent row={current.row} /> : <TitleContent item={current.item} eyebrow={current.eyebrow} />}
          </motion.div>
        </AnimatePresence>
        {slides.length > 1 && (
          <div className="ml-auto hidden shrink-0 items-center gap-1.5 self-end pb-3 md:flex" role="tablist" aria-label="Featured titles">
            {slides.map((s, i) => (
              <button
                key={s.key}
                role="tab"
                aria-selected={s === current}
                aria-label={`Show ${slideName(s)}`}
                onClick={() => setIndex(i)}
                className="group/dot grid h-6 place-items-center px-0.5"
              >
                <span className={cx("relative block h-1 overflow-hidden rounded-full bg-white/25", s === current ? "w-8" : "w-4 group-hover/dot:bg-white/45")}>
                  {s === current && (
                    <span
                      key={current.key}
                      onAnimationEnd={next}
                      className="absolute inset-0 origin-left rounded-full bg-fg"
                      style={{ animation: `hero-progress ${SLIDE_SECONDS}s linear forwards`, animationPlayState: paused ? "paused" : "running" }}
                    />
                  )}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

const slideName = (s: Slide) => (s.kind === "resume" ? s.row.media.name : s.item.name);
function backdropFor(s: Slide) {
  const id = s.kind === "resume" ? s.row.media.imdbId : s.item.id;
  return art.backgroundLarge(id) ?? (s.kind === "resume" ? s.row.media.background : s.item.background);
}

function useResume() {
  const play = usePlay();
  return async (row: ProgressRow) => {
    const media = row.media as Media;
    if (row.finished && media.type === "series") {
      const meta = await getMeta("series", media.imdbId).catch(() => undefined);
      const next = meta && nextEpisode(meta, media.videoId);
      if (meta && next) return play(mediaFor(meta, next));
    }
    return play(media, { startAt: row.finished ? 0 : row.position });
  };
}

/** Play a title from a row or the hero: the movie, or a show from its first episode. */
function usePlayTitle() {
  const play = usePlay();
  return async (type: MediaType, id: string) => {
    try {
      const meta = await getMeta(type, id);
      const first = (meta.videos ?? []).find((v) => v.season > 0) ?? meta.videos?.[0];
      await play(mediaFor(meta, type === "series" ? first : undefined));
    } catch {
      toast.error("Couldn't load that title. Try again.");
    }
  };
}

function ResumeContent({ row }: { row: ProgressRow }) {
  const resume = useResume();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const m = row.media;
  const label = m.type === "series" ? `${episodeLabel(m.season, m.episode)} · ${m.episodeTitle ?? ""}` : m.year;
  return (
    <>
      <p className="text-caption font-semibold tracking-[0.08em] text-accent uppercase">
        {row.finished ? "Up next" : "Continue watching"}
      </p>
      <TitleArt imdbId={m.imdbId} name={m.name} logo={m.logo} />
      <p className="truncate text-subhead text-fg-muted">
        {label}
        {!row.finished && <span className="text-fg-faint"> · {timeLeft(row.position, row.duration)}</span>}
      </p>
      {!row.finished && (
        <div className="h-1 w-full max-w-sm overflow-hidden rounded-full bg-white/15">
          <div className="h-full rounded-full bg-accent" style={{ width: `${(row.position / row.duration) * 100}%` }} />
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-3">
        <Button
          variant="primary"
          size="lg"
          loading={busy}
          icon={<PlayIcon weight="fill" />}
          onClick={async () => {
            setBusy(true);
            await resume(row);
            setBusy(false);
          }}
        >
          {row.finished ? "Play next episode" : "Resume"}
        </Button>
        <Button size="lg" icon={<InfoIcon />} onClick={() => navigate(`/title/${m.type}/${m.imdbId}`)}>
          More info
        </Button>
      </div>
    </>
  );
}

function TitleContent({ item, eyebrow }: { item: RowItem; eyebrow: string }) {
  const playTitle = usePlayTitle();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const facts = [item.year, ...item.genres.slice(0, 2)].filter(Boolean);
  return (
    <>
      <p className="text-caption font-semibold tracking-[0.08em] text-accent uppercase">{eyebrow}</p>
      <TitleArt imdbId={item.id} name={item.name} logo={item.logo} />
      <p className="flex flex-wrap items-center gap-x-2 text-body text-fg-muted">
        {item.rating && (
          <span className="inline-flex items-center gap-1 font-medium text-fg">
            <StarIcon weight="fill" className="-mb-px text-accent" />
            <span className="tabular-nums">{item.rating.toFixed(1)}</span>
          </span>
        )}
        {facts.join(" · ")}
      </p>
      {item.description && <p className="line-clamp-2 max-w-[55ch] text-subhead text-fg-muted md:line-clamp-3">{item.description}</p>}
      <div className="mt-2 flex flex-wrap gap-3">
        <Button
          variant="primary"
          size="lg"
          loading={busy}
          icon={<PlayIcon weight="fill" />}
          onClick={async () => {
            setBusy(true);
            await playTitle(item.type, item.id);
            setBusy(false);
          }}
        >
          Play
        </Button>
        <Button size="lg" icon={<InfoIcon />} onClick={() => navigate(`/title/${item.type}/${item.id}`)}>
          More info
        </Button>
      </div>
    </>
  );
}

/** The title logo when one exists, set in the display face when it doesn't. */
export function TitleArt({
  imdbId,
  name,
  logo,
  size = "hero",
}: {
  imdbId: string;
  name: string;
  logo?: string;
  size?: "hero" | "page";
}) {
  const src = art.logo(imdbId) ?? logo;
  const [failed, setFailed] = useState(false);
  if (failed || !src)
    return (
      <h1
        className={cx(
          "font-display font-semibold text-fg",
          size === "hero" ? "text-[length:clamp(2.25rem,1.5rem+3vw,3.5rem)] leading-[1.05] tracking-[-0.025em]" : "text-hero",
        )}
      >
        {name}
      </h1>
    );
  return (
    <h1 className="m-0">
      <img
        src={src}
        alt={name}
        onError={() => setFailed(true)}
        className={cx(
          "w-auto max-w-[80%] object-contain object-left drop-shadow-[0_2px_12px_oklch(0_0_0/0.5)]",
          size === "hero" ? "max-h-[120px] md:max-h-[150px]" : "max-h-[100px] md:max-h-[140px]",
        )}
      />
    </h1>
  );
}

function WelcomeHero() {
  const navigate = useNavigate();
  const { me } = useAuthed();
  const [query, setQuery] = useState("");
  return (
    <section className="relative isolate flex min-h-[64dvh] items-center overflow-hidden px-4 pt-24 pb-8 md:px-12">
      <div
        aria-hidden
        className="absolute inset-0 -z-10"
        style={{
          background: `radial-gradient(70% 60% at 20% 0%, oklch(0.36 0.07 ${me.hue} / 0.45), transparent 70%), radial-gradient(50% 50% at 90% 20%, oklch(0.34 0.08 75 / 0.25), transparent 70%)`,
        }}
      />
      <div className="flex w-full max-w-2xl flex-col gap-6">
        <h1 className="font-display text-[length:clamp(2.25rem,1.5rem+3vw,3.5rem)] leading-[1.05] font-semibold tracking-[-0.025em]">
          What are we watching tonight, {me.name}?
        </h1>
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            navigate(`/search?q=${encodeURIComponent(query.trim())}`);
          }}
          className="flex h-14 max-w-xl items-center gap-3 rounded-full bg-white/10 pr-2 pl-5 backdrop-blur-md focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent"
        >
          <MagnifyingGlassIcon size={20} className="shrink-0 text-fg-muted" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search movies and shows"
            aria-label="Search movies and shows"
            enterKeyHint="search"
            className="min-w-0 flex-1 bg-transparent text-subhead text-fg outline-none placeholder:text-fg-faint"
          />
          <Button type="submit" variant="primary">
            Search
          </Button>
        </form>
      </div>
    </section>
  );
}

function HeroSkeleton() {
  return <div className="min-h-[72dvh] md:min-h-[80dvh]" />;
}

/** Holds the shape of the first rows while they load, so nothing below jumps. */
function RowsSkeleton() {
  return (
    <div className="flex flex-col gap-10" aria-hidden>
      {[0, 1].map((r) => (
        <div key={r} className="flex flex-col gap-3 px-4 md:px-12">
          <div className="skeleton h-6 w-48 rounded-full" />
          <div className="flex gap-4 overflow-hidden">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="skeleton aspect-2/3 w-[38vw] shrink-0 rounded-card sm:w-[160px] lg:w-[184px]" />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Cards

/** Netflix's Top 10 tile: a big outlined rank with the poster tucked against it. */
function Top10Card({ item, rank }: { item: RowItem; rank: number }) {
  return (
    <Link to={`/title/${item.type}/${item.id}`} className="group press-soft flex items-end rounded-card outline-offset-4" aria-label={`${rank}. ${item.name}`}>
      <span
        aria-hidden
        className="-mr-4 shrink-0 font-display text-[clamp(5.5rem,4rem+4vw,8.5rem)] leading-[0.78] font-bold tracking-[-0.06em] text-page [-webkit-text-stroke:2px_oklch(0.6_0.012_60)] group-hover:[-webkit-text-stroke-color:var(--color-fg)]"
      >
        {rank}
      </span>
      <Art
        src={item.poster ?? art.poster(item.id)}
        alt=""
        fallbackTitle={item.name}
        className="relative aspect-2/3 w-[58%] shrink-0 rounded-card img-outline group-hover:brightness-110"
      />
    </Link>
  );
}

function ContinueCard({ row }: { row: ProgressRow }) {
  const resume = useResume();
  const { token } = useAuthed();
  const setHidden = useMutation(api.progress.setHidden);
  const [busy, setBusy] = useState(false);
  const m = row.media;
  const ratio = row.duration ? row.position / row.duration : 0;

  const remove = async () => {
    await setHidden({ token, imdbId: m.imdbId, hidden: true });
    toast(`Removed “${m.name}” from Continue watching`, {
      duration: 5000,
      action: { label: "Undo", onClick: () => void setHidden({ token, imdbId: m.imdbId, hidden: false }) },
    });
  };

  return (
    <div className="group relative">
      <button
        onClick={async () => {
          setBusy(true);
          await resume(row);
          setBusy(false);
        }}
        className="press-soft flex w-full flex-col gap-2 rounded-card text-left"
        aria-label={`Resume ${m.name}`}
      >
        <div className="relative w-full">
          <Art
            src={m.background ?? art.background(m.imdbId)}
            alt=""
            fallbackTitle={m.name}
            className="aspect-video w-full rounded-card img-outline group-hover:brightness-110"
          />
          <div aria-hidden className="absolute inset-0 rounded-card bg-linear-to-t from-black/70 via-transparent" />
          <span
            className={cx(
              "absolute top-1/2 left-1/2 grid size-12 -translate-1/2 place-items-center rounded-full bg-black/50 text-[20px] text-white backdrop-blur-md",
              busy ? "opacity-100" : "opacity-0 group-hover:opacity-100",
            )}
          >
            <PlayIcon weight="fill" className="translate-x-px" />
          </span>
          {!row.finished && (
            <div className="absolute inset-x-3 bottom-3 h-1 overflow-hidden rounded-full bg-white/20">
              <div className="h-full rounded-full bg-accent" style={{ width: `${ratio * 100}%` }} />
            </div>
          )}
        </div>
        <div className="min-w-0 px-0.5">
          <p className="truncate text-body font-medium" title={m.name}>
            {m.name}
          </p>
          <p className="truncate text-caption text-fg-faint">
            {m.type === "series" ? `${row.finished ? "Next after " : ""}${episodeLabel(m.season, m.episode)} · ` : ""}
            {row.finished ? "Finished" : timeLeft(row.position, row.duration)}
          </p>
        </div>
      </button>
      <IconButton
        label={`Remove ${m.name} from Continue watching`}
        size="sm"
        tone="glass"
        onClick={remove}
        className="absolute top-2 right-2 opacity-100 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100"
      >
        <XIcon />
      </IconButton>
    </div>
  );
}

