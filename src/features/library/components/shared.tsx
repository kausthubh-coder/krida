import { useId, useRef, useState, type ReactNode } from "react";
import { Film } from "../../../ui/film";
import { PillSelect } from "../../../ui/pillSelect";
import { useDismiss } from "../../../ui/dismiss";
import { Grow } from "../../../ui/grow";
import { Link } from "react-router";
import { FunnelSimpleIcon, MagnifyingGlassIcon, XIcon } from "@phosphor-icons/react";
import { art } from "../../../data/cinemeta";
import { useBlurOnLeave } from "../../../ui/keyboard";
import { Art } from "../../../ui/artwork";
import { Button, cx } from "../../../ui/ui";
import { activeFilters, FORMATS, NO_FILTERS, SCORES, type Filters, type Sort } from "../filters";
import { DECADES, decadeLabel, RATINGS, type Years } from "../../../../shared/tags";
import { YearRange } from "../../../ui/yearRange";

/** Things in progress: rows on phones, 16:9 cards from 640px. */
export const WIDE_GRID = "grid grid-cols-1 gap-y-3 sm:grid-wide sm:gap-x-4 sm:gap-y-7";

/** The toolbar's field and controls share one look: 44px, a faint fill, and a hairline edge. */
const toolbar = "h-11 rounded-full ring-1 ring-line ring-inset";

export function SearchField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useBlurOnLeave(ref);
  return (
    <div className="fill-quiet relative min-w-0 flex-1 rounded-full lg:w-64 lg:flex-none">
      <Film />
      <MagnifyingGlassIcon aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-[18px] text-fg-faint" />
      <input ref={ref} type="search" value={value} onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape" && value) { e.preventDefault(); onChange(""); } }}
        aria-label="Search your Library" placeholder="Search titles" autoComplete="off" spellCheck={false} enterKeyHint="search"
        className={cx(toolbar, "w-full bg-white/6 pr-10 pl-10 text-subhead text-fg placeholder:text-fg-faint hover:bg-white/8 focus:bg-white/8 focus:ring-white/25 focus-visible:outline-transparent md:text-body [&::-webkit-search-cancel-button]:hidden")} />
      {value && <button aria-label="Clear search" onClick={() => { onChange(""); ref.current?.focus(); }}
        className="absolute top-1/2 right-1 grid size-9 -translate-y-1/2 place-items-center rounded-full text-fg-muted hover:bg-white/10 hover:text-fg">
        <XIcon className="text-[16px]" />
      </button>}
    </div>
  );
}

export type SortChoice = { value: Sort; options: Sort[]; recent: string; onChange: (s: Sort) => void };

const sortLabel = (s: Sort, recent: string) => ({ recent, score: "Your score", title: "Title A–Z", released: "Release year" })[s];

/** Beside search from 768px. Phones sort from the filter sheet, so the search keeps its width. */
export function SortSelect({ value, options, onChange, recent }: SortChoice) {
  return <PillSelect label="Sort by" className="max-md:hidden" value={value} onChange={onChange}
    options={options.map((sort) => ({ value: sort, label: sortLabel(sort, recent) }))} />;
}

const pill = (on: boolean) => cx("press relative inline-flex h-10 cursor-pointer items-center rounded-full px-3.5 text-body font-medium has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent",
  on ? "lens text-fg" : "fill-quiet bg-white/6 text-fg-muted hover:bg-white/10 hover:text-fg");

const hiddenInput = "absolute inset-0 cursor-pointer opacity-0";

/** One group of choices in the filter sheet. Radios give each group arrow keys for free. */
function Choices<T extends string>({ name, legend, value, options, onChange, className }: {
  name: string; legend: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; className?: string;
}) {
  return (
    <fieldset className={cx("flex flex-col", className)}>
      <legend className="mb-2 text-caption font-medium text-fg-faint">{legend}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => (
          <label key={o.value} className={pill(value === o.value)}>
            <input type="radio" name={name} checked={value === o.value} onChange={() => onChange(o.value)} className={hiddenInput} />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** A group where several can be on, so each is a checkbox; the first pill (`any`) clears them. */
function ManyChoices<T extends string>({ legend, any, value, options, onChange }: {
  legend: string; any: string; value: T[]; options: { value: T; label: string }[]; onChange: (v: T[]) => void;
}) {
  return (
    <fieldset className="flex flex-col">
      <legend className="mb-2 text-caption font-medium text-fg-faint">{legend}</legend>
      <div className="flex flex-wrap gap-1.5">
        <label className={pill(!value.length)}>
          <input type="checkbox" checked={!value.length} onChange={() => onChange([])} className={hiddenInput} />
          {any}
        </label>
        {options.map((o) => {
          const on = value.includes(o.value);
          return (
            <label key={o.value} className={pill(on)}>
              <input type="checkbox" checked={on} onChange={() => onChange(on ? value.filter((g) => g !== o.value) : [...value, o.value])} className={hiddenInput} />
              {o.label}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Genres or languages from the Library, or pills in their shape while those load, so little moves when they arrive. */
function FactChoices({ legend, any, value, options, onChange }: {
  legend: string; any: string; value: string[]; options: { value: string; label: string }[] | undefined; onChange: (v: string[]) => void;
}) {
  if (options) return options.length > 0 ? <ManyChoices legend={legend} any={any} value={value} options={options} onChange={onChange} /> : null;
  return <div aria-busy className="flex flex-col">
    <p className="mb-2 text-caption font-medium text-fg-faint">{legend}</p>
    <p role="status" className="sr-only">Finding {legend.toLowerCase()}s…</p>
    <div aria-hidden className="flex flex-wrap gap-1.5">{[88, 64, 76, 72, 96, 60].map((w, i) => <span key={i} className="skeleton h-10 rounded-full" style={{ width: w }} />)}</div>
  </div>;
}

/** A decade in one tap, or any range from the two selects under them. */
function ReleasedChoices({ name, value, onChange }: { name: string; value?: Years; onChange: (v: Years | undefined) => void }) {
  const decade = (from: number) => value?.from === from && value.to === from + 9;
  return (
    <fieldset className="flex flex-col">
      <legend className="mb-2 text-caption font-medium text-fg-faint">Released</legend>
      <div className="flex flex-wrap gap-1.5">
        <label className={pill(!value)}>
          <input type="radio" name={name} checked={!value} onChange={() => onChange(undefined)} className={hiddenInput} />
          Any year
        </label>
        {DECADES.map((from) => (
          <label key={from} className={pill(decade(from))}>
            <input type="radio" name={name} checked={decade(from)} onChange={() => onChange({ from, to: from + 9 })} className={hiddenInput} />
            {decadeLabel(from)}
          </label>
        ))}
      </div>
      <YearRange value={value} onChange={onChange} className="mt-2" />
    </fieldset>
  );
}

const RATING_CHOICES = [{ value: "0", label: "Any rating" }, ...RATINGS.map((r) => ({ value: String(r), label: `${r} and up` }))];

// On TorBox: downloaded already, or a good copy found there, so it plays without waiting.
const READY_CHOICES = [{ value: "any", label: "Any title" }, { value: "ready", label: "On TorBox" }];

/**
 * Every filter behind one button, so the header stays search, sort and this. A native popover: outside
 * clicks and Escape close it, and focus goes back to the button.
 */
export function FilterMenu({ value, onChange, scores, sort, genres, languages, onIntent }: {
  value: Filters; onChange: (f: Filters) => void; scores: boolean; sort?: SortChoice;
  /** The Library's genres and languages, the most common ones A–Z; undefined while they load. */
  genres: { value: string; label: string }[] | undefined;
  languages: { value: string; label: string }[] | undefined;
  /** Pointing at or focusing the button, so genres can load before it opens. */
  onIntent: () => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const active = activeFilters(scores ? value : { ...value, score: "all" });
  useDismiss(open, (refocus) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  }, trigger, menu);
  // The first group shown: phones open on Sort by, wider screens on Type.
  const focusFirst = () => [...menu.current?.querySelectorAll<HTMLInputElement>("input:checked") ?? []].find((i) => i.offsetParent)?.focus();
  // It stops above the floating dock or tab bar, so Done never ends up under it. Measured as it opens.
  const [room, setRoom] = useState<number>();
  const toggle = () => {
    const bar = [...document.querySelectorAll('nav[aria-label="Main"]')].map((n) => n.getBoundingClientRect()).find((r) => r.height > 0);
    if (trigger.current) setRoom(Math.min(window.innerHeight, bar?.top ?? Infinity) - trigger.current.getBoundingClientRect().bottom - 16);
    setOpen(!open);
  };
  const set = <K extends keyof Filters>(key: K) => (v: Filters[K]) => onChange({ ...value, [key]: v });
  return (
    <>
      <button ref={trigger} aria-haspopup="dialog" aria-controls={id} aria-expanded={open} onClick={() => { onIntent(); toggle(); }}
        onPointerEnter={onIntent} onFocus={onIntent}
        aria-label={active ? `Filters, ${active} on` : "Filters"}
        className={cx(toolbar, "press relative inline-flex shrink-0 items-center gap-2 px-3.5 text-body font-medium md:pr-4",
          active ? "fill-raised bg-white/12 text-fg hover:bg-white/15" : "fill-quiet bg-white/6 text-fg-muted hover:bg-white/8 hover:text-fg")}>
        <Film />
        <FunnelSimpleIcon aria-hidden className="text-[18px]" />
        <span className="max-md:sr-only">Filter</span>
        {active > 0 && <span aria-hidden className="grid size-5 place-items-center rounded-full bg-accent text-caption font-semibold text-on-accent tabular-nums max-md:absolute max-md:-top-0.5 max-md:-right-0.5">{active}</span>}
      </button>
      <Grow ref={menu} id={id} role="dialog" aria-label="Filter your Library" open={open} from={trigger} placement="bottom-end" radius={28} onPlaced={focusFirst}
        className="w-80 max-w-[calc(100vw-16px)]" style={room !== undefined ? { maxHeight: room } : undefined}>
        <div className="p-4">
        <div className="flex flex-col gap-5">
          {sort && <Choices name={`${id}-sort`} legend="Sort by" value={sort.value} onChange={sort.onChange} className="md:hidden"
            options={sort.options.map((o) => ({ value: o, label: sortLabel(o, sort.recent) }))} />}
          <ManyChoices legend="Type" any="Any type" value={value.formats} options={FORMATS} onChange={set("formats")} />
          <FactChoices legend="Genre" any="Any genre" value={value.genres} options={genres} onChange={set("genres")} />
          <FactChoices legend="Language" any="Any language" value={value.languages} options={languages} onChange={set("languages")} />
          <ReleasedChoices name={`${id}-years`} value={value.years} onChange={set("years")} />
          <Choices name={`${id}-rating`} legend="Rating" value={String(value.rating ?? 0)} options={RATING_CHOICES}
            onChange={(r) => onChange({ ...value, rating: Number(r) || undefined })} />
          {scores && <Choices name={`${id}-score`} legend="Your score" value={value.score} options={SCORES} onChange={set("score")} />}
          <Choices name={`${id}-ready`} legend="Ready to play" value={value.ready ? "ready" : "any"} options={READY_CHOICES}
            onChange={(r) => onChange({ ...value, ready: r === "ready" })} />
        </div>
        <div className="mt-5 flex items-center justify-end gap-2 border-t border-line pt-3">
          {active > 0 && <Button variant="ghost" className="mr-auto -ml-3" onClick={() => onChange(NO_FILTERS)}>Clear filters</Button>}
          <Button onClick={() => { setOpen(false); trigger.current?.focus(); }}>Done</Button>
        </div>
        </div>
      </Grow>
    </>
  );
}

export function SectionHead({ title, note, action }: { title: string; note?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <h2 className="text-title font-semibold">{title}</h2>
      {note && <p className="text-body text-fg-faint tabular-nums">{note}</p>}
      {action && <div className="ml-auto">{action}</div>}
    </div>
  );
}

/**
 * Something in progress. A row with a 16:9 thumbnail on phones, a 16:9 card from 640px. Anime has no wide
 * artwork on Metahub by Kitsu id, so it uses the show's IMDb id when there is one, and otherwise its own
 * poster, blurred, with the poster set inside.
 */
export function WideCard({ to, id, imdb, poster, title, subtitle, progress, left, actions }: {
  to: string; id: string; imdb?: string; poster?: string; title: string; subtitle?: string;
  progress?: number; left?: number; actions?: ReactNode;
}) {
  const wide = art.background(imdb ?? id);
  const tall = poster ?? art.poster(imdb ?? id);
  return (
    <div className="group/card relative min-w-0 transition-transform duration-100 ease-out has-[>a:active]:scale-[0.985]">
      <Link to={to} className={cx("flex min-w-0 items-center gap-3 rounded-card outline-offset-4 sm:flex-col sm:items-stretch sm:gap-2", !!actions && "max-sm:pr-24")}>
        <div className="relative aspect-video w-32 shrink-0 overflow-hidden rounded-control img-outline sm:w-full sm:rounded-card">
          {wide ? <Art src={wide} alt="" fallbackTitle={title} className="absolute inset-0 group-hover/card:brightness-110" />
            : <>
              <Art src={tall} alt="" className="absolute inset-0" imgClassName="scale-125 blur-xl brightness-50" />
              <Art src={tall} alt="" fallbackTitle={title} className="absolute inset-y-2 left-2 aspect-2/3 rounded-[6px] img-outline sm:inset-y-3 sm:left-3 sm:rounded-control" />
            </>}
          <div className="absolute inset-0 bg-linear-to-t from-black/70 via-transparent to-transparent" />
          {left !== undefined && (
            <p className={cx("absolute bottom-2 flex items-baseline gap-1 sm:bottom-4 sm:gap-1.5", wide ? "left-2 sm:left-3" : "right-3 sm:right-4")}>
              <span className="font-display text-title font-semibold tabular-nums sm:text-display">{left}</span>
              <span className="text-caption font-medium text-fg-muted">left</span>
            </p>
          )}
          {progress !== undefined && progress > 0 && left === undefined && (
            <div className="absolute inset-x-2 bottom-2 h-1 overflow-hidden rounded-full bg-white/20 sm:inset-x-3 sm:bottom-3">
              <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, Math.max(2, progress * 100))}%` }} />
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1 sm:px-0.5">
          <p className="line-clamp-2 text-body font-medium break-words sm:line-clamp-1" title={title}>{title}</p>
          {subtitle && <p className="line-clamp-2 text-caption text-fg-faint sm:line-clamp-1">{subtitle}</p>}
        </div>
      </Link>
      {actions && (
        <div className={cx("absolute flex gap-1.5 max-sm:top-1/2 max-sm:right-0 max-sm:-translate-y-1/2",
          "sm:pointer-events-none sm:top-2 sm:right-2 sm:opacity-0 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100",
          "group-hover/card:pointer-events-auto group-hover/card:opacity-100 group-has-focus-visible/card:pointer-events-auto group-has-focus-visible/card:opacity-100",
          "group-has-[[aria-expanded=true]]/card:pointer-events-auto group-has-[[aria-expanded=true]]/card:opacity-100")}>
          {actions}
        </div>
      )}
    </div>
  );
}

export function WideSkeletons({ count = 8 }: { count?: number }) {
  return <ul aria-hidden className={WIDE_GRID}>{Array.from({ length: count }, (_, i) => (
    <li key={i} className="flex items-center gap-3 sm:flex-col sm:items-stretch sm:gap-2"><div className="skeleton aspect-video w-32 shrink-0 rounded-control sm:w-full sm:rounded-card" />
      <div className="flex flex-1 flex-col gap-1.5"><div className="skeleton h-3.5 w-2/3 rounded-full" /><div className="skeleton h-3 w-1/3 rounded-full" /></div></li>
  ))}</ul>;
}
