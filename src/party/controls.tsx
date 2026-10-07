import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { motion } from "motion/react";
import { CheckIcon, SpeakerHighIcon, SpeakerLowIcon, SpeakerSlashIcon } from "@phosphor-icons/react";
import { formatTime, languageName } from "../lib/format";
import { cx, IconButton, Spinner } from "../components/ui";

// ---------------------------------------------------------------------------------------------
// Controls

export function Seekbar({
  time,
  duration,
  buffered,
  marks = [],
  onSeek,
}: {
  time: number;
  duration: number;
  buffered: number;
  /** Skippable parts (intro, recap, credits), drawn lighter on the track. */
  marks?: { start: number; end: number }[];
  onSeek: (t: number) => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const shown = drag ?? time;
  const pct = (t: number) => (duration > 0 ? Math.min(100, Math.max(0, (t / duration) * 100)) : 0);
  const at = (clientX: number) => {
    const r = bar.current!.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * duration;
  };
  return (
    <div
      ref={bar}
      role="slider"
      tabIndex={0}
      aria-label="Seek"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(shown)}
      aria-valuetext={`${formatTime(shown)} of ${formatTime(duration)}`}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") e.stopPropagation();
        if (e.key === "ArrowLeft") onSeek(time - 5);
        if (e.key === "ArrowRight") onSeek(time + 5);
      }}
      onPointerDown={(e) => {
        if (!duration) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag(at(e.clientX));
      }}
      onPointerMove={(e) => {
        if (!duration) return;
        const t = at(e.clientX);
        setHover(t);
        if (drag !== null) setDrag(t);
      }}
      onPointerUp={(e) => {
        if (drag !== null) onSeek(at(e.clientX));
        setDrag(null);
      }}
      onPointerLeave={() => setHover(null)}
      className="group/seek relative flex h-6 cursor-pointer touch-none items-center"
    >
      <div className="relative h-1 w-full overflow-hidden rounded-full bg-white/20 transition-[height] duration-100 group-hover/seek:h-1.5">
        <div className="absolute inset-y-0 left-0 bg-white/30" style={{ width: `${pct(buffered)}%` }} />
        {marks.map((mk) => (
          <div
            key={mk.start}
            className="absolute inset-y-0 bg-white/25"
            style={{ left: `${pct(mk.start)}%`, width: `${pct(mk.end) - pct(mk.start)}%` }}
          />
        ))}
        <div className="absolute inset-y-0 left-0 bg-accent" style={{ width: `${pct(shown)}%` }} />
      </div>
      <div
        className="absolute size-3.5 -translate-x-1/2 rounded-full bg-accent opacity-0 shadow-raised group-hover/seek:opacity-100 group-focus-visible/seek:opacity-100"
        style={{ left: `${pct(shown)}%`, opacity: drag !== null ? 1 : undefined }}
      />
      {hover !== null && (
        <div
          className="pointer-events-none absolute bottom-full mb-2 -translate-x-1/2 rounded-[6px] bg-black/80 px-2 py-1 text-caption text-fg tabular-nums"
          style={{ left: `${pct(hover)}%` }}
        >
          {formatTime(hover)}
        </div>
      )}
    </div>
  );
}

export function Volume({
  volume,
  muted,
  onVolume,
  onMute,
}: {
  volume: number;
  muted: boolean;
  onVolume: (v: number) => void;
  onMute: () => void;
}) {
  const level = muted ? 0 : volume;
  return (
    <div className="group/vol hidden items-center sm:flex">
      <IconButton label={muted ? "Unmute (M)" : "Mute (M)"} onClick={onMute}>
        {level === 0 ? <SpeakerSlashIcon /> : level < 0.5 ? <SpeakerLowIcon /> : <SpeakerHighIcon />}
      </IconButton>
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={level}
        aria-label="Volume"
        onChange={(e) => onVolume(Number(e.target.value))}
        className="h-1 w-0 cursor-pointer appearance-none rounded-full bg-white/25 accent-fg opacity-0 transition-[width,opacity] duration-150 group-hover/vol:w-20 group-hover/vol:opacity-100 focus-visible:w-20 focus-visible:opacity-100"
        style={{ background: `linear-gradient(to right, var(--color-fg) ${level * 100}%, oklch(1 0 0 / 0.25) ${level * 100}%)` }}
      />
    </div>
  );
}

export function Popover({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.parentElement?.contains(e.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [onClose]);
  return (
    <motion.div
      ref={ref}
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1, transition: { duration: 0.18, ease: [0.23, 1, 0.32, 1] } }}
      className="absolute right-0 bottom-full mb-3 flex max-h-[min(420px,60dvh)] w-72 origin-bottom-right flex-col overflow-hidden rounded-card bg-overlay/95 shadow-overlay backdrop-blur-xl"
      role="dialog"
      aria-label={title}
    >
      <p className="px-4 pt-3 pb-1 text-caption font-semibold tracking-[0.08em] text-fg-faint uppercase">{title}</p>
      <div className="overflow-y-auto overscroll-contain p-1">{children}</div>
    </motion.div>
  );
}

export function MenuRow({
  selected,
  onClick,
  hint,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      aria-pressed={selected}
      className="flex min-h-10 w-full items-center gap-3 rounded-[8px] px-3 py-2 text-left text-body hover:bg-white/8"
    >
      <span className="grid size-4 shrink-0 place-items-center text-accent">{selected && <CheckIcon weight="bold" />}</span>
      <span className={cx("min-w-0 flex-1 truncate", selected ? "text-fg" : "text-fg-muted")}>{children}</span>
      {hint && <span className="shrink-0 text-caption text-fg-faint">{hint}</span>}
    </button>
  );
}

export function SubtitleMenu({
  options,
  current,
  error,
  offset,
  onOffset,
  onPick,
}: {
  options: { id: string; lang: string }[] | undefined;
  current: string | null;
  error: boolean;
  offset: number;
  onOffset: (n: number) => void;
  onPick: (id: string | null) => void;
}) {
  const grouped = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const o of options ?? []) map.set(o.lang, [...(map.get(o.lang) ?? []), o.id]);
    return [...map.entries()].sort(([a], [b]) =>
      a === "eng" ? -1 : b === "eng" ? 1 : languageName(a).localeCompare(languageName(b)),
    );
  }, [options]);
  return (
    <div className="flex flex-col">
      <MenuRow selected={current === null} onClick={() => onPick(null)}>
        Off
      </MenuRow>
      {options === undefined && (
        <p className="flex items-center gap-2 px-3 py-2 text-body text-fg-faint">
          <Spinner className="size-3" /> Looking for subtitles…
        </p>
      )}
      {options?.length === 0 && <p className="px-3 py-2 text-body text-fg-faint">No subtitles found for this video</p>}
      {grouped.map(([lang, ids]) =>
        ids.slice(0, 3).map((id, i) => (
          <MenuRow key={id} selected={current === id} onClick={() => onPick(id)} hint={ids.length > 1 ? `${i + 1}` : undefined}>
            {languageName(lang)}
          </MenuRow>
        )),
      )}
      {error && <p className="px-3 py-2 text-body text-danger">That subtitle file didn’t load. Try another.</p>}
      {current && (
        <div className="mt-1 flex items-center gap-2 border-t border-line px-3 pt-3 pb-2">
          <span className="flex-1 text-body text-fg-muted">Timing</span>
          <IconButton label="Show subtitles earlier" size="sm" onClick={() => onOffset(+(offset - 0.5).toFixed(1))}>
            −
          </IconButton>
          <span className="w-12 text-center text-body tabular-nums">{offset > 0 ? `+${offset}` : offset}s</span>
          <IconButton label="Show subtitles later" size="sm" onClick={() => onOffset(+(offset + 0.5).toFixed(1))}>
            +
          </IconButton>
        </div>
      )}
    </div>
  );
}

