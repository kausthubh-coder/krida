import { parseDuration } from "./parse";
import { namesEpisode, type RankContext } from "./rank";

// Convex provides process.env in every runtime; declared here so the web app's typecheck agrees.
declare const process: { env: Record<string, string | undefined> };

// The real services unless a local backend points elsewhere: `npm run regress` runs a stand-in for both, so playback
// can be walked without the owner's keys. Production and dev never set these.
const torboxApi = () => process.env.TORBOX_API_URL ?? "https://api.torbox.app/v1/api";
const introDbApi = () => process.env.INTRODB_API_URL ?? "https://api.introdb.app";

export function env(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name} on the Convex deployment`);
  return value;
}

export const torboxKey = () => env("TORBOX_API_KEY");

export class SourceError extends Error {}

// ---------- AIOStreams ----------

let cachedEncryptedPassword: string | undefined;

export async function aioManifestBase() {
  const base = env("AIOSTREAMS_URL").replace(/\/$/, "");
  const uuid = env("AIOSTREAMS_UUID");
  if (!cachedEncryptedPassword) {
    const auth = btoa(`${uuid}:${env("AIOSTREAMS_PASSWORD")}`);
    const res = await fetch(`${base}/api/v1/user`, { headers: { authorization: `Basic ${auth}` } });
    const body = await res.json().catch(() => null);
    const enc = body?.data?.encryptedPassword;
    if (!enc) console.error("aiostreams user lookup", res.status, JSON.stringify(body)?.slice(0, 300));
    if (!res.ok || !enc) throw new SourceError("Couldn't sign in to AIOStreams. Check its UUID and password.");
    cachedEncryptedPassword = enc as string;
  }
  return `${base}/stremio/${uuid}/${cachedEncryptedPassword}`;
}

const MAX_SOURCES = 150;

export type RawSource = {
  url: string;
  name: string;
  description: string;
  filename?: string;
  size?: number;
};

export async function fetchSources(type: string, videoId: string): Promise<RawSource[]> {
  const base = await aioManifestBase();
  const res = await fetch(`${base}/stream/${type}/${encodeURIComponent(videoId)}.json`);
  if (!res.ok) {
    console.error("aiostreams stream", res.status, (await res.text().catch(() => "")).slice(0, 300));
    cachedEncryptedPassword = undefined;
    throw new SourceError(`AIOStreams answered ${res.status}. Try again in a moment.`);
  }
  const body = (await res.json()) as { streams?: any[] };
  // The addon already sorts by the user's preferences; past the top results nobody scrolls.
  return (body.streams ?? [])
    .filter((s) => typeof s.url === "string")
    .slice(0, MAX_SOURCES)
    .map((s) => ({
      url: s.url as string,
      name: String(s.name ?? ""),
      description: String(s.description ?? s.title ?? ""),
      filename: s.behaviorHints?.filename,
      size: typeof s.behaviorHints?.videoSize === "number" ? s.behaviorHints.videoSize : undefined,
    }));
}

// ---------- TorBox ----------

async function torbox(path: string) {
  const res = await fetch(`${torboxApi()}${path}`, { headers: { authorization: `Bearer ${torboxKey()}` } });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.success) {
    const detail = body?.detail || body?.error || `HTTP ${res.status}`;
    throw new SourceError(`TorBox: ${detail}`);
  }
  return body.data;
}

/**
 * Follow the addon's playback redirects just far enough to learn which TorBox torrent and file it
 * points at. We never download the video here. `episode` picks the file out of a season pack when the addon
 * doesn't name it.
 */
export async function resolveToTorbox(source: RawSource, episode: RankContext) {
  let url = source.url;
  let hash: string | undefined;
  let torrentId: number | undefined;
  for (let hop = 0; hop < 8; hop++) {
    const parsed = new URL(url);
    const torrent = parsed.searchParams.get("torrent_id");
    const fileId = parsed.searchParams.get("file_id");
    if (parsed.host === "api.torbox.app" && torrent) {
      if (fileId !== null) return { torrentId: Number(torrent), fileId: Number(fileId), hash };
      // A torrent without its file: file 0 of a season pack is episode 1, so find the file below.
      torrentId = Number(torrent);
      break;
    }
    hash ??= /\b[a-f0-9]{40}\b/i.exec(decodeURIComponent(url))?.[0]?.toLowerCase();
    if (/tb-cdn\.io$/.test(parsed.host)) break;
    const res = await fetch(url, { redirect: "manual", headers: { range: "bytes=0-0" } });
    await res.body?.cancel();
    const location = res.headers.get("location");
    if (!location) {
      if (res.status >= 400) throw new SourceError(`The source answered ${res.status}`);
      break;
    }
    url = new URL(location, url).toString();
  }

  // No direct ids in the redirect chain: find the torrent the addon just added to TorBox.
  const list = (await torbox("/torrents/mylist?bypass_cache=true")) as any[];
  const torrent =
    (torrentId !== undefined && list.find((t) => t.id === torrentId)) ||
    (hash && list.find((t) => t.hash?.toLowerCase() === hash)) ||
    list.find((t) => t.files?.some((f: any) => source.filename && f.short_name === source.filename));
  if (!torrent) throw new SourceError("This source didn't reach TorBox. It may not be cached.");
  const files: any[] = torrent.files ?? [];
  const file =
    files.find((f) => source.size && f.size === source.size) ??
    files.find((f) => source.filename && f.short_name === source.filename) ??
    videoFile(files, episode);
  if (!file) throw new SourceError("Couldn't find the video file inside this torrent");
  return { torrentId: torrent.id as number, fileId: file.id as number, hash: torrent.hash as string };
}

/**
 * The file to play when the addon didn't say which: a movie's biggest video, or the one an episode's name points
 * to. A pack without that episode fails, so the next source is tried rather than another episode playing.
 */
function videoFile(files: any[], episode: RankContext) {
  const videos = files.filter((f) => /video/.test(f.mimetype ?? ""));
  if (episode.type === "movie" || episode.episode === undefined || videos.length === 1)
    return videos.sort((a, b) => b.size - a.size)[0];
  const named = videos.filter((f) => namesEpisode(String(f.short_name ?? ""), episode));
  if (named.length === 0) throw new SourceError("This source doesn't have this episode");
  return named.sort((a, b) => b.size - a.size)[0];
}

export async function createStream(torrentId: number, fileId: number) {
  const data = await torbox(
    `/stream/createstream?id=${torrentId}&file_id=${fileId}&type=torrent&scrobbling_enabled=false`,
  );
  const meta = data.metadata ?? {};
  const video = meta.video ?? {};
  const intro = data.intro_information;
  // TorBox guesses intros several ways; only the one read from the file's own chapter marks is reliable.
  const chapterIntro =
    intro && typeof intro.end_time === "number" && intro.end_time > 0 && /chapter/i.test(String(intro.title ?? ""))
      ? { start: Number(intro.start_time) || 0, end: Number(intro.end_time), source: "chapters" }
      : undefined;
  return {
    chapterIntro,
    presignedToken: String(data.presigned_token),
    domain: String(data.domain),
    hash: data.hash ? String(data.hash) : undefined,
    duration: parseDuration(video.duration),
    width: typeof video.width === "number" ? video.width : undefined,
    height: typeof video.height === "number" ? video.height : undefined,
    videoCodec: video.codec ? String(video.codec) : undefined,
    size: typeof data.size === "number" ? data.size : undefined,
    osHash: data.open_subtitles_hash ? String(data.open_subtitles_hash) : undefined,
    audios: ((meta.audios ?? []) as any[]).map((a) => ({
      language: a.language ? String(a.language) : undefined,
      title: a.title ? String(a.title) : undefined,
      codec: a.codec ? String(a.codec) : undefined,
      channels: typeof a.channels === "number" ? a.channels : undefined,
    })),
    // The file's own subtitle tracks, in file order: track n is mpv's `sid` n. TorBox's browser stream can't carry
    // them (checked October 2026: its segments hold only H.264 and AAC), so only Krida for Windows shows them.
    subtitles: ((meta.subtitles ?? []) as any[]).map((s) => ({
      language: s.language ? String(s.language) : undefined,
      title: s.title ? String(s.title) : undefined,
      codec: s.codec ? String(s.codec) : undefined,
    })),
  };
}

type Segment = { start: number; end: number; source: string };

function segment(raw: any, maxLength: number): Segment | undefined {
  const start = Number(raw?.start_sec);
  const end = Number(raw?.end_sec);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > maxLength) return undefined;
  return { start, end, source: "introdb" };
}

/**
 * Crowd-verified intro, recap and outro (credits) times from introdb.app, for an episode or a movie.
 * Missing parts are simply undefined.
 */
export async function fetchSegments(imdbId: string, season?: number, episode?: number) {
  const params =
    season !== undefined && episode !== undefined
      ? `imdb_id=${encodeURIComponent(imdbId)}&season=${season}&episode=${episode}`
      : `imdb_id=${encodeURIComponent(imdbId)}&is_movie=true`;
  try {
    const res = await fetch(`${introDbApi()}/segments?${params}`);
    if (!res.ok) return {};
    const body = await res.json();
    return {
      intro: segment(body.intro, 600),
      recap: segment(body.recap, 600),
      outro: segment(body.outro, 1800),
    };
  } catch {
    return {};
  }
}

/** A file's download link, which reads the whole original file with Range. It carries the account key. */
export async function fileLink(torrentId: number, fileId: number) {
  return String(
    await torbox(`/torrents/requestdl?token=${torboxKey()}&torrent_id=${torrentId}&file_id=${fileId}&zip_link=false&redirect=false`),
  );
}

export function playlistUrl(domain: string, presignedToken: string, audio: number) {
  return `${domain}/stream/${presignedToken}/null/null/${audio}/`;
}
