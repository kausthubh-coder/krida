import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";

/**
 * Stand-ins for AIOStreams, TorBox and IntroDB, so a walk can press Play on a local backend without the owner's keys.
 * Answers are fixed: three sources for any title, a one-minute test video as HLS (and as the MKV file behind it, for
 * the timeline's preview), an intro from 0:02 to 0:12 and credits from 0:50. The backend reaches it through
 * AIOSTREAMS_URL, TORBOX_API_URL and INTRODB_API_URL; /api/frame does through the same TORBOX_ variables.
 */
export type Providers = { url: string; env: Record<string, string>; stop: () => Promise<void> };

/** A one-minute test picture with a tone, cut into HLS segments, and the same as an MKV file, made once in `dir`. */
export function testVideo(dir: string) {
  mkdirSync(dir, { recursive: true });
  const make = (out: string, format: string[]) => {
    if (existsSync(join(dir, out))) return;
    const r = spawnSync("ffmpeg", [
      "-y", "-loglevel", "error",
      "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=24:duration=60",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=60",
      "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-g", "48",
      "-c:a", "aac", "-b:a", "64k",
      ...format, join(dir, out),
    ], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(`ffmpeg couldn't make the test video (is it installed?): ${r.stderr ?? r.error}`);
  };
  make("playlist.m3u8", ["-f", "hls", "-hls_time", "6", "-hls_playlist_type", "vod", "-hls_segment_filename", join(dir, "seg%02d.ts")]);
  make("test.mkv", ["-f", "matroska"]);
}

const SOURCES = [
  { name: "[TB+] AIOStreams 1080p", description: "Test.Movie.2026.1080p.WEB-DL.x264-KRIDA\n💾 1.2 GB 👤 120 🌐 English", size: 1_200_000_000 },
  { name: "[TB+] AIOStreams 720p", description: "Test.Movie.2026.720p.WEB-DL.x264-KRIDA\n💾 700 MB 👤 80 🌐 English", size: 700_000_000 },
  { name: "[TB+] AIOStreams 2160p", description: "Test.Movie.2026.2160p.WEB-DL.HDR.x265-KRIDA\n💾 8 GB 👤 40 🌐 English", size: 8_000_000_000 },
];

/** What a backend needs to use the stand-ins at `base`. */
export const providerEnv = (base: string) => ({
  AIOSTREAMS_URL: base, AIOSTREAMS_UUID: "test", AIOSTREAMS_PASSWORD: "test",
  TORBOX_API_KEY: "test", TORBOX_API_URL: `${base}/v1/api`, INTRODB_API_URL: base,
});

export async function startProviders(mediaDir: string): Promise<Providers> {
  testVideo(mediaDir);
  let base = "";
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const json = (body: unknown) => {
      res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
      res.end(JSON.stringify(body));
    };
    const path = url.pathname;
    if (path === "/api/v1/user") return json({ data: { encryptedPassword: "test" } });
    if (/^\/stremio\/[^/]+\/[^/]+\/stream\/(movie|series)\/.+\.json$/.test(path))
      return json({ streams: SOURCES.map((s, i) => ({ ...s, url: `${base}/play/${i + 1}`, behaviorHints: { filename: `${s.description.split("\n")[0]}.mkv`, videoSize: s.size } })) });
    const play = /^\/play\/(\d+)$/.exec(path);
    if (play) {
      // What a real source does: redirect until the URL names a TorBox torrent and file.
      res.writeHead(302, { location: `https://api.torbox.app/v1/api/torrents/requestdl?torrent_id=${play[1]}&file_id=1` });
      return res.end();
    }
    if (path === "/v1/api/stream/createstream")
      return json({ success: true, data: {
        presigned_token: `test-${url.searchParams.get("id")}`, domain: base, size: 1_200_000_000,
        metadata: { video: { duration: "00:01:00", width: 640, height: 360, codec: "h264" }, audios: [{ language: "eng", title: "English", codec: "aac", channels: 2 }], subtitles: [{ language: "eng", title: "English", codec: "subrip" }, { language: "eng", title: "SDH", codec: "subrip" }, { language: "spa", title: "Forced", codec: "subrip" }] },
      } });
    // The account's torrents hold one file, the size every stand-in stream reports; its link reads test.mkv.
    if (path === "/v1/api/torrents/mylist") return json({ success: true, data: [{ id: 1, files: [{ id: 1, size: 1_200_000_000 }] }] });
    if (path === "/v1/api/torrents/requestdl") return json({ success: true, data: `${base}/dld/1?token=${url.searchParams.get("token")}` });
    if (path === "/dld/1" && url.searchParams.get("token") === "test") {
      const mkv = readFileSync(join(mediaDir, "test.mkv"));
      const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "") ?? [];
      if (from === undefined) {
        res.writeHead(200, { "content-type": "application/octet-stream", "access-control-allow-origin": "*" });
        return res.end(mkv);
      }
      const start = Number(from);
      const end = Math.min(to ? Number(to) : mkv.length - 1, mkv.length - 1);
      if (start >= mkv.length) {
        res.writeHead(416, { "content-range": `bytes */${mkv.length}` });
        return res.end();
      }
      res.writeHead(206, { "content-type": "application/octet-stream", "content-range": `bytes ${start}-${end}/${mkv.length}`, "access-control-allow-origin": "*" });
      return res.end(mkv.subarray(start, end + 1));
    }
    if (path.startsWith("/v1/api/")) return json({ success: true, data: [] });
    if (path === "/segments") return json({ intro: { start_sec: 2, end_sec: 12 }, recap: null, outro: { start_sec: 50, end_sec: 58 } });
    const file = /^\/stream\/[^/]+\/null\/null\/\d+\/(playlist\.m3u8|seg\d+\.ts)$/.exec(path)?.[1];
    if (file && existsSync(join(mediaDir, file))) {
      res.writeHead(200, { "content-type": file.endsWith(".m3u8") ? "application/vnd.apple.mpegurl" : "video/mp2t", "access-control-allow-origin": "*" });
      return res.end(readFileSync(join(mediaDir, file)));
    }
    res.writeHead(404, { "access-control-allow-origin": "*" });
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return {
    url: base,
    env: providerEnv(base),
    stop: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
