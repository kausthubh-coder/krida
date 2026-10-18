// The player on a phone: taps, double taps, swipes and drags on the picture, and the lock screen.
import { useCallback, useEffect, useRef, useState } from "react";
import { episodeLabel } from "../../ui/format";
import type { Media } from "../play";
import { localPoint } from "./turn";

/** How far one tap on a side of the picture seeks, the same as the buttons and the arrow keys. */
const STEP = 10;
/** A second tap within this long is a double tap. */
const DOUBLE_TAP_MS = 300;
/** Once seeking, each further tap on the same side within this long adds another step, as YouTube does. */
const KEEP_SEEKING_MS = 700;
/** A drag this far up or down a side adjusts brightness or volume; any less is still a tap. */
const DRAG_PX = 12;
/** Dragging this share of the picture's height goes from none to all. */
const FULL_DRAG = 0.6;
/** How long the level stays on screen after the finger lifts. */
const LEVEL_LINGER_MS = 600;

export type TouchSeek = { side: "back" | "forward"; seconds: number };
export type TouchLevel = { kind: "brightness" | "volume"; value: number };

/**
 * Brightness as a drag sets it, 0 to 1. The middle is the picture as it comes; below dims it, above lifts dark
 * scenes. A page can't reach the screen's own backlight, so this is a filter on the picture. It lasts from one
 * episode to the next, until the page reloads.
 */
let brightness = 0.5;
/** The filter for a brightness level: 0 is a fifth of the light, the middle as it comes, the top half again. */
export const brightnessFilter = (level: number) =>
  level === 0.5 ? undefined : `brightness(${level < 0.5 ? 0.2 + 1.6 * level : 1 + (level - 0.5)})`;

/** iPhones fix a page's volume at full and leave it to the phone's buttons. */
let settableVolume: boolean | undefined;
export function canSetVolume() {
  if (settableVolume === undefined) {
    const probe = document.createElement("audio");
    probe.volume = 0.5;
    settableVolume = probe.volume === 0.5;
  }
  return settableVolume;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * Touch on the picture, as streaming apps on phones do it. A tap shows or hides the controls (play and pause have
 * their button). A double tap on the left or right third seeks back or forward 10 seconds, and each tap after it
 * adds 10 more. Holding and dragging up or down the left third sets brightness, the right third volume, as MX Player
 * and VLC do. Swiping up the middle goes full screen, swiping down leaves. A mouse keeps the desktop's click and
 * double click, so `touching()` tells the element's click handlers to stand aside.
 */
export function useTouchGestures({
  video,
  visible,
  onTap,
  seekTo,
  volume,
  setVolume,
  fullscreen,
  toggleFullscreen,
}: {
  video: HTMLVideoElement | null;
  visible: boolean;
  /** A single tap; `wasVisible` is whether the controls were up before the finger came down. */
  onTap: (wasVisible: boolean) => void;
  seekTo: (t: number) => void;
  volume: number;
  setVolume: (v: number) => void;
  fullscreen: boolean;
  toggleFullscreen: () => void;
}) {
  const [seek, setSeek] = useState<TouchSeek | null>(null);
  const [level, setLevel] = useState<TouchLevel | null>(null);
  const [light, setLight] = useState(brightness);
  const down = useRef<{
    x: number;
    y: number;
    wasVisible: boolean;
    /** Which third of the picture the finger came down on, and its height. */
    zone: "back" | "middle" | "forward";
    height: number;
    /** Set once the finger has moved far enough up or down a side: what it adjusts, from where. */
    drag?: { kind: TouchLevel["kind"]; from: number; y: number };
  } | null>(null);
  const lastTap = useRef<{ at: number; zone: string } | null>(null);
  const seeking = useRef<TouchSeek & { at: number } | null>(null);
  const tapTimer = useRef<number | undefined>(undefined);
  const seekTimer = useRef<number | undefined>(undefined);
  const levelTimer = useRef<number | undefined>(undefined);
  const touch = useRef(false);

  useEffect(
    () => () => {
      window.clearTimeout(tapTimer.current);
      window.clearTimeout(seekTimer.current);
      window.clearTimeout(levelTimer.current);
    },
    [],
  );

  const adjust = (kind: TouchLevel["kind"], value: number, element: HTMLVideoElement | null) => {
    if (kind === "brightness") {
      brightness = value;
      setLight(value);
    } else {
      if (value > 0 && element) element.muted = false;
      setVolume(value);
    }
    window.clearTimeout(levelTimer.current);
    setLevel({ kind, value });
  };

  const seekBy = (side: TouchSeek["side"], now: number) => {
    seekTo((video?.currentTime ?? 0) + (side === "back" ? -STEP : STEP));
    const prev = seeking.current;
    const seconds = prev && prev.side === side && now - prev.at < KEEP_SEEKING_MS ? prev.seconds + STEP : STEP;
    seeking.current = { side, seconds, at: now };
    setSeek({ side, seconds });
    window.clearTimeout(seekTimer.current);
    seekTimer.current = window.setTimeout(() => setSeek(null), KEEP_SEEKING_MS);
  };

  const handlers = {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      touch.current = e.pointerType !== "mouse";
      if (!touch.current) return;
      // Measured across the picture as it's drawn, which on a phone held upright is turned on its side.
      const p = localPoint(e, e.currentTarget);
      const at = p.x / p.width;
      const zone = at < 1 / 3 ? "back" : at > 2 / 3 ? "forward" : "middle";
      down.current = { x: p.x, y: p.y, wasVisible: visible, zone, height: p.height };
    },
    onPointerMove: (e: React.PointerEvent<HTMLVideoElement>) => {
      const d = down.current;
      if (!d || e.pointerType === "mouse" || d.zone === "middle") return;
      const p = localPoint(e, e.currentTarget);
      if (!d.drag) {
        const dy = p.y - d.y;
        if (Math.abs(dy) < DRAG_PX || Math.abs(dy) < Math.abs(p.x - d.x) * 1.5) return;
        const kind = d.zone === "back" ? "brightness" : "volume";
        if (kind === "volume" && !canSetVolume()) return;
        // Measured from here, so the level doesn't jump by the distance it took to tell a drag from a tap.
        d.drag = { kind, from: kind === "brightness" ? brightness : e.currentTarget.muted ? 0 : volume, y: p.y };
        window.clearTimeout(tapTimer.current);
      }
      adjust(d.drag.kind, clamp01(d.drag.from + (d.drag.y - p.y) / (d.height * FULL_DRAG)), e.currentTarget);
    },
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => {
      const d = down.current;
      down.current = null;
      if (!d || e.pointerType === "mouse") return;
      if (d.drag) {
        levelTimer.current = window.setTimeout(() => setLevel(null), LEVEL_LINGER_MS);
        return;
      }
      const p = localPoint(e, e.currentTarget);
      const dx = p.x - d.x;
      const dy = p.y - d.y;
      // A swipe that's mostly up or down: up goes full screen, down comes out of it.
      if (Math.abs(dy) > 60 && Math.abs(dy) > Math.abs(dx) * 2) {
        if (dy < 0 !== fullscreen) toggleFullscreen();
        return;
      }
      if (Math.hypot(dx, dy) > DRAG_PX) return;
      const zone = d.zone;
      const now = performance.now();
      const last = lastTap.current;
      lastTap.current = { at: now, zone };
      if (zone !== "middle") {
        const again = last?.zone === zone && now - last.at < DOUBLE_TAP_MS;
        const more = seeking.current?.side === zone && now - seeking.current.at < KEEP_SEEKING_MS;
        if (again || more) {
          window.clearTimeout(tapTimer.current);
          seekBy(zone, now);
          return;
        }
      }
      window.clearTimeout(tapTimer.current);
      // A tap on a side waits a moment in case it's the first of two; the middle answers at once.
      if (zone === "middle") onTap(d.wasVisible);
      else tapTimer.current = window.setTimeout(() => onTap(d.wasVisible), DOUBLE_TAP_MS);
    },
    onPointerCancel: () => {
      if (down.current?.drag) levelTimer.current = window.setTimeout(() => setLevel(null), LEVEL_LINGER_MS);
      down.current = null;
    },
  };

  /** The sliders at the sides set the same levels: one while a finger holds it, and it lingers once let go. */
  const slide = (kind: TouchLevel["kind"], value: number) => adjust(kind, clamp01(value), video);
  const letGo = () => {
    window.clearTimeout(levelTimer.current);
    levelTimer.current = window.setTimeout(() => setLevel(null), LEVEL_LINGER_MS);
  };

  return { handlers, seek, level, brightness: light, slide, letGo, touching: useCallback(() => touch.current, []) };
}

/**
 * What's playing on the lock screen, in the notification and on headphones, with their buttons. They go through
 * the player's own play, pause and seek, so in a party they move everyone, as the buttons on screen do.
 */
export function useMediaSession({
  media,
  video,
  togglePlay,
  seekTo,
  playNext,
}: {
  media: Media;
  video: HTMLVideoElement | null;
  togglePlay: () => void;
  seekTo: (t: number) => void;
  playNext: (() => void) | null;
}) {
  const { name, type, season, episode, episodeTitle, year, poster } = media;
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    const episodeLine = type === "series" && episode ? [episodeLabel(season, episode), episodeTitle].filter(Boolean).join(" · ") : undefined;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: episodeLine ?? name,
      artist: episodeLine ? name : (year ?? ""),
      album: "Krida",
      artwork: poster ? [{ src: poster }] : [],
    });
    return () => {
      navigator.mediaSession.metadata = null;
    };
  }, [name, type, season, episode, episodeTitle, year, poster]);

  useEffect(() => {
    if (!("mediaSession" in navigator) || !video) return;
    const handlers: [MediaSessionAction, MediaSessionActionHandler | null][] = [
      ["play", () => video.paused && togglePlay()],
      ["pause", () => !video.paused && togglePlay()],
      ["seekbackward", (d) => seekTo(video.currentTime - (d.seekOffset ?? STEP))],
      ["seekforward", (d) => seekTo(video.currentTime + (d.seekOffset ?? STEP))],
      ["seekto", (d) => d.seekTime !== undefined && seekTo(d.seekTime)],
      ["nexttrack", playNext && (() => playNext())],
    ];
    const set = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch {
        // An action this browser doesn't know.
      }
    };
    for (const [action, handler] of handlers) set(action, handler);
    return () => {
      for (const [action] of handlers) set(action, null);
    };
  }, [video, togglePlay, seekTo, playNext]);
}
