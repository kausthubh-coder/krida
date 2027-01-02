import { parseDuration } from "./parse";
import { namesEpisode, type RankContext } from "./rank";
import type { TorboxTorrent } from "./downloads";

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

/** Why a copy of a title didn't start, so a failed Play can say what happened to each copy it tried. */
export type FailKind = "slow" | "notCached" | "wrongFile" | "brokenLink" | "unreachable" | "torbox";

export class SourceError extends Error {
  readonly kind?: FailKind;
  constructor(message: string, kind?: FailKind) {
    super(message);
    this.kind = kind;
  }
}

/**
 * AIOStreams gave no list: busy, down, or every addon behind it failed. Worth asking once more, and then using the
 * list it gave earlier.
 */
export class NoList extends SourceError {}

/** A link its host says is gone (404 or 410). Play skips it until the title's list is fetched again. */
export class UnavailableSource extends SourceError {}

/** Nothing worth playing is on TorBox yet, though a copy could be downloaded: Play offers Get it instead. */
export class NotOnTorbox extends SourceError {}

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
/** The slowest list measured took 9.6 s (October 2026); two tries and the wait between stay inside FETCH_TTL_MS. */
const LIST_TIMEOUT_MS = 20_000;

export type RawSource = {
  url: string;
  name: string;
  description: string;
  filename?: string;
  size?: number;
  /** The addon's `behaviorHints.bingeGroup`: AIOStreams' "addon|resolution|quality|release group", the same on every
   * episode, so the next episode can play the same kind of file (see `chosenCandidates` in engine.ts). */
  bingeGroup?: string;
  unavailable?: boolean;
};

const busy = () => new NoList("AIOStreams is busy right now. Try again in a minute.");
const RATE_LIMIT_CLIP = /rate-limit-exceeded/i;
const notAnswering = () => new NoList("AIOStreams isn’t answering right now. Try again in a few minutes.");

/**
 * AIOStreams reports a rate limit, or addons that failed, as "streams" with no link and an HTTP 200. With nothing
 * else in the list, that's no answer rather than a title with no sources.
 */
function problemsInstead(streams: any[]) {
  const problems = streams.filter((s) => s.streamData?.type === "error").map((s) => s.streamData.error ?? {});
  if (problems.length === 0) return undefined;
  console.error("aiostreams problems", JSON.stringify(problems).slice(0, 300));
  if (problems.some((p) => /rate.?limit/i.test(`${p.title} ${p.description}`))) return busy();
  const addons = [...new Set(problems.map((p) => String(p.title ?? "").replace(/^\[[^\]]*\]\s*/, "").trim()))].filter(Boolean);
  if (addons.length === 0 || addons.includes("AIOStreams")) return notAnswering();
  return new NoList(`AIOStreams’ sources didn’t answer (${addons.slice(0, 3).join(", ")}). Try again in a minute.`);
}

export async function fetchSources(type: string, videoId: string): Promise<RawSource[]> {
  const base = await aioManifestBase();
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), LIST_TIMEOUT_MS);
  let streams: any[];
  try {
    const res = await fetch(`${base}/stream/${type}/${encodeURIComponent(videoId)}.json`, { signal: abort.signal });
    if (!res.ok) {
      console.error("aiostreams stream", res.status, (await res.text().catch(() => "")).slice(0, 300));
      cachedEncryptedPassword = undefined;
      if (res.status === 429) throw busy();
      if (res.status >= 500) throw notAnswering();
      throw new SourceError(`AIOStreams answered ${res.status}. Try again in a moment.`);
    }
    streams = ((await res.json()) as { streams?: any[] }).streams ?? [];
  } catch (error) {
    if (error instanceof SourceError) throw error;
    // Unreachable, too slow, or a page that isn't JSON.
    console.error("aiostreams stream", error instanceof Error ? error.message : error);
    throw notAnswering();
  } finally {
    clearTimeout(timer);
  }
  // ElfHosted's own rate limit answers with a clip saying so, listed as a stream (checked November 2026).
  const limited = streams.some((s) => typeof s.url === "string" && RATE_LIMIT_CLIP.test(s.url));
  const playable = streams.filter((s) => typeof s.url === "string" && !RATE_LIMIT_CLIP.test(s.url));
  if (playable.length === 0) {
    if (limited) throw busy();
    const problem = problemsInstead(streams);
    if (problem) throw problem;
  }
  // The addon already sorts by the user's preferences; past the top results nobody scrolls.
  return playable
    .slice(0, MAX_SOURCES)
    .map((s) => ({
      url: s.url as string,
      name: String(s.name ?? ""),
      description: String(s.description ?? s.title ?? ""),
      filename: s.behaviorHints?.filename,
      size: typeof s.behaviorHints?.videoSize === "number" ? s.behaviorHints.videoSize : undefined,
      bingeGroup: typeof s.behaviorHints?.bingeGroup === "string" ? s.behaviorHints.bingeGroup : undefined,
    }));
}

// ---------- TorBox ----------

async function torbox(path: string, signal?: AbortSignal) {
  const res = await fetch(`${torboxApi()}${path}`, { headers: { authorization: `Bearer ${torboxKey()}` }, signal });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.success) {
    const detail = body?.detail || body?.error || `HTTP ${res.status}`;
    throw new SourceError(`TorBox: ${detail}`, "torbox");
  }
  return body.data;
}

async function torboxPost(path: string, body: Record<string, unknown>) {
  const res = await fetch(`${torboxApi()}${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${torboxKey()}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) throw new SourceError(`TorBox: ${data?.detail || data?.error || `HTTP ${res.status}`}`, "torbox");
  return data.data;
}

/** Every torrent on the account, fresh rather than TorBox's few-seconds cache: one call however many are followed. */
export async function torboxTorrents(): Promise<(TorboxTorrent & { name?: string; size?: number; created_at?: string })[]> {
  return ((await torbox("/torrents/mylist?bypass_cache=true")) as any[]) ?? [];
}

/** The account's web downloads: the owner's own files, which the Mac mini's krida-files job puts there. */
export async function torboxWebDownloads(): Promise<TorboxWebDownload[]> {
  return ((await torbox("/webdl/mylist?bypass_cache=true")) as TorboxWebDownload[]) ?? [];
}

/** Asks TorBox to fetch a link (a host it supports) into the account's web downloads; its id. */
export async function addWebDownload(link: string, name?: string): Promise<number> {
  const form = new FormData();
  form.set("link", link);
  if (name) form.set("name", name);
  const res = await fetch(`${torboxApi()}/webdl/createwebdownload`, { method: "POST", headers: { authorization: `Bearer ${torboxKey()}` }, body: form });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.success) throw new SourceError(`TorBox: ${body?.detail || body?.error || `HTTP ${res.status}`}`, "torbox");
  return Number(body.data.webdownload_id);
}

/** Deletes one of the owner's web downloads from TorBox; one already gone counts as deleted. */
export async function removeWebDownload(id: number) {
  await torboxPost("/webdl/controlwebdownload", { webdl_id: id, operation: "delete" }).catch((error) => {
    if (!/not found|does not exist/i.test(error instanceof Error ? error.message : "")) throw error;
  });
}

/** One web download, or undefined once TorBox no longer has it. */
export async function torboxWebDownload(id: number): Promise<TorboxWebDownload | undefined> {
  const res = await fetch(`${torboxApi()}/webdl/mylist?bypass_cache=true&id=${id}`, { headers: { authorization: `Bearer ${torboxKey()}` } });
  const body = await res.json().catch(() => null);
  if (res.status === 404 || body?.error === "ITEM_NOT_FOUND") return undefined;
  if (!res.ok || !body?.success) throw new SourceError(`TorBox: ${body?.detail || `HTTP ${res.status}`}`, "torbox");
  return body.data;
}

/** One of the owner's files' own link (Range reads of the original). It carries the account key: owner only. */
export async function webFileLink(webdlId: number, fileId: number) {
  return String(await torbox(`/webdl/requestdl?token=${torboxKey()}&web_id=${webdlId}&file_id=${fileId}&redirect=false`));
}

export type TorboxWebDownload = {
  id: number;
  name?: string;
  created_at?: string;
  download_finished?: boolean;
  download_state?: string;
  progress?: number;
  files?: { id: number; short_name?: string; size: number; mimetype?: string }[];
};

/** Frees the slot of a copy that stalled or lost its race. A torrent already gone counts as removed. */
export async function removeTorrent(torrentId: number) {
  await torboxPost("/torrents/controltorrent", { torrent_id: torrentId, operation: "delete" }).catch((error) => {
    if (!/not found|does not exist/i.test(error instanceof Error ? error.message : "")) throw error;
  });
}

/** How long TorBox gets to see a torrent it has just accepted: up to 2.5 s when measured (December 2026). */
const LISTED_WAIT_MS = 4_000;
const LISTED_POLL_MS = 200;

/** Asks about a torrent added a moment ago. TorBox can say "Item not found" at first, so that's asked again. */
export async function onceListed<T>(ask: () => Promise<T>): Promise<T> {
  const until = Date.now() + LISTED_WAIT_MS;
  for (;;) {
    try {
      return await ask();
    } catch (error) {
      if (!(error instanceof SourceError) || !/not.found/i.test(error.message) || Date.now() > until) throw error;
      await new Promise((resolve) => setTimeout(resolve, LISTED_POLL_MS));
    }
  }
}

/**
 * Puts a torrent TorBox already holds on the account by its hash: its id, or undefined when TorBox doesn't take it.
 * One it doesn't hold is refused rather than downloaded.
 */
async function addCached(hash: string, signal: AbortSignal): Promise<number | undefined> {
  const form = new FormData();
  form.set("magnet", `magnet:?xt=urn:btih:${hash}`);
  form.set("add_only_if_cached", "true");
  form.set("allow_zip", "false"); // A big pack zipped has no video file to play.
  const res = await fetch(`${torboxApi()}/torrents/createtorrent`, {
    method: "POST", headers: { authorization: `Bearer ${torboxKey()}` }, body: form, signal,
  });
  const body = await res.json().catch(() => null);
  return res.ok && body?.success && body.data?.torrent_id ? Number(body.data.torrent_id) : undefined;
}

/** One torrent on the account, or undefined once TorBox no longer has it. A few hundred bytes, unlike the whole list. */
export async function torboxTorrent(id: number): Promise<TorboxTorrent | undefined> {
  const res = await fetch(`${torboxApi()}/torrents/mylist?bypass_cache=true&id=${id}`, { headers: { authorization: `Bearer ${torboxKey()}` } });
  const body = await res.json().catch(() => null);
  if (res.status === 404 || body?.error === "ITEM_NOT_FOUND") return undefined;
  if (!res.ok || !body?.success) throw new SourceError(`TorBox: ${body?.detail || `HTTP ${res.status}`}`, "torbox");
  return body.data;
}

/**
 * Hands a copy TorBox doesn't have to TorBox. AIOStreams' links are sealed, so the copy's own link does it: the addon
 * behind it adds the torrent and answers with a placeholder clip (checked November 2026: MediaFusion took 9 s, then
 * ElfHosted's "slate"). The torrent is found by the hash Comet's and StremThru's redirects carry, which also finds one
 * TorBox already had (an earlier try whose answer came too late); MediaFusion's are sealed, so its copy is the one that
 * wasn't on the account `before` (ids from `torboxTorrents`). Until TorBox reads a torrent's metadata its name is its
 * hash and its size -1, so a listing's name or size only finds one that was already there.
 */
export async function handToTorbox(source: RawSource, before: Set<number>) {
  let url = source.url;
  let hash: string | undefined;
  for (let hop = 0; hop < 5; hop++) {
    const res = await fetch(url, { redirect: "manual", headers: { range: "bytes=0-0" }, signal: AbortSignal.timeout(60_000) }).catch(() => null);
    // A service slow to answer often adds the torrent anyway (Oohalu Gusagusalade, November 2026): with its hash
    // known, TorBox's list says whether it did.
    if (!res) {
      if (hash) break;
      throw new SourceError("AIOStreams couldn’t be reached", "unreachable");
    }
    await res.body?.cancel();
    const location = res.headers.get("location");
    if (!location) {
      if (res.status >= 400) throw new SourceError(`The copy’s link answered ${res.status}`, "brokenLink");
      break;
    }
    url = new URL(location, url).toString();
    hash ??= hashIn(url);
    // The placeholder clip: the torrent is on TorBox by now.
    if (/slate\./.test(new URL(url).host)) break;
  }
  const list = await torboxTorrents();
  const added = list.filter((t) => !before.has(t.id)).sort((a, b) => Date.parse(b.created_at ?? "") - Date.parse(a.created_at ?? ""));
  const named = (t: { name?: string }) => !!source.filename && !!t.name && simpleName(source.filename) === simpleName(t.name);
  const sized = (t: { size?: number }) => !!source.size && !!t.size && Math.abs(t.size - source.size) / source.size < 0.02;
  const torrent = hash
    ? list.find((t) => (t.hash ?? t.name)?.toLowerCase() === hash)
    : (added[0] ?? list.find((t) => named(t) && sized(t)));
  if (!torrent) throw new SourceError("TorBox didn’t take this copy.", "notCached");
  const known = hash ?? torrent.hash ?? (/^[a-f0-9]{40}$/i.test(torrent.name ?? "") ? torrent.name : undefined);
  // What's on the account now, so the next copy handed over is told apart the same way.
  return { torrentId: torrent.id, hash: known?.toLowerCase(), after: new Set(list.map((t) => t.id)) };
}

/** The info hash a service's playback address names, as a path segment of 40 hex digits. */
const hashIn = (url: string) => new URL(url).pathname.split("/").find((segment) => /^[a-f0-9]{40}$/i.test(segment))?.toLowerCase();

/**
 * A copy's info hash without handing it to TorBox: AIOStreams' own link only redirects to the service's, which is what
 * adds the torrent, so its first step adds nothing (checked November 2026). Comet's and StremThru's addresses name
 * the hash; MediaFusion's are sealed, and give undefined.
 */
export async function hashOfLink(url: string) {
  const res = await fetch(url, { redirect: "manual", headers: { range: "bytes=0-0" }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
  await res?.body?.cancel();
  const location = res?.headers.get("location");
  return location ? hashIn(new URL(location, url).toString()) : undefined;
}

/**
 * How many are sharing each copy right now, from opentrackr's scrape, the biggest public tracker, over HTTP (a Convex
 * action can't send UDP). On November 4, 2026 it agreed with four UDP trackers on all 28 copies Krida had tried: the
 * one it counted 5 sharers for downloaded, and none of the 27 it counted none for got past 2%. Missing when it didn't
 * answer, so nothing is skipped on its silence.
 */
export async function sharersOf(hashes: string[]): Promise<Map<string, number> | undefined> {
  if (hashes.length === 0) return new Map();
  const query = hashes.map((h) => `info_hash=${h.match(/../g)!.map((b) => `%${b}`).join("")}`).join("&");
  const res = await fetch(`http://tracker.opentrackr.org:1337/scrape?${query}`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!res?.ok) return undefined;
  return scrapeCounts(new Uint8Array(await res.arrayBuffer()), hashes);
}

/** Sharers per hash from a tracker's scrape answer (bencoded: each 20-byte hash, then `d8:completei<n>e…`). */
export function scrapeCounts(body: Uint8Array, hashes: string[]) {
  const text = Array.from(body, (b) => String.fromCharCode(b)).join("");
  const counts = new Map<string, number>();
  for (const hash of hashes) {
    const raw = hash.match(/../g)!.map((b) => String.fromCharCode(parseInt(b, 16))).join("");
    const at = text.indexOf(`20:${raw}`);
    // A hash the tracker has never seen isn't in its answer: nobody shares it.
    const complete = at === -1 ? null : /^d8:completei(\d+)e/.exec(text.slice(at + 23));
    counts.set(hash, complete ? Number(complete[1]) : 0);
  }
  return counts;
}

const simpleName = (name: string) => name.toLowerCase().replace(/\.(mkv|mp4|avi|m4v)$/, "").replace(/[^a-z0-9]+/g, "");

/** A source that didn't reach TorBox within its time: the next copy is tried. `host` is the step it was waiting on. */
export class SlowSource extends SourceError {
  readonly host: string;
  readonly ms: number;
  constructor(host: string, ms: number) {
    super(`${host} didn't reach TorBox in ${Math.round(ms / 1000)} s`, "slow");
    this.host = host;
    this.ms = ms;
  }
}

/**
 * Follow the addon's playback redirects just far enough to learn which TorBox torrent and file it
 * points at, or to the file's hash, which is quicker to hand to TorBox directly. We never download the video here. `episode` picks the file out of a season pack when the addon
 * doesn't name it. Past `limitMs` it gives up with SlowSource: a service adding a file to TorBox can hold its
 * redirect for a minute (StremThru held one for 62 s while another copy of the episode answered in 2 s). It carries
 * on without us, so that copy is quick next time. `onTimed` hears how long each service took, for the failure log.
 */
export async function resolveToTorbox(
  source: RawSource,
  episode: RankContext,
  { limitMs, onTimed }: { limitMs?: number; onTimed?: (host: string, ms: number) => void } = {},
) {
  const started = Date.now();
  const abort = new AbortController();
  const timer = limitMs === undefined ? undefined : setTimeout(() => abort.abort(), limitMs);
  const timed = async <T>(host: string, run: () => Promise<T>) => {
    const t0 = Date.now();
    try {
      return await run();
    } catch (error) {
      if (abort.signal.aborted) throw new SlowSource(host, Date.now() - started);
      throw error;
    } finally {
      onTimed?.(host, Date.now() - t0);
    }
  };
  try {
    return await findTorrent(source, episode, abort.signal, timed);
  } finally {
    clearTimeout(timer);
  }
}

async function findTorrent(
  source: RawSource,
  episode: RankContext,
  signal: AbortSignal,
  timed: <T>(host: string, run: () => Promise<T>) => Promise<T>,
): Promise<{ torrentId: number; fileId: number; hash?: string; /** Put on TorBox just now, by its hash. */ added?: boolean }> {
  let url = source.url;
  let hash: string | undefined;
  let torrentId: number | undefined;
  let triedHash = false;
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
    const direct = !triedHash && hashIn(url);
    if (direct) {
      triedHash = true;
      const found = await timed("api.torbox.app", () => addByHash(direct, source, episode, signal));
      if (found) return found;
    }
    const res = await timed(parsed.host, async () => {
      const res = await fetch(url, { redirect: "manual", headers: { range: "bytes=0-0" }, signal }).catch((error) => {
        if (signal.aborted) throw error;
        throw new SourceError(`${parsed.host} couldn't be reached`, "unreachable");
      });
      await res.body?.cancel();
      return res;
    });
    const location = res.headers.get("location");
    if (!location) {
      if (res.status === 404 || res.status === 410) throw new UnavailableSource(`${parsed.hostname} answered ${res.status}`, "brokenLink");
      if (res.status >= 400) throw new SourceError(`The source answered ${res.status}`, "brokenLink");
      break;
    }
    url = new URL(location, url).toString();
  }

  // No direct ids in the redirect chain: find the torrent the addon just added to TorBox.
  const list = (await timed("api.torbox.app", () => torbox("/torrents/mylist?bypass_cache=true", signal))) as any[];
  const torrent =
    (torrentId !== undefined && list.find((t) => t.id === torrentId)) ||
    (hash && list.find((t) => t.hash?.toLowerCase() === hash)) ||
    list.find((t) => t.files?.some((f: any) => source.filename && f.short_name === source.filename));
  if (!torrent) throw new SourceError("This source didn't reach TorBox. It may not be cached.", "notCached");
  return { torrentId: torrent.id as number, fileId: fileOf(torrent.files ?? [], source, episode), hash: torrent.hash as string };
}

/**
 * The copy put on TorBox by the hash its addon's link names, without the addon: Comet took 1 to 2 s to do the same and
 * then the account's whole list (8 MB, 1,000 torrents) another 2 s to read, against 0.5 to 1 s for these two calls
 * (December 2026). Undefined when TorBox won't have it this way; the addon's link is followed then, as for MediaFusion's,
 * whose hashes are sealed.
 */
async function addByHash(hash: string, source: RawSource, episode: RankContext, signal: AbortSignal) {
  let torrent: { files?: any[] };
  let torrentId: number | undefined;
  try {
    torrentId = await addCached(hash, signal);
    if (torrentId === undefined) return undefined;
    torrent = await onceListed(() => torbox(`/torrents/mylist?bypass_cache=true&id=${torrentId}`, signal));
  } catch (error) {
    if (signal.aborted) throw error;
    return undefined;
  }
  if (!torrent?.files?.length) return undefined;
  return { torrentId, fileId: fileOf(torrent.files, source, episode), hash, added: true };
}

/** The file inside a torrent that a listing is about. */
function fileOf(files: any[], source: RawSource, episode: RankContext): number {
  const file =
    files.find((f) => source.size && f.size === source.size) ??
    files.find((f) => source.filename && f.short_name === source.filename) ??
    videoFile(files, episode);
  if (!file) throw new SourceError("Couldn't find the video file inside this torrent", "wrongFile");
  return file.id;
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
  if (named.length === 0) throw new SourceError("This source doesn't have this episode", "wrongFile");
  return named.sort((a, b) => b.size - a.size)[0];
}

/** TorBox's HLS stream of one file: a torrent's, or (`webdownload`) one of the owner's own files (convex/myFiles.ts). */
export async function createStream(id: number, fileId: number, type: "torrent" | "webdownload" = "torrent") {
  const data = await torbox(`/stream/createstream?id=${id}&file_id=${fileId}&type=${type}&scrobbling_enabled=false`);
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
