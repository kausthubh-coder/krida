import { afterEach, expect, test, vi } from "vitest";
import { onceListed, resolveToTorbox, SourceError } from "../convex/lib/providers";

const API = "https://torbox.test/v1/api";
const hash = "d".repeat(40);
const film = { id: 12, hash, files: [
  { id: 0, short_name: "Sample.mkv", size: 50, mimetype: "video/x-matroska" },
  { id: 4, short_name: "Film.2020.1080p.mkv", size: 9_000, mimetype: "video/x-matroska" },
] };
const source = { url: "https://aio.test/play/1", name: "TB", description: "", size: 9_000 };
const notFound = () => Response.json({ success: false, error: "ITEM_NOT_FOUND" }, { status: 404 });

/** AIOStreams sends to an addon whose link names the file's hash, which sends to TorBox's file. */
function account({ cached = true, listedAfter = 0 } = {}) {
  const calls: string[] = [];
  const forms: Record<string, unknown>[] = [];
  let asked = 0;
  vi.stubEnv("TORBOX_API_KEY", "key");
  vi.stubEnv("TORBOX_API_URL", API);
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = String(input).replace(API, "");
    calls.push(url.replace(hash, "<hash>"));
    if (url === source.url) return new Response(null, { status: 302, headers: { location: `https://comet.test/playback/${hash}/0` } });
    if (url.startsWith("https://comet.test/")) return new Response(null, { status: 302, headers: { location: `https://store-1.tb-cdn.io/dl/x` } });
    if (url === "/torrents/createtorrent") {
      forms.push(Object.fromEntries((init?.body as FormData).entries()));
      return cached ? Response.json({ success: true, data: { torrent_id: 12 } }) : Response.json({ success: false, error: "NOT_CACHED" }, { status: 400 });
    }
    if (url === "/torrents/mylist?bypass_cache=true&id=12") return asked++ < listedAfter ? notFound() : Response.json({ success: true, data: film });
    if (url === "/torrents/mylist?bypass_cache=true") return Response.json({ success: true, data: [film] });
    return new Response(null, { status: 500 });
  }));
  return { calls, forms };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

test("a copy whose link names its hash goes to TorBox directly, without the addon or the account's whole list", async () => {
  const { calls, forms } = account();
  expect(await resolveToTorbox(source, { type: "movie" })).toEqual({ torrentId: 12, fileId: 4, hash, added: true });
  expect(calls).toEqual([source.url, "/torrents/createtorrent", "/torrents/mylist?bypass_cache=true&id=12"]);
  expect(forms).toEqual([{ magnet: `magnet:?xt=urn:btih:${hash}`, add_only_if_cached: "true", allow_zip: "false" }]);
});

test("one TorBox won't take by its hash is found through its addon, as before", async () => {
  const { calls } = account({ cached: false });
  expect(await resolveToTorbox(source, { type: "movie" })).toEqual({ torrentId: 12, fileId: 4, hash });
  expect(calls).toEqual([source.url, "/torrents/createtorrent", "https://comet.test/playback/<hash>/0", "/torrents/mylist?bypass_cache=true"]);
});

test("a torrent TorBox doesn't see yet is asked for again", async () => {
  const { calls } = account({ listedAfter: 2 });
  expect(await resolveToTorbox(source, { type: "movie" })).toEqual({ torrentId: 12, fileId: 4, hash, added: true });
  expect(calls.filter((c) => c.endsWith("id=12"))).toHaveLength(3);
});

test("only a missing item is asked for again, and not forever", async () => {
  const refused = vi.fn(async () => { throw new SourceError("TorBox: Plan limit reached", "torbox"); });
  await expect(onceListed(refused)).rejects.toThrow("TorBox: Plan limit reached");
  expect(refused).toHaveBeenCalledTimes(1);
  vi.useFakeTimers();
  const missing = onceListed(async () => { throw new SourceError("TorBox: Item not found.", "torbox"); });
  const failed = expect(missing).rejects.toThrow("TorBox: Item not found.");
  await vi.advanceTimersByTimeAsync(5_000);
  await failed;
});
