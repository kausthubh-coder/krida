// In Krida for Windows, mpv plays the stream's own file under the page instead of a <video> playing TorBox's HLS:
// HEVC, HDR and Dolby Vision, every audio codec, at the file's full quality, decoded on the GPU.
import { useEffect, useRef, useState } from "react";
import { useAction } from "convex/react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { desktopApp, type DesktopApp } from "../../data/desktop";

/** What the app reports from mpv (desktop/src-tauri/src/mpv.rs): a property that changed, or an event. */
export type MpvMessage = {
  name?: string;
  value?: unknown;
  event?: string;
  /** mpv's position when it sent this, in seconds. */
  time?: number | null;
  reason?: string | null;
};

const HAVE_METADATA = 1;
const HAVE_CURRENT_DATA = 2;
const HAVE_ENOUGH_DATA = 4;

/**
 * mpv, dressed as the <video> element the player drives: the properties, methods and events it uses, so party sync,
 * skips, Up next and the controls work unchanged. Setting something asks mpv and takes effect here at once, as it does
 * on the element; mpv's reports then confirm it. mpv reports time four times a second; between reports it's counted on.
 */
export class MpvVideo extends EventTarget {
  paused = true;
  ended = false;
  seeking = false;
  duration = NaN;
  readyState = 0;
  /** Always 0: the picture isn't in the page, so the timeline's preview can't copy frames from it (framePreview.ts). */
  readonly videoWidth = 0;
  readonly videoHeight = 0;
  /** No picture-in-picture: the picture is mpv's window, not the page's. */
  readonly disablePictureInPicture = true;
  private position = 0;
  private positionAt = 0;
  private rate = 1;
  private level = 1;
  private mute = false;
  private stalled = false;
  private cachedTo = 0;
  private app: DesktopApp;
  private now: () => number;

  constructor(app: DesktopApp, now: () => number = () => performance.now()) {
    super();
    this.app = app;
    this.now = now;
    this.positionAt = now();
  }

  /** Listens to mpv; returns how to stop. */
  attach() {
    let unlisten: (() => void) | null = null;
    let attached = true;
    void this.app.event.listen<MpvMessage>("mpv", (e) => this.receive(e.payload)).then((off) => {
      if (attached) unlisten = off;
      else off();
    });
    return () => {
      attached = false;
      unlisten?.();
    };
  }

  load(url: string, { start, aid, title }: { start: number; aid: number; title: string }) {
    Object.assign(this, { paused: true, ended: false, seeking: false, stalled: false, readyState: 0, duration: NaN, cachedTo: 0 });
    this.position = Math.max(0, start);
    this.positionAt = this.now();
    return this.app.core.invoke("mpv_load", { url, start: this.position, paused: true, aid, title });
  }

  stop() {
    void this.app.core.invoke("mpv_stop").catch(() => {});
  }

  /** Switches the audio track in place (mpv counts from 1), keeping the position and what's buffered. */
  setAudio(aid: number) {
    this.set("aid", aid);
  }

  /** Shows one of the file's own subtitle tracks (from 1), shifted by `delay` seconds, or none. */
  setSubtitles(sid: number | null, delay: number) {
    this.set("sid", sid ?? "no");
    this.set("sub-delay", delay);
  }

  get currentTime() {
    if (!this.advancing()) return this.position;
    const t = this.position + ((this.now() - this.positionAt) / 1000) * this.rate;
    return Number.isFinite(this.duration) ? Math.min(t, this.duration) : t;
  }

  set currentTime(t: number) {
    this.position = Math.max(0, t);
    this.positionAt = this.now();
    this.ended = false;
    if (!this.seeking) {
      this.seeking = true;
      this.emit("seeking");
    }
    void this.app.core.invoke("mpv_seek", { time: this.position }).catch(() => {});
  }

  get playbackRate() {
    return this.rate;
  }

  set playbackRate(rate: number) {
    if (rate === this.rate) return;
    this.rebase();
    this.rate = rate;
    this.set("speed", rate);
  }

  get volume() {
    return this.level;
  }

  set volume(level: number) {
    if (level === this.level) return;
    this.level = level;
    this.set("volume", Math.round(level * 100));
    this.emit("volumechange");
  }

  get muted() {
    return this.mute;
  }

  set muted(mute: boolean) {
    if (mute === this.mute) return;
    this.mute = mute;
    this.set("mute", mute);
    this.emit("volumechange");
  }

  /** From here to the end of what mpv holds, as the one range the timeline draws. */
  get buffered() {
    return { length: 1, start: () => this.currentTime, end: () => Math.max(this.cachedTo, this.currentTime) };
  }

  play() {
    if (this.paused) {
      this.rebase();
      this.paused = false;
      this.emit("play");
      if (this.readyState >= HAVE_ENOUGH_DATA && !this.stalled) this.emit("playing");
      this.set("pause", false);
    }
    return Promise.resolve();
  }

  pause() {
    if (this.paused) return;
    this.rebase();
    this.paused = true;
    this.emit("pause");
    this.set("pause", true);
  }

  receive(m: MpvMessage) {
    // Until a seek lands, mpv's reports still carry where it was.
    if (typeof m.time === "number" && !this.seeking) {
      this.position = m.time;
      this.positionAt = this.now();
    }
    switch (m.event ?? m.name) {
      case "time-pos":
        this.emit("timeupdate");
        break;
      case "pause": {
        const paused = m.value === true;
        if (paused === this.paused) break;
        this.rebase();
        this.paused = paused;
        this.emit(paused ? "pause" : "play");
        if (!paused && this.readyState >= HAVE_ENOUGH_DATA && !this.stalled) this.emit("playing");
        break;
      }
      case "duration":
        if (typeof m.value === "number") {
          this.duration = m.value;
          this.emit("durationchange");
        }
        break;
      case "paused-for-cache": {
        const stalled = m.value === true;
        if (stalled === this.stalled) break;
        this.rebase();
        this.stalled = stalled;
        if (stalled) {
          this.readyState = HAVE_CURRENT_DATA;
          this.emit("waiting");
        } else {
          this.readyState = HAVE_ENOUGH_DATA;
          this.emit("canplay");
          if (!this.paused) this.emit("playing");
        }
        break;
      }
      case "eof-reached":
        if (m.value === true && !this.ended) {
          this.rebase();
          this.ended = true;
          this.paused = true;
          this.emit("pause");
          this.emit("ended");
        } else if (m.value === false) this.ended = false;
        break;
      case "volume":
        if (typeof m.value === "number" && m.value / 100 !== this.level) {
          this.level = m.value / 100;
          this.emit("volumechange");
        }
        break;
      case "mute":
        if (typeof m.value === "boolean" && m.value !== this.mute) {
          this.mute = m.value;
          this.emit("volumechange");
        }
        break;
      case "speed":
        if (typeof m.value === "number") {
          this.rebase();
          this.rate = m.value;
        }
        break;
      case "demuxer-cache-time":
        this.cachedTo = typeof m.value === "number" ? m.value : 0;
        break;
      case "file-loaded":
        this.readyState = HAVE_METADATA;
        this.emit("loadedmetadata");
        this.emit("durationchange");
        break;
      case "seek":
        if (!this.seeking) {
          this.rebase();
          this.seeking = true;
          this.emit("seeking");
        }
        break;
      // The first picture after loading or a seek is up.
      case "playback-restart": {
        const wasSeeking = this.seeking;
        this.seeking = false;
        if (typeof m.time === "number") this.position = m.time;
        this.positionAt = this.now();
        this.readyState = this.stalled ? HAVE_CURRENT_DATA : HAVE_ENOUGH_DATA;
        if (wasSeeking) this.emit("seeked");
        if (!this.stalled) {
          this.emit("canplay");
          if (!this.paused) this.emit("playing");
        }
        this.emit("timeupdate");
        break;
      }
      case "end-file":
        if (m.reason === "error") this.emit("error");
        break;
      // mpv itself stopped: closed, or crashed.
      case "exit":
        this.emit("error");
        break;
    }
  }

  private advancing() {
    return !this.paused && !this.seeking && !this.stalled && !this.ended && this.readyState >= HAVE_ENOUGH_DATA;
  }

  /** Fixes the counted-on position before something changes how it advances. */
  private rebase() {
    this.position = this.currentTime;
    this.positionAt = this.now();
  }

  private set(name: string, value: unknown) {
    void this.app.core.invoke("mpv_set", { name, value }).catch(() => {});
  }

  private emit(type: string) {
    this.dispatchEvent(new Event(type));
  }
}

/** mpv for this player in the app, listening while the player is open; null in a browser. */
export function useMpvVideo() {
  const [video] = useState(() => {
    const app = desktopApp();
    return app ? new MpvVideo(app) : null;
  });
  useEffect(() => video?.attach(), [video]);
  return video;
}

/** A link that fails again this soon after the last reload is given up on: the file itself won't play. */
const RELOAD_GAP_MS = 60_000;

/**
 * Plays the room's stream in mpv from where the room is, and stops it when the player closes. The page goes see-through
 * meanwhile, so the picture under it shows. TorBox's links run out after a few hours; one that stops working gets a
 * fresh link and picks up where it was.
 */
export function useDesktopStream({
  video,
  streamId,
  token,
  audio,
  title,
  startAt,
  setFatal,
}: {
  video: MpvVideo | null;
  streamId: Id<"streams">;
  token: string;
  audio: number;
  title: string;
  startAt: () => number;
  setFatal: (error: string | null) => void;
}) {
  const fileLink = useAction(api.desktop.fileLink);
  const audioRef = useRef(audio);
  audioRef.current = audio;
  const titleRef = useRef(title);
  titleRef.current = title;
  const startAtRef = useRef(startAt);
  startAtRef.current = startAt;

  useEffect(() => {
    if (!video) return;
    let alive = true;
    let lastLoad = 0;
    setFatal(null);
    document.documentElement.dataset.desktopVideo = "";
    const play = async (start: number) => {
      lastLoad = Date.now();
      const url = await fileLink({ token, streamId });
      if (!alive) return;
      if (!url) return setFatal("This stream isn’t available anymore.");
      await video.load(url, { start, aid: audioRef.current + 1, title: titleRef.current });
    };
    const fail = () => alive && setFatal("The stream stopped loading.");
    play(startAtRef.current()).catch(fail);
    const onError = () => {
      if (Date.now() - lastLoad < RELOAD_GAP_MS) return fail();
      const at = video.currentTime;
      const resume = !video.paused;
      play(at)
        .then(() => {
          if (resume) void video.play();
        })
        .catch(fail);
    };
    video.addEventListener("error", onError);
    return () => {
      alive = false;
      video.removeEventListener("error", onError);
      video.stop();
      delete document.documentElement.dataset.desktopVideo;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [video, streamId, token]);

  useEffect(() => {
    if (video && video.readyState > 0) video.setAudio(audio + 1);
  }, [video, audio]);
}
