// The player's controls on a phone, as YouTube and Nuvio lay them out: back, play and forward in the middle of the
// picture, and brightness and volume as sliders at its sides.
import { useRef, useState } from "react";
import { ClockClockwiseIcon, ClockCounterClockwiseIcon, PauseIcon, PlayIcon, SpeakerHighIcon, SpeakerLowIcon, SpeakerSlashIcon, SunDimIcon, SunIcon } from "@phosphor-icons/react";
import { cx, IconButton, Spinner } from "../../ui/ui";
import { fade } from "./chrome";
import type { TouchLevel } from "./touch";
import { localPoint } from "./turn";

/**
 * Back 10 seconds, play or pause, forward 10 seconds, over the middle of the picture where a thumb rests. Dark
 * and edged like glass without its blur: the bar's two capsules and Back are the glass over playing video. While
 * the stream loads, the spinner takes Play's place, and stays when the controls hide.
 */
export function CenterControls({ visible, panelOpen, shown, loading, paused, onPlay, onSeek }: {
  visible: boolean;
  /** A panel beside the picture: they centre on what it leaves. */
  panelOpen: boolean;
  /** Off at the end and over "Start watching" or an error, which have their own buttons. */
  shown: boolean;
  loading: boolean;
  paused: boolean;
  onPlay: () => void;
  onSeek: (by: number) => void;
}) {
  const buttons = shown && visible;
  return (
    <div className={cx("pointer-events-none absolute inset-0 flex items-center justify-center gap-12", panelOpen && "wide:pr-[408px]")}>
      <IconButton
        label="Back 10 seconds"
        tone="scrim"
        onClick={() => onSeek(-10)}
        className={cx("pointer-events-auto size-14 text-[28px]", fade(buttons))}
      >
        <ClockCounterClockwiseIcon />
      </IconButton>
      {loading && shown ? (
        <span className="grid size-18 place-items-center">
          <Spinner className="size-10 border-[3px] text-white/80" />
        </span>
      ) : (
        <IconButton
          label={paused ? "Play" : "Pause"}
          tone="scrim"
          onClick={onPlay}
          className={cx("pointer-events-auto size-18 text-[36px]", fade(buttons))}
        >
          {/* Phosphor's triangle sits right of its box's centre already; this brings its weight to the middle. */}
          {paused ? <PlayIcon weight="fill" className="-translate-x-0.5" /> : <PauseIcon weight="fill" />}
        </IconButton>
      )}
      <IconButton
        label="Forward 10 seconds"
        tone="scrim"
        onClick={() => onSeek(10)}
        className={cx("pointer-events-auto size-14 text-[28px]", fade(buttons))}
      >
        <ClockClockwiseIcon />
      </IconButton>
    </div>
  );
}

/**
 * Brightness at the left edge, volume at the right, as Nuvio and MX Player have them. A finger on the slider sets
 * the level where it lands and follows it up and down. It shows with the controls, and on its own while a drag on
 * that side of the picture sets it. A page can't reach the phone's backlight or its volume: brightness dims or
 * lifts the picture, and volume is the player's own.
 */
export function LevelSlider({ kind, value, shown, onChange, onRelease }: {
  kind: TouchLevel["kind"];
  value: number;
  shown: boolean;
  onChange: (value: number) => void;
  onRelease: () => void;
}) {
  const track = useRef<HTMLSpanElement>(null);
  const [held, setHeld] = useState(false);
  const label = kind === "brightness" ? "Brightness" : "Volume";
  const set = (e: React.PointerEvent) => {
    const p = localPoint(e, track.current!);
    onChange(Math.min(1, Math.max(0, 1 - p.y / p.height)));
  };
  const Icon =
    kind === "brightness"
      ? value < 0.5 ? SunDimIcon : SunIcon
      : value === 0 ? SpeakerSlashIcon : value < 0.5 ? SpeakerLowIcon : SpeakerHighIcon;
  return (
    <div
      role="slider"
      tabIndex={shown ? 0 : -1}
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        setHeld(true);
        set(e);
      }}
      onPointerMove={(e) => held && set(e)}
      onPointerUp={() => {
        setHeld(false);
        onRelease();
      }}
      onPointerCancel={() => {
        setHeld(false);
        onRelease();
      }}
      onKeyDown={(e) => {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        // The player's own arrow keys set the volume too; this slider answers instead.
        e.stopPropagation();
        e.preventDefault();
        onChange(Math.min(1, Math.max(0, +(value + (e.key === "ArrowUp" ? 0.1 : -0.1)).toFixed(2))));
      }}
      className={cx(
        "pointer-events-auto absolute top-1/2 flex w-11 -translate-y-1/2 touch-none flex-col items-center gap-2.5 rounded-full bg-black/60 py-3.5 text-[20px] text-fg shadow-[inset_0_0_0_1px_oklch(1_0_0/0.12)] focus-visible:outline-2 focus-visible:outline-accent",
        kind === "brightness" ? "left-[calc(var(--safe-left)+16px)]" : "right-[calc(var(--safe-right)+16px)]",
        fade(shown),
      )}
    >
      <span ref={track} className="relative h-20 w-1 overflow-hidden rounded-full bg-white/25">
        <span className="absolute inset-x-0 bottom-0 rounded-full bg-fg" style={{ height: `${value * 100}%` }} />
      </span>
      <Icon />
    </div>
  );
}
