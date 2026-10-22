// The <video> element: the HLS stream attached to it, its state mirrored into React, and starting it when ready.
import { useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import type { Me } from "../../data/session";
import type { Member, RoomData } from "../party";
import type { useRoomSync } from "./playbackSync";
import { STORAGE } from "../../data/storageKeys";
import { can } from "../../platform/can";

type Sync = ReturnType<typeof useRoomSync>;

/** Attaches the stream (hls.js, or Safari's own HLS), starting where the room is. */
export function useHlsStream(video: HTMLVideoElement | null, src: string, sync: Sync, setFatal: (error: string | null) => void) {
  useEffect(() => {
    if (!video) return;
    setFatal(null);
    const startAt = sync.expected();
    if (Hls.isSupported()) {
      let networkRetries = 0;
      const hls = new Hls({
        startPosition: startAt > 1 ? startAt : -1,
        maxBufferLength: 30,
        maxMaxBufferLength: 90,
        backBufferLength: 30,
        fragLoadPolicy: {
          default: {
            maxTimeToFirstByteMs: 20_000,
            maxLoadTimeMs: 60_000,
            timeoutRetry: { maxNumRetry: 4, retryDelayMs: 500, maxRetryDelayMs: 4000 },
            errorRetry: { maxNumRetry: 6, retryDelayMs: 1000, maxRetryDelayMs: 8000 },
          },
        },
      });
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRetries < 3) {
          networkRetries++;
          setTimeout(() => hls.startLoad(), 1000 * networkRetries);
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
        } else {
          setFatal("The stream stopped loading.");
        }
      });
      hls.on(Hls.Events.FRAG_LOADED, () => (networkRetries = 0));
      hls.loadSource(src);
      hls.attachMedia(video);
      return () => hls.destroy();
    }
    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      // Safari plays HLS natively.
      video.src = src;
      const seek = () => {
        if (startAt > 1) video.currentTime = startAt;
      };
      video.addEventListener("loadedmetadata", seek, { once: true });
      return () => {
        video.removeEventListener("loadedmetadata", seek);
        video.removeAttribute("src");
        video.load();
      };
    }
    setFatal("This browser can’t play HLS video.");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [video, src]);
}

/** The element's state, mirrored from its events. */
export function useVideoState(video: HTMLVideoElement | null, initialDuration: number, setBlocked: (blocked: boolean) => void) {
  const [paused, setPaused] = useState(true);
  // Half-second steps: enough for skips and Up next, and half the re-renders. The timeline keeps the exact time.
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(initialDuration);
  const [waiting, setWaiting] = useState(true);
  /** The first frames are in: until then a paused video has nothing to play yet. */
  const [canPlay, setCanPlay] = useState(false);
  // In the Android app the phone's own volume is the one that moves (touch.ts), so the film plays at full.
  const [volume, setVolume] = useState(() => (can.setDeviceVolume() ? 1 : Number(localStorage.getItem(STORAGE.volume) ?? 1)));
  const [muted, setMuted] = useState(false);
  const [ended, setEnded] = useState(false);

  useEffect(() => {
    if (!video) return;
    video.volume = volume;
    const on = (type: string, fn: () => void) => {
      video.addEventListener(type, fn);
      return () => video.removeEventListener(type, fn);
    };
    const offs = [
      on("play", () => {
        setPaused(false);
        setBlocked(false);
        setEnded(false);
      }),
      on("pause", () => setPaused(true)),
      on("timeupdate", () => {
        const now = video.currentTime;
        setTime((t) => (Math.floor(t * 2) === Math.floor(now * 2) ? t : now));
      }),
      on("durationchange", () => Number.isFinite(video.duration) && setDuration(video.duration)),
      on("waiting", () => setWaiting(true)),
      on("playing", () => setWaiting(false)),
      on("canplay", () => {
        setWaiting(false);
        setCanPlay(true);
      }),
      on("seeking", () => setWaiting(true)),
      on("seeked", () => {
        setWaiting(false);
        // Scrubbing back from the end, paused: Up next's countdown is over, and nothing advances the room.
        setEnded(video.ended);
      }),
      on("ended", () => setEnded(true)),
      on("volumechange", () => setMuted(video.muted)),
    ];
    return () => offs.forEach((off) => off());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [video]);

  useEffect(() => {
    if (video) video.volume = volume;
    localStorage.setItem(STORAGE.volume, String(volume));
  }, [video, volume]);

  return { paused, time, setTime, duration, waiting, canPlay, volume, setVolume, muted, ended };
}

/** Once the stream is ready, whoever started it presses play for everyone. */
export function useAutoStart(video: HTMLVideoElement | null, room: RoomData, online: Member[], me: Me, sync: Sync, setBlocked: (blocked: boolean) => void) {
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!video || autoStarted.current) return;
    const p = room.playback;
    // Whoever picked this presses play for everyone. If they aren't in the player, the first person
    // who is does it instead, so nobody sits waiting.
    const watchers = online.filter((x) => x.watching).sort((a, b) => a._id.localeCompare(b._id));
    const pickerWatching = !!p.by && watchers.some((x) => x._id === p.by);
    const iAmStarter = pickerWatching ? p.by === me._id : (watchers[0]?._id ?? me._id) === me._id;
    if (p.action !== "ready" || p.playing || !iAmStarter) return;
    const start = () => {
      if (autoStarted.current) return;
      autoStarted.current = true;
      video.play().then(
        () => sync.send("play", true, video.currentTime),
        () => setBlocked(true),
      );
    };
    if (video.readyState >= 3) start();
    else {
      video.addEventListener("canplay", start, { once: true });
      return () => video.removeEventListener("canplay", start);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [video, room.playback.seq]);
}

/**
 * True once `on` has lasted `ms`. A skip inside what's buffered lands in a tenth of a second or two; a spinner that
 * shows for that long only flickers over it, so the wait has to last before it says anything.
 */
export function useLasting(on: boolean, ms: number) {
  const [lasting, setLasting] = useState(false);
  useEffect(() => {
    if (!on) return;
    const id = setTimeout(() => setLasting(true), ms);
    // The wait is over: the next one starts from nothing again.
    return () => {
      clearTimeout(id);
      setLasting(false);
    };
  }, [on, ms]);
  return on && lasting;
}
