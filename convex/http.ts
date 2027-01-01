import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { linkPreview } from "./lib/linkPreview";
import { createStream, playlistUrl, torboxKey } from "./lib/providers";

const http = httpRouter();

const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, OPTIONS",
  "access-control-allow-headers": "*",
};

/**
 * Serves TorBox's HLS playlist without exposing the account key. Only this small text file passes
 * through Convex; the browser loads the video segments straight from TorBox's CDN, which needs no key.
 */
http.route({
  path: "/hls/playlist.m3u8",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const url = new URL(request.url);
    const token = url.searchParams.get("t") ?? undefined;
    const streamId = url.searchParams.get("s") as Id<"streams"> | null;
    const audio = Math.max(0, Number(url.searchParams.get("a") ?? 0) | 0);

    const profileId = await ctx.runQuery(internal.profiles.validate, { token });
    if (!profileId || !streamId) return new Response("Unauthorized", { status: 401, headers: cors });

    let stream = await ctx.runQuery(internal.engine.getStream, { streamId }).catch(() => null);
    if (!stream) return new Response("Not found", { status: 404, headers: cors });

    const fetchPlaylist = async (domain: string, presigned: string) => {
      const base = playlistUrl(domain, presigned, audio);
      const res = await fetch(`${base}playlist.m3u8?token=${torboxKey()}&scrobbling_enabled=False`);
      return { res, base };
    };

    let { res, base } = await fetchPlaylist(stream.domain, stream.presignedToken);
    if (!res.ok) {
      // TorBox stream sessions expire. Start a fresh one for the same file and try once more.
      const { chapterIntro: _unused, ...fresh } = await createStream(stream.torrentId, stream.fileId);
      await ctx.runMutation(internal.engine.patchStream, {
        streamId,
        presignedToken: fresh.presignedToken,
        domain: fresh.domain,
      });
      stream = { ...stream, presignedToken: fresh.presignedToken, domain: fresh.domain };
      ({ res, base } = await fetchPlaylist(stream.domain, stream.presignedToken));
    }
    if (!res.ok) return new Response(`Upstream ${res.status}`, { status: 502, headers: cors });

    return playlist(await res.text(), base);
  }),
});

/**
 * What a chat app shows under a link to a public profile. Those apps don't run the page's code, so vercel.json sends
 * them here instead of to the app.
 */
http.route({
  pathPrefix: "/u/",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const handle = decodeURIComponent(new URL(request.url).pathname.slice("/u/".length));
    const page = await ctx.runQuery(api.publicProfiles.page, { handle });
    return new Response(linkPreview(page), {
      status: page ? 200 : 404,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300", "x-robots-tag": "noindex, nofollow" },
    });
  }),
});

/** TorBox's playlist for the browser: segment links made absolute, and the account key taken out of them. */
function playlist(text: string, base: string) {
  const body = text
    .split("\n")
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) return line;
      if (/^https?:\/\//.test(trimmed)) return trimmed.replace(/([?&])token=[^&]*/g, "$1");
      return base + trimmed;
    })
    .join("\n");
  return new Response(body, {
    status: 200,
    headers: {
      ...cors,
      "content-type": "application/vnd.apple.mpegurl",
      "cache-control": "private, max-age=30",
    },
  });
}

/**
 * One of the owner's own files (convex/myFiles.ts), streamed like a title but with no room or stored stream: a VOD
 * playlist is fetched once per play, so each fetch starts TorBox's stream afresh. Only the owner's token gets it.
 */
http.route({
  path: "/hls/file.m3u8",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const url = new URL(request.url);
    const webdlId = Number(url.searchParams.get("w"));
    const fileId = Number(url.searchParams.get("f"));
    const audio = Math.max(0, Number(url.searchParams.get("a") ?? 0) | 0);
    const owner = await ctx.runQuery(internal.myFiles.ownerOf, { token: url.searchParams.get("t") ?? undefined });
    if (!owner || !Number.isInteger(webdlId) || !Number.isInteger(fileId)) return new Response("Unauthorized", { status: 401, headers: cors });
    const stream = await createStream(webdlId, fileId, "webdownload").catch(() => null);
    if (!stream) return new Response("Not found", { status: 404, headers: cors });
    const base = playlistUrl(stream.domain, stream.presignedToken, audio);
    const res = await fetch(`${base}playlist.m3u8?token=${torboxKey()}&scrobbling_enabled=False`);
    if (!res.ok) return new Response(`Upstream ${res.status}`, { status: 502, headers: cors });
    return playlist(await res.text(), base);
  }),
});

for (const path of ["/hls/playlist.m3u8", "/hls/file.m3u8"]) {
  http.route({
    path,
    method: "OPTIONS",
    handler: httpAction(async () => new Response(null, { status: 204, headers: cors })),
  });
}

export default http;
