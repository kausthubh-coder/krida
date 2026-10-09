import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { animate } from "motion/react";
import type { YouTubePlayer } from "../lib/youtube";
import { playTrailer } from "../lib/trailerPlayer";
import { cx } from "./ui";

// Sound comes in with the picture rather than at full volume. Ease-in, because loudness is heard on a log
// scale: a straight ramp would sound like it jumps up at the start.
const SOUND_FADE = { duration: 0.5, ease: "easeIn" } as const;

/**
 * A title's trailer playing silently behind artwork, with no controls, sized to cover its frame. Trailers
 * of one `kind` share a player that stays loaded (`trailerPlayer.ts`), so the next one starts sooner. It
 * stays invisible until it is actually playing, so the artwork under it never flashes black or a spinner,
 * and silent until then too, so the sound never starts before the picture. YouTube's title bar and logo
 * are cropped away; its pause button shows in the middle for the first 3 s, which no setting removes. Paused, it hides again. A trailer YouTube refuses moves on
 * to the next id; when none play, the artwork simply stays. `delay` waits before loading anything,
 * so passing by costs nothing.
 */
export function AmbientTrailer({
  kind,
  ids,
  active,
  muted,
  delay = 0,
  onShown,
  onEnded,
  className,
}: {
  /** Which shared player it plays in: one per kind can play at a time. */
  kind: "banner" | "poster";
  /** YouTube ids, best first. */
  ids: string[];
  /** Playing when true, paused when false (it keeps its place). */
  active: boolean;
  muted: boolean;
  delay?: number;
  onShown?: (shown: boolean) => void;
  onEnded?: () => void;
  className?: string;
}) {
  const [index, setIndex] = useState(0);
  const [mounted, setMounted] = useState(false);
  const [shown, setShown] = useState(false);
  const slot = useRef<HTMLDivElement>(null);
  const player = useRef<YouTubePlayer | null>(null);
  const id = ids[index];
  // Read by the player's events without re-creating it.
  const latest = useRef({ active, muted, onShown, onEnded });
  useEffect(() => {
    latest.current = { active, muted, onShown, onEnded };
  });

  useEffect(() => {
    if (!active || mounted || !id) return;
    const t = setTimeout(() => setMounted(true), delay);
    return () => clearTimeout(t);
  }, [active, mounted, id, delay]);

  // A layout effect, so the shared player leaves the slot before React takes the slot off the page.
  useLayoutEffect(() => {
    if (!mounted || !id || !slot.current) return;
    const show = (on: boolean) => {
      setShown(on);
      latest.current.onShown?.(on);
    };
    const release = playTrailer(kind, slot.current, id, {
      onReady: (p) => {
        player.current = p;
        if (!latest.current.active) p.pauseVideo();
      },
      onState: (data) => {
        if (data === 1) show(true);
        // Paused shows YouTube's "More videos" over the picture.
        if (data === 2) show(false);
        if (data === 0) {
          show(false);
          latest.current.onEnded?.();
        }
      },
      onError: () => {
        show(false);
        player.current = null;
        setIndex((i) => i + 1);
      },
      onLost: () => {
        show(false);
        player.current = null;
      },
    });
    return () => {
      player.current = null;
      release();
    };
  }, [kind, mounted, id]);

  useEffect(() => {
    const p = player.current;
    if (!p) return;
    if (active) p.playVideo();
    else p.pauseVideo();
  }, [active]);

  // Heard only while it can be seen. The player loads muted, and is ready before it can show.
  const audible = shown && !muted;
  useEffect(() => {
    const p = player.current;
    if (!p) return;
    if (!audible) {
      p.mute();
      return;
    }
    p.setVolume(0);
    p.unMute();
    const fade = animate(0, 100, { ...SOUND_FADE, onUpdate: (v) => p.setVolume(Math.round(v)) });
    return () => fade.stop();
  }, [audible]);

  // Tell the parent it's hidden again when this goes away mid-play.
  useEffect(() => () => latest.current.onShown?.(false), []);

  if (!mounted || !id) return null;
  return (
    <div
      ref={slot}
      aria-hidden
      className={cx(
        "pointer-events-none absolute inset-0 overflow-hidden transition-opacity",
        shown ? "opacity-100 duration-300 ease-out" : "opacity-0 duration-200 ease-in",
        className,
      )}
      style={{ containerType: "size" }}
    />
  );
}
