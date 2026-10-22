// Subtitles: the options for this file, the one picked (or the profile's language), its cues, and the line on screen.
// Two kinds: the file's own tracks, which mpv draws in Krida for Windows, and OpenSubtitles, which Krida draws itself.
import { useEffect, useMemo, useState } from "react";
import type { Me } from "../../data/session";
import type { RoomData } from "../party";
import type { MpvVideo } from "./desktop";
import { bestSubtitles, cuesAt, loadCues, useSubtitleOptions, type Cue, type FileSubtitle } from "./subtitles";

export function useSubtitles(video: HTMLVideoElement | null, room: RoomData, me: Me, mpv: MpvVideo | null) {
  const m = room.media!;
  const stream = room.stream!;
  // Subtitles are indexed by IMDb; anime episodes look them up through their IMDb mapping.
  const subtitleId = m.ref
    ? m.ref.season !== undefined && m.ref.episode !== undefined
      ? `${m.ref.imdbId}:${m.ref.season}:${m.ref.episode}`
      : m.ref.imdbId
    : m.videoId;
  const subs = useSubtitleOptions(m.type, subtitleId, stream.osHash, stream.size);
  const fileSubs: FileSubtitle[] = useMemo(
    () => stream.subtitles.map((t, i) => ({ id: `file:${i + 1}`, lang: t.language, title: t.title })),
    [stream.subtitles],
  );
  // The browser plays TorBox's conversion, which drops the file's tracks: only the app can show them.
  const filePlayable = mpv !== null;
  const [subPick, setSubPick] = useState<string | null | undefined>(undefined); // undefined = automatic
  const [subOffset, setSubOffset] = useState(0);
  const bestIn = (lang: string) => bestSubtitles(lang, filePlayable ? fileSubs : [], subs);
  const autoSub = me.prefs.subLang ? bestIn(me.prefs.subLang) : null;
  const subId = subPick === undefined ? autoSub : subPick;
  const subOption = subs?.find((s) => s.id === subId);
  const fileTrack = filePlayable && subId?.startsWith("file:") ? Number(subId.slice(5)) : null;
  // mpv keeps its subtitle track from one file to the next, so each file loaded gets this player's choice again.
  useEffect(() => {
    if (!mpv) return;
    const apply = () => mpv.setSubtitles(fileTrack, fileTrack ? subOffset : 0);
    if (mpv.readyState > 0) apply();
    mpv.addEventListener("loadedmetadata", apply);
    return () => mpv.removeEventListener("loadedmetadata", apply);
  }, [mpv, fileTrack, subOffset]);
  const [cues, setCues] = useState<Cue[]>([]);
  const [subError, setSubError] = useState(false);
  useEffect(() => {
    setCues([]);
    setSubError(false);
    if (!subOption) return;
    let alive = true;
    loadCues(subOption.url).then(
      (c) => alive && setCues(c),
      () => alive && setSubError(true),
    );
    return () => {
      alive = false;
    };
  }, [subOption]);
  const [cueHtml, setCueHtml] = useState("");
  useEffect(() => {
    if (!video || cues.length === 0) {
      setCueHtml("");
      return;
    }
    let frame = 0;
    let last = "";
    const tick = () => {
      const html = cuesAt(cues, video.currentTime - subOffset)
        .map((c) => c.html)
        .join("<br>");
      if (html !== last) {
        last = html;
        setCueHtml(html);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [video, cues, subOffset]);
  /** C on the keyboard: off, or back on in your language (English when none is set). */
  const toggle = () => setSubPick(subId ? null : bestIn(me.prefs.subLang ?? "eng"));
  return { subs, fileSubs, filePlayable, subId, setSubPick, toggle, subOffset, setSubOffset, subError, cueHtml };
}
