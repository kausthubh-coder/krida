import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAction } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import {
  ArrowClockwiseIcon,
  CaretDownIcon,
  CheckIcon,
  LightningIcon,
  PlayIcon,
  SpeakerHighIcon,
  SubtitlesIcon,
} from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import { useAuthed } from "../lib/session";
import { episodeLabel, formatSize, plural } from "../lib/format";
import { errorMessage, type Media } from "../lib/play";
import { Sheet } from "./sheet";
import { Button, cx, EmptyState, Segmented, Spinner } from "./ui";

type SourceList = FunctionReturnType<typeof api.sources.listRanked>;
export type SourceOption = SourceList["options"][number];
export type SourcesState = { key?: string; data?: SourceList; error?: string; loading: boolean };

export function SourcesSheet({
  media,
  onClose,
  onPick,
  currentIndex,
}: {
  media: Media | null;
  onClose: () => void;
  onPick: (index: number) => void;
  currentIndex?: number;
}) {
  const { token } = useAuthed();
  const list = useAction(api.sources.listRanked);
  const [state, setState] = useState<SourcesState>({ loading: false });
  const key = media ? `${media.type}:${media.videoId}` : undefined;

  const load = (refresh = false) => {
    if (!media || !key) return;
    setState({ key, loading: true });
    list({
      token,
      type: media.type,
      videoId: media.videoId,
      name: media.name,
      season: media.season,
      episode: media.episode,
      refresh,
    }).then(
      (data) => setState({ key, data, loading: false }),
      (error) => setState({ key, error: errorMessage(error, "Couldn't load sources. Try again."), loading: false }),
    );
  };

  useEffect(() => {
    if (key && state.key !== key) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const subtitle = media?.episodeTitle ? `${media.name} · ${episodeLabel(media.season, media.episode)}` : media?.name;

  return (
    <Sheet
      open={!!media}
      onClose={onClose}
      title="Choose a source"
      description={
        <span className="flex items-center gap-2">
          <span className="truncate">{subtitle}</span>
          {state.data && (
            <button
              onClick={() => load(true)}
              className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-caption text-fg-faint hover:bg-white/8 hover:text-fg"
            >
              <ArrowClockwiseIcon /> Refresh
            </button>
          )}
        </span>
      }
    >
      <SourcesPanel key={state.key} state={state} currentIndex={currentIndex} onPick={onPick} onRetry={() => load(true)} />
    </Sheet>
  );
}

/** Everything inside the sheet, driven only by props. */
export function SourcesPanel({
  state,
  currentIndex,
  onPick,
  onRetry,
}: {
  state: SourcesState;
  currentIndex?: number;
  onPick: (index: number) => void;
  onRetry: () => void;
}) {
  if (state.loading || (!state.data && !state.error)) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-3 text-fg-muted">
        <Spinner />
        <p className="text-body">Asking AIOStreams for cached sources…</p>
      </div>
    );
  }
  if (state.error) {
    return (
      <EmptyState
        title="Couldn’t load sources"
        description={state.error}
        action={<Button onClick={onRetry}>Try again</Button>}
      />
    );
  }
  if (state.data!.options.length === 0) {
    return (
      <EmptyState
        title="No sources found"
        description="Nothing cached on TorBox matches this yet. New releases can take a day to show up."
      />
    );
  }
  return <SourceList data={state.data!} currentIndex={currentIndex} onPick={onPick} />;
}

// ---------- labels

const RES_ORDER = ["2160p", "1440p", "1080p", "720p", "SD"];
const resKey = (o: SourceOption) => o.resolution ?? "other";
const resLabel = (r?: string) => (r === "2160p" ? "4K" : (r ?? "Other"));
const GROUPS = ["Multi", "Dual Audio", "Dubbed"];
const realLanguages = (o: SourceOption) => o.languages.filter((l) => !GROUPS.includes(l));

function audioLabel(o: SourceOption) {
  const real = realLanguages(o);
  if (real.length === 0) {
    if (o.languages.includes("Dual Audio")) return "Dual audio";
    if (o.languages.includes("Multi")) return "Several languages";
    return undefined;
  }
  return real.length <= 2 ? real.join(", ") : `${real.slice(0, 2).join(", ")} +${real.length - 2}`;
}

function subsLabel(o: SourceOption) {
  if (o.subtitles.length === 0) return undefined;
  if (o.subtitles.length === 1) return o.subtitles[0];
  return `${o.subtitles[0]} +${o.subtitles.length - 1}`;
}

const mbps = (n: number) => `${n >= 10 ? Math.round(n) : n.toFixed(1)} Mbps`;

function formatLine(o: SourceOption) {
  const head = [o.quality, o.hdr.includes("DV") ? "Dolby Vision" : o.hdr[0]].filter(Boolean).join(" ");
  const tail = [o.codec, o.tenBit ? "10-bit" : undefined].filter(Boolean).join(" ");
  return { head: head || tail, tail: head ? tail : "" };
}

function mismatchLabel(m: string) {
  if (m === "OAD") return "Looks like an OAD";
  if (m === "Special") return "Looks like a special";
  if (m === "Spin-off") return "Looks like a spin-off";
  if (m === "Opening or ending") return "Looks like an opening or ending";
  return `Looks like ${m.startsWith("Final") ? "the " : ""}${m}`;
}

function speedText(o: SourceOption) {
  switch (o.speed) {
    case "smooth":
      return "Converts faster than playback.";
    case "slow":
      return "Converts just ahead of playback, so the first seconds can stall.";
    case "buffer":
      return "Converts slower than playback, so expect pauses.";
    default:
      return "Unknown: only the season pack's size is listed.";
  }
}

// ---------- list

type Sort = "best" | "addon" | "small" | "large";
const SORTS: { value: Sort; label: string }[] = [
  { value: "best", label: "Best first" },
  { value: "addon", label: "AIOStreams order" },
  { value: "small", label: "Smallest first" },
  { value: "large", label: "Largest first" },
];
const ANY = "any";

function SourceList({
  data,
  currentIndex,
  onPick,
}: {
  data: SourceList;
  currentIndex?: number;
  onPick: (index: number) => void;
}) {
  const { options } = data;
  const [res, setRes] = useState("all");
  const [audio, setAudio] = useState(ANY);
  const [subs, setSubs] = useState(ANY);
  const [sort, setSort] = useState<Sort>("best");
  const [open, setOpen] = useState<number | null>(null);
  const [showOdd, setShowOdd] = useState(false);

  const isCurrent = (o: SourceOption) => currentIndex !== undefined && o.indices.includes(currentIndex);
  const pick = options.find((o) => o.index === data.pick);

  const resolutions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const o of options) counts.set(resKey(o), (counts.get(resKey(o)) ?? 0) + 1);
    return [...RES_ORDER, "other"]
      .filter((r) => counts.has(r))
      .map((r) => ({ value: r, label: resLabel(r === "other" ? undefined : r), count: counts.get(r)! }));
  }, [options]);

  const languageCounts = (pickOut: (o: SourceOption) => string[]) => {
    const counts = new Map<string, number>();
    for (const o of options) for (const l of new Set(pickOut(o))) counts.set(l, (counts.get(l) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1]).map(([value, count]) => ({ value, label: value, count }));
  };
  const audioChoices = useMemo(() => languageCounts(realLanguages), [options]); // eslint-disable-line react-hooks/exhaustive-deps
  const subChoices = useMemo(() => languageCounts((o) => o.subtitles), [options]); // eslint-disable-line react-hooks/exhaustive-deps

  const matches = options.filter(
    (o) =>
      (res === "all" || resKey(o) === res) &&
      (audio === ANY ||
        o.languages.includes(audio) ||
        (o.languages.includes("Dual Audio") && (audio === "English" || audio === "Japanese"))) &&
      (subs === ANY || o.subtitles.includes(subs)),
  );
  const sorted = [...matches].sort(
    {
      best: (a: SourceOption, b: SourceOption) => b.score - a.score,
      addon: (a: SourceOption, b: SourceOption) => a.index - b.index,
      small: (a: SourceOption, b: SourceOption) => (a.size ?? Infinity) - (b.size ?? Infinity),
      large: (a: SourceOption, b: SourceOption) => (b.size ?? -1) - (a.size ?? -1),
    }[sort],
  );
  const likely = sorted.filter((o) => !o.mismatch || isCurrent(o));
  const odd = sorted.filter((o) => o.mismatch && !isCurrent(o));
  const filtered = audio !== ANY || subs !== ANY;

  const row = (o: SourceOption) => (
    <SourceRow
      key={o.index}
      option={o}
      current={isCurrent(o)}
      open={open === o.index}
      onToggle={() => setOpen(open === o.index ? null : o.index)}
      onPick={() => onPick(o.index)}
    />
  );

  return (
    <div className="flex flex-col">
      {pick && <PickCard option={pick} current={isCurrent(pick)} onPick={() => onPick(pick.index)} />}

      <div className="sticky top-0 z-10 -mx-6 flex flex-col gap-2 bg-raised px-6 pt-4 pb-2 after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-4 after:bg-linear-to-b after:from-raised after:to-transparent">
        {resolutions.length > 1 && (
          <Segmented
            label="Filter by resolution"
            value={res}
            onChange={setRes}
            options={[{ value: "all", label: "All", count: options.length }, ...resolutions]}
          />
        )}
        <div className="flex items-center gap-1">
          <FilterMenu label="Audio" value={audio} onChange={setAudio} anyLabel="Any" choices={audioChoices} />
          <FilterMenu label="Subtitles" value={subs} onChange={setSubs} anyLabel="Any" choices={subChoices} />
          <FilterMenu
            label="Sort"
            value={sort}
            onChange={(v) => setSort(v as Sort)}
            choices={SORTS}
            align="end"
            className="ml-auto"
          />
        </div>
      </div>

      {likely.length === 0 && odd.length === 0 ? (
        <EmptyState
          title="No files match"
          description={`Nothing here has ${[
            audio !== ANY && `${audio} audio`,
            subs !== ANY && `${subs} subtitles`,
            res !== "all" && `in ${resLabel(res === "other" ? undefined : res)}`,
          ]
            .filter(Boolean)
            .join(", ")}.`}
          action={
            <Button
              onClick={() => {
                setAudio(ANY);
                setSubs(ANY);
                setRes("all");
              }}
            >
              Clear filters
            </Button>
          }
        />
      ) : (
        <>
          <ul className="-mx-2 flex flex-col">{likely.map(row)}</ul>
          {odd.length > 0 && (
            <>
              <button
                onClick={() => setShowOdd(!showOdd)}
                aria-expanded={showOdd}
                className="-mx-2 mt-2 flex h-10 items-center gap-2 rounded-control px-2 text-left text-caption text-fg-faint hover:bg-white/6 hover:text-fg"
              >
                <CaretDownIcon className={cx("transition-transform duration-150 ease-out", showOdd && "rotate-180")} />
                {showOdd ? "Hide" : "Show"} {plural(odd.length, "file", "files")} that look like another episode
              </button>
              {showOdd && <ul className="-mx-2 flex flex-col">{odd.map(row)}</ul>}
            </>
          )}
          {filtered && (
            <p className="mt-4 text-caption text-fg-faint">
              {plural(matches.length, "file matches", "files match")} out of {options.length}.
            </p>
          )}
        </>
      )}
    </div>
  );
}

// ---------- pieces

function ResBadge({ resolution }: { resolution?: string }) {
  return (
    <span
      className={cx(
        "inline-grid h-6 w-14 shrink-0 place-items-center rounded-[6px] text-caption font-semibold tabular-nums",
        resolution === "2160p" && "bg-fg text-page",
        resolution && resolution !== "2160p" && "bg-white/10 text-fg",
        !resolution && "text-fg-faint ring-1 ring-white/12 ring-inset",
      )}
    >
      {resLabel(resolution)}
    </span>
  );
}

function PickCard({ option: o, current, onPick }: { option: SourceOption; current: boolean; onPick: () => void }) {
  const { head, tail } = formatLine(o);
  const why = [
    audioLabel(o),
    o.subtitles.length ? `${subsLabel(o)} subtitles` : undefined,
  ].filter(Boolean);
  return (
    <section aria-label="Krida's pick" className="-mx-2 flex items-center gap-3 rounded-card bg-overlay px-2 py-3 shadow-raised">
      <ResBadge resolution={o.resolution} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="flex items-center gap-1 text-caption text-fg-faint">
          <LightningIcon weight="fill" className="text-accent" aria-hidden />
          Krida’s pick
        </p>
        <p className="truncate text-body font-medium text-fg">
          {head}
          {tail && <span className="font-normal text-fg-muted"> · {tail}</span>}
          {o.size && <span className="font-normal text-fg-muted tabular-nums"> · {formatSize(o.size)}</span>}
        </p>
        {why.length > 0 && <p className="line-clamp-2 text-caption text-fg-muted">{why.join(" · ")}</p>}
      </div>
      {current ? (
        <span className="shrink-0 px-3 text-caption font-medium text-accent">Playing</span>
      ) : (
        <Button variant="primary" icon={<PlayIcon weight="fill" />} onClick={onPick} className="mr-1">
          Play
        </Button>
      )}
    </section>
  );
}

function SourceRow({
  option: o,
  current,
  open,
  onToggle,
  onPick,
}: {
  option: SourceOption;
  current: boolean;
  open: boolean;
  onToggle: () => void;
  onPick: () => void;
}) {
  const { head, tail } = formatLine(o);
  const audio = audioLabel(o);
  const subs = subsLabel(o);
  const source = [o.group, o.service, o.indexer ?? o.addon].filter(Boolean).join(" · ");
  const status: { text: string; tone: "accent" | "warning" | "danger" | "faint" }[] = [];
  if (current) status.push({ text: "Playing", tone: "accent" });
  if (o.mismatch) status.push({ text: mismatchLabel(o.mismatch), tone: "danger" });
  if (o.speed === "buffer") status.push({ text: "May buffer", tone: "warning" });
  if (o.speed === "slow") status.push({ text: "Slow to start", tone: "warning" });
  if (o.upscale) status.push({ text: "AI upscale", tone: "warning" });
  const detailsId = `source-${o.index}`;

  return (
    <li>
      <div className={cx("flex rounded-control", current ? "bg-accent/10 hover:bg-accent/15" : "hover:bg-white/6")}>
        <button
          onClick={onPick}
          aria-current={current || undefined}
          className="press-soft flex min-w-0 flex-1 items-start gap-3 py-3 pl-2 text-left"
        >
          <ResBadge resolution={o.resolution} />
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="flex items-baseline gap-3">
              <span className="min-w-0 flex-1 truncate text-body font-medium text-fg">
                {head || <span className="font-normal text-fg-muted">Format not listed</span>}
                {tail && <span className="font-normal text-fg-muted"> · {tail}</span>}
              </span>
              <span className="shrink-0 text-body text-fg-muted tabular-nums">
                {o.size ? formatSize(o.size) : <span className="text-caption text-fg-faint">Size unknown</span>}
              </span>
            </span>
            <span className="flex min-w-0 items-center gap-3 text-caption text-fg-muted">
              {audio && (
                <span className="flex shrink-0 items-center gap-1" title={o.languages.join(", ")}>
                  <SpeakerHighIcon className="text-fg-faint" aria-label="Audio" />
                  {audio}
                </span>
              )}
              {subs && (
                <span className="flex min-w-0 items-center gap-1" title={o.subtitles.join(", ")}>
                  <SubtitlesIcon className="shrink-0 text-fg-faint" aria-label="Subtitles" />
                  <span className="truncate">{subs}</span>
                </span>
              )}
              {o.bitrate && <span className="ml-auto hidden shrink-0 text-fg-faint tabular-nums sm:inline">{mbps(o.bitrate)}</span>}
            </span>
            <span className="flex min-w-0 items-center gap-3 text-caption text-fg-faint">
              {status.map((s) => (
                <span
                  key={s.text}
                  className={cx(
                    "shrink-0 font-medium",
                    s.tone === "accent" && "text-accent",
                    s.tone === "warning" && "text-warning",
                    s.tone === "danger" && "text-danger",
                  )}
                >
                  {s.text}
                </span>
              ))}
              <span className="truncate">
                {source}
                {o.indices.length > 1 && ` · ${o.indices.length} copies`}
              </span>
            </span>
          </span>
        </button>
        <button
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={detailsId}
          aria-label="Details"
          className="grid w-11 shrink-0 place-items-center self-stretch rounded-control text-fg-faint hover:text-fg"
        >
          <CaretDownIcon className={cx("transition-transform duration-150 ease-out", open && "rotate-180")} />
        </button>
      </div>
      {open && <SourceDetails id={detailsId} option={o} current={current} onPick={onPick} />}
    </li>
  );
}

function SourceDetails({
  id,
  option: o,
  current,
  onPick,
}: {
  id: string;
  option: SourceOption;
  current: boolean;
  onPick: () => void;
}) {
  const video = [resLabel(o.resolution), o.codec, o.tenBit && "10-bit", ...o.hdr, o.bitrate && mbps(o.bitrate)]
    .filter(Boolean)
    .join(" · ");
  const audio = [realLanguages(o).join(", "), o.audio.join(", "), o.channels.join(", ")].filter(Boolean).join(" · ");
  const rows: [string, ReactNode][] = [
    ["Video", video],
    ["Audio", audio || "Not listed"],
    ["Subtitles", o.subtitles.join(", ") || "None listed"],
    [
      "In the browser",
      <>
        H.264 with stereo sound. {speedText(o)}
        {o.dvOnly && " Dolby Vision without HDR10, so colors can look off."}
        {!o.dvOnly && o.hdr.length > 0 && " HDR is kept in 8-bit, so dark scenes can band."}
      </>,
    ],
    [
      "Size",
      <span key="size" className="tabular-nums">
        {o.size ? formatSize(o.size) : "Unknown"}
        {o.packSize && ` from a ${formatSize(o.packSize)} pack`}
      </span>,
    ],
    ["Found on", o.foundOn.join(", ")],
    ["File", <span key="file" className="[overflow-wrap:anywhere]">{o.filename ?? "Unknown"}</span>],
  ];
  return (
    <div id={id} className="mb-2 ml-[68px] flex flex-col gap-3 pt-1 pb-2">
      <dl className="grid grid-cols-[96px_1fr] gap-x-3 gap-y-2 text-caption">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-fg-faint">{label}</dt>
            <dd className="text-fg-muted">{value}</dd>
          </div>
        ))}
      </dl>
      {!current && (
        <Button icon={<PlayIcon weight="fill" />} onClick={onPick} className="self-start">
          Play this source
        </Button>
      )}
    </div>
  );
}

// ---------- filter menu

function FilterMenu<T extends string>({
  label,
  value,
  onChange,
  choices,
  anyLabel,
  align = "start",
  className,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  choices: { value: T; label: string; count?: number }[];
  /** Offers an "any" choice first, with this label. */
  anyLabel?: string;
  align?: "start" | "end";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const all = anyLabel ? [{ value: ANY as T, label: anyLabel }, ...choices] : choices;
  const current = all.find((c) => c.value === value);
  const active = !!anyLabel && value !== ANY;

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLButtonElement>("[aria-checked=true], button")?.focus();
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };

  return (
    <div ref={root} className={cx("relative", className)}>
      <button
        ref={trigger}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={cx(
          "press flex h-8 items-center gap-1 rounded-full px-3 text-caption",
          active ? "bg-white/10 text-fg hover:bg-white/15" : "text-fg-muted hover:bg-white/8 hover:text-fg",
        )}
      >
        <span className={active ? "text-fg-muted" : "text-fg-faint"}>{label}</span>
        <span className="font-medium">{current?.label}</span>
        <CaretDownIcon className="text-fg-faint" aria-hidden />
      </button>
      <div
        ref={menu}
        role="menu"
        aria-label={label}
        data-open={open || undefined}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            e.preventDefault();
            close();
          }
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
            const at = items.indexOf(document.activeElement as HTMLButtonElement);
            items[(at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
          }
        }}
        className={cx(
          "absolute top-full z-20 mt-1 max-h-80 w-56 overflow-y-auto overscroll-contain rounded-card bg-overlay p-1 shadow-overlay",
          align === "start" ? "left-0 origin-top-left" : "right-0 origin-top-right",
          "invisible scale-95 opacity-0 transition-[opacity,scale,visibility] duration-100 ease-in",
          "data-open:visible data-open:scale-100 data-open:opacity-100 data-open:duration-200 data-open:ease-snappy",
        )}
      >
        {all.map((c) => {
          const selected = c.value === value;
          return (
            <button
              key={c.value}
              role="menuitemradio"
              aria-checked={selected}
              tabIndex={open ? 0 : -1}
              onClick={() => {
                onChange(c.value);
                close();
              }}
              className="flex h-9 w-full items-center gap-2 rounded-[8px] px-2 text-left text-body hover:bg-white/8 focus-visible:bg-white/8"
            >
              <span className="grid size-4 shrink-0 place-items-center text-accent">
                {selected && <CheckIcon weight="bold" />}
              </span>
              <span className={cx("min-w-0 flex-1 truncate", selected ? "text-fg" : "text-fg-muted")}>{c.label}</span>
              {c.count !== undefined && <span className="shrink-0 text-caption text-fg-faint tabular-nums">{c.count}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
