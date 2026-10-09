import { loadYouTube, type YouTubePlayer } from "./youtube";

/**
 * The YouTube players behind Home's muted trailers. Starting a player costs about a second (a page, its
 * scripts, a handshake), switching what one plays about 0.4 s, so each kind of trailer ("banner",
 * "poster") keeps one player and moves it into whichever slot plays next. `moveBefore` moves a frame
 * without reloading it; browsers without it get a new player per trailer, as before.
 */

// Most trailers open on studio logos and a rating card; the wait below plays past the rest of them.
const START_SECONDS = 2;
// A player nobody has used for this long is let go (it holds a process and tens of MB).
const IDLE_MS = 60_000;
// Covers its slot (a size container) and is 100 px taller than the picture each way, as Hayase does: YouTube draws
// its title bar and logo strip at the frame's top and bottom edges, not the picture's, so they fall outside the
// slot. Only its pause button in the middle, for the first 3 s of playback, can't be cropped away.
const FRAME_CLASS =
  "absolute top-1/2 left-1/2 h-[calc(max(100cqh,56.25cqw)+200px)] w-[max(100cqw,177.78cqh)] -translate-1/2 border-0";

export type TrailerEvents = {
  /** The player, once it's loading this trailer: for play, pause and sound. */
  onReady: (player: YouTubePlayer) => void;
  /** -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering. Only ever about this trailer. */
  onState: (state: number) => void;
  onError: () => void;
  /** Another trailer took the player. */
  onLost: () => void;
};

type Owner = { events: TrailerEvents; started: boolean };
type Shared = { frame: HTMLIFrameElement; player: YouTubePlayer | null; ready: Promise<YouTubePlayer>; owner: Owner | null; idle?: ReturnType<typeof setTimeout> };

const canMove = typeof Element !== "undefined" && "moveBefore" in Element.prototype;
const shared = new Map<string, Shared>();
let parking: HTMLElement | null = null;

function embed(id = "") {
  const frame = document.createElement("iframe");
  frame.title = "";
  frame.tabIndex = -1;
  frame.allow = "autoplay; encrypted-media";
  // The site sends no referrer at all, and YouTube refuses to play embeds that don't say where they are.
  frame.referrerPolicy = "strict-origin-when-cross-origin";
  frame.className = FRAME_CLASS;
  frame.src =
    `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&mute=1&controls=0&disablekb=1&fs=0&iv_load_policy=3` +
    `&rel=0&playsinline=1&start=${START_SECONDS}&enablejsapi=1&origin=${encodeURIComponent(location.origin)}`;
  return frame;
}

/** Connects YouTube's API to `frame`, passing its events to whoever `owner` says is playing. */
function connect(frame: HTMLIFrameElement, owner: () => Owner | null) {
  return loadYouTube().then(
    (YT) =>
      new Promise<YouTubePlayer>((resolve) => {
        new YT.Player(frame, {
          events: {
            onReady: ({ target }) => resolve(target),
            onStateChange: ({ data }) => {
              const o = owner();
              if (!o) return;
              // A switch reports the old video pausing first; this trailer's own events start at "unstarted".
              if (data === -1) o.started = true;
              if (o.started) o.events.onState(data);
            },
            onError: () => owner()?.events.onError(),
          },
        });
      }),
  );
}

/** Where idle players wait: on the page (a frame can only move within it) but out of sight. */
function park() {
  if (!parking) {
    parking = document.createElement("div");
    parking.setAttribute("aria-hidden", "true");
    parking.style.cssText = "position:fixed;top:0;left:-10000px;width:480px;height:270px;container-type:size;pointer-events:none";
    document.body.append(parking);
  }
  return parking;
}

function sharedPlayer(kind: string) {
  let s = shared.get(kind);
  if (!s) {
    const frame = embed();
    park().append(frame);
    const entry: Shared = { frame, player: null, owner: null, ready: connect(frame, () => entry.owner) };
    entry.ready.then(
      (p) => (entry.player = p),
      () => drop(kind, entry),
    );
    shared.set(kind, (s = entry));
  }
  return s;
}

function drop(kind: string, s: Shared) {
  clearTimeout(s.idle);
  if (shared.get(kind) === s) shared.delete(kind);
  s.player?.destroy();
  s.frame.remove();
}

function idleLater(kind: string, s: Shared) {
  clearTimeout(s.idle);
  s.idle = setTimeout(() => !s.owner && drop(kind, s), IDLE_MS);
}

/** Gets a player of this kind ready before any trailer needs it, so the first one starts sooner. */
export function warmTrailers(kind: string) {
  if (!canMove) {
    loadYouTube().catch(() => {});
    return;
  }
  const s = sharedPlayer(kind);
  if (!s.owner) idleLater(kind, s);
}

/**
 * Plays trailer `id` muted inside `slot` (a size container) until `release`. Release before React
 * removes the slot (in a layout effect's cleanup), or the frame would leave the page and reload.
 */
export function playTrailer(kind: string, slot: HTMLElement, id: string, events: TrailerEvents) {
  if (!canMove) return ownPlayer(slot, id, events);
  const s = sharedPlayer(kind);
  clearTimeout(s.idle);
  const previous = s.owner;
  const owner: Owner = { events, started: false };
  s.owner = owner;
  previous?.events.onLost();
  slot.moveBefore(s.frame, null);
  const start = (p: YouTubePlayer) => {
    if (s.owner !== owner) return;
    // The last trailer may have left it unmuted.
    p.mute();
    p.loadVideoById({ videoId: id, startSeconds: START_SECONDS });
    events.onReady(p);
  };
  if (s.player) start(s.player);
  else s.ready.then(start, () => {});
  return () => {
    if (s.owner !== owner) return;
    s.owner = null;
    // Taken off the page with its slot, it has reloaded: start afresh next time.
    if (!s.frame.isConnected) return drop(kind, s);
    // Stopped, it stops loading too.
    s.player?.stopVideo();
    park().moveBefore(s.frame, null);
    idleLater(kind, s);
  };
}

/** A player for one trailer, created in place and destroyed with it. */
function ownPlayer(slot: HTMLElement, id: string, events: TrailerEvents) {
  const frame = embed(id);
  slot.append(frame);
  let alive = true;
  let player: YouTubePlayer | null = null;
  connect(frame, () => (alive ? { events, started: true } : null)).then(
    (p) => {
      if (!alive) return p.destroy();
      player = p;
      events.onReady(p);
    },
    // Without the API there's no way to know it's playing, so the artwork stays.
    () => {},
  );
  return () => {
    alive = false;
    player?.destroy();
    frame.remove();
  };
}
