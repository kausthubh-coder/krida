import { useEffect, useState } from "react";

const ADDON = "https://opensubtitles-v3.strem.io";

export type SubtitleOption = { id: string; url: string; lang: string };
/** One of the file's own tracks. `id` is "file:<n>", n being mpv's track number (from 1). */
export type FileSubtitle = { id: string; lang?: string; title?: string };

/** Signs and forced tracks only cover on-screen text and foreign lines, so they aren't picked for a language. */
const PARTIAL = /\b(forced|signs?|songs?)\b/i;

/** The best subtitles in a language: the file's own full track (timed to this very file), else OpenSubtitles. */
export function bestSubtitles(lang: string, fileTracks: FileSubtitle[], options: SubtitleOption[] | undefined) {
  return (
    fileTracks.find((t) => t.lang === lang && !PARTIAL.test(t.title ?? ""))?.id ??
    options?.find((s) => s.lang === lang)?.id ??
    null
  );
}
export type Cue = { start: number; end: number; html: string };

/** Subtitles from the OpenSubtitles addon. The file hash TorBox reports picks ones synced to this exact release. */
export function useSubtitleOptions(
  type: "movie" | "series",
  videoId: string,
  osHash?: string,
  size?: number,
) {
  const [options, setOptions] = useState<SubtitleOption[] | undefined>();
  useEffect(() => {
    let alive = true;
    setOptions(undefined);
    const extra = osHash && size ? `/videoHash=${osHash}&videoSize=${size}` : "";
    fetch(`${ADDON}/subtitles/${type}/${encodeURIComponent(videoId)}${extra}.json`)
      .then((r) => (r.ok ? r.json() : { subtitles: [] }))
      .then((body: { subtitles?: { id: string; url: string; lang: string }[] }) => {
        if (alive) setOptions((body.subtitles ?? []).map((s) => ({ id: String(s.id), url: s.url, lang: s.lang })));
      })
      .catch(() => alive && setOptions([]));
    return () => {
      alive = false;
    };
  }, [type, videoId, osHash, size]);
  return options;
}

const cueCache = new Map<string, Promise<Cue[]>>();

export function loadCues(url: string) {
  let hit = cueCache.get(url);
  if (!hit) {
    hit = fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`Subtitles answered ${r.status}`);
        return r.text();
      })
      .then(parseSubtitles);
    cueCache.set(url, hit);
    hit.catch(() => cueCache.delete(url));
  }
  return hit;
}

function toSeconds(stamp: string) {
  const m = /(?:(\d+):)?(\d{1,2}):(\d{1,2})[,.](\d{1,3})/.exec(stamp);
  if (!m) return NaN;
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, "0")) / 1000;
}

function escapeHtml(text: string) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Keep italics and line breaks; drop every other tag and any ASS override codes. */
function cueHtml(raw: string) {
  const italic = raw.replace(/<\s*i\s*>/gi, "\u0001").replace(/<\s*\/\s*i\s*>/gi, "\u0002");
  const plain = italic.replace(/<[^>]*>/g, "").replace(/\{\\[^}]*\}/g, "");
  return escapeHtml(plain)
    .replace(/\u0001/g, "<i>")
    .replace(/\u0002/g, "</i>")
    .trim()
    .replace(/\n/g, "<br>");
}

export function parseSubtitles(text: string): Cue[] {
  const blocks = text.replace(/\r/g, "").replace(/^﻿/, "").split(/\n{2,}/);
  const cues: Cue[] = [];
  for (const block of blocks) {
    const lines = block.split("\n");
    const timeIndex = lines.findIndex((l) => l.includes("-->"));
    if (timeIndex === -1) continue;
    const [a, b] = lines[timeIndex].split("-->");
    const start = toSeconds(a);
    const end = toSeconds(b);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    const html = cueHtml(lines.slice(timeIndex + 1).join("\n"));
    if (html) cues.push({ start, end, html });
  }
  return cues.sort((x, y) => x.start - y.start);
}

/** Every cue showing at time t (binary search to the first cue that could still be on screen). */
export function cuesAt(cues: Cue[], t: number) {
  let lo = 0;
  let hi = cues.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].end < t) lo = mid + 1;
    else hi = mid;
  }
  const out: Cue[] = [];
  for (let i = Math.max(0, lo - 3); i < cues.length && cues[i].start <= t; i++) {
    if (cues[i].end >= t && cues[i].start <= t) out.push(cues[i]);
  }
  return out;
}
