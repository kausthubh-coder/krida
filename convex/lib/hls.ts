import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { createStream, playlistUrl, torboxKey } from "./providers";

/**
 * How long TorBox gets to answer for a session made earlier. A first playlist takes 1.2 to 2 s; a session on a stream
 * server that's gone took 19 s to say so (December 2026), and a new session is quicker than that.
 */
const SESSION_LIMIT_MS = 6_000;

/** Sessions younger than this were good in practice, so warming one up doesn't replace it when TorBox has a bad moment. */
const SESSION_FRESH_MS = 3 * 60 * 60 * 1000;

const ask = (base: string, signal?: AbortSignal) =>
  fetch(`${base}playlist.m3u8?token=${torboxKey()}&scrobbling_enabled=False`, { signal });

/** TorBox's HLS playlist for one audio track of a prepared stream, starting a new session when its own has run out. */
export async function openPlaylist(ctx: ActionCtx, stream: Doc<"streams">, audio: number, renew = true) {
  let base = playlistUrl(stream.domain, stream.presignedToken, audio);
  let res = await ask(base, AbortSignal.timeout(SESSION_LIMIT_MS)).catch(() => null);
  if (!res?.ok && renew) {
    const { presignedToken, domain } = await createStream(stream.torrentId, stream.fileId);
    await ctx.runMutation(internal.engine.patchStream, { streamId: stream._id, presignedToken, domain });
    base = playlistUrl(domain, presignedToken, audio);
    res = await ask(base);
  }
  return { res, base };
}

/** The address of the segment playing at `position` seconds, or undefined past the end. */
export function segmentAt(playlist: string, base: string, position: number) {
  let end = 0;
  let last = false;
  for (const line of playlist.split("\n").map((l) => l.trim())) {
    const seconds = /^#EXTINF:([\d.]+)/.exec(line)?.[1];
    if (seconds) last = (end += Number(seconds)) > position;
    else if (last && line && !line.startsWith("#")) return new URL(line, base).toString();
  }
}

/**
 * Has TorBox cut the first picture ahead of Play. A browser waited a median 3.3 s for a file's first playlist and
 * segment (2.9 to 8 s, 8 files), and 0.4 s once they had been asked for before (0.3 to 1.1 s, 7 files; December 2026).
 * Starting this only once Play is pressed gained nothing (3.5 s, 8 files), so `prepare` doesn't. The two go in turn,
 * because asking for both at once got a 429. Only the answer's start is read, so the film itself isn't downloaded.
 * Nothing waits on this: when it fails, the player asks as if it hadn't run.
 */
export async function primeStream(ctx: ActionCtx, stream: Doc<"streams">, audioLang: string | undefined, position: number) {
  try {
    // The track the player opens with (Player.tsx): each has segments of its own.
    const audio = Math.max(0, stream.audios.findIndex((a) => a.language === audioLang));
    const { res, base } = await openPlaylist(ctx, stream, audio, Date.now() - stream.createdAt > SESSION_FRESH_MS);
    if (!res?.ok) return;
    const segment = segmentAt(await res.text(), base, position);
    if (segment) await (await fetch(segment)).body?.cancel();
  } catch (error) {
    console.warn(`warming ${stream.videoId} up failed`, error instanceof Error ? error.message : error);
  }
}
