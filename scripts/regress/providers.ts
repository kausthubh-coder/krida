import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname, join } from "node:path";

/**
 * Stand-ins for AIOStreams, TorBox and IntroDB, so a walk can press Play on a local backend without the owner's keys.
 * Answers are fixed: three sources for any title, a one-minute test video as HLS (and as the MKV file behind it, for
 * the timeline's preview), an intro from 0:02 to 0:12 and credits from 0:50. The account's web downloads (My files)
 * are six MP4s: a flat film, a 180° side-by-side VR scene, a 360° top-and-bottom one, one whose own link fails, one
 * whose stream never starts, and a stereo pair in a 16:9 frame under a plain name. The backend reaches it through
 * AIOSTREAMS_URL, TORBOX_API_URL and INTRODB_API_URL; /api/frame does through the same TORBOX_ variables.
 */
export type Providers = { url: string; env: Record<string, string>; stop: () => Promise<void> };

/**
 * A one-minute test picture with a tone, cut into HLS segments, and the same as an MKV file, in `dir`.
 * Beside them, letterbox.mkv: a minute and a half of a 2.39:1 film stored in a 1080p frame with black bars built in,
 * as many 4K files are, for the app's trimming of them (scripts/e2e-desktop.ts). It opens with a logo on black; from
 * 0:12 a shot lit only across its middle, between dark sky and ground, in a film's shape (2.76:1); then a fade in from
 * 0:26. It's bright from 0:30, apart from a dark scene from 1:10 to 1:16.
 */
function makeTestVideos(dir: string) {
  mkdirSync(dir, { recursive: true });
  const make = (out: string, args: string[]) => {
    const r = spawnSync("ffmpeg", ["-y", "-loglevel", "error", ...args, join(dir, out)], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(`ffmpeg couldn't make the test video (is it installed?): ${r.stderr ?? r.error}`);
  };
  const test = [
    "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=24:duration=60",
    "-f", "lavfi", "-i", "sine=frequency=440:duration=60",
    "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-g", "48",
    "-c:a", "aac", "-b:a", "64k",
  ];
  make("playlist.m3u8", [...test, "-f", "hls", "-hls_time", "6", "-hls_playlist_type", "vod", "-hls_segment_filename", join(dir, "seg%02d.ts")]);
  make("test.mkv", [...test, "-f", "matroska"]);
  make("test.mp4", [...test, "-movflags", "+faststart"]);
  const mp4 = ["-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-g", "48", "-c:a", "aac", "-b:a", "64k", "-movflags", "+faststart"];
  // 180° side by side: two square eyes, each a different test picture, the left with a white square straight ahead
  // and the right a black one, so a view shows which eye it is.
  make("vr180-eyes.mp4", [
    "-f", "lavfi", "-i", "testsrc2=size=640x640:rate=24:duration=60",
    "-f", "lavfi", "-i", "testsrc=size=640x640:rate=24:duration=60",
    "-f", "lavfi", "-i", "sine=frequency=330:duration=60",
    "-filter_complex", "[0:v]drawbox=x=220:y=220:w=200:h=200:color=white:t=fill[l];[1:v]drawbox=x=220:y=220:w=200:h=200:color=black:t=fill[r];[l][r]hstack[v]",
    "-map", "[v]", "-map", "2:a", ...mp4,
  ]);
  // A stereo pair squeezed into an ordinary 16:9 frame under a plain name, as SLR's fisheye releases are: only the
  // picture says it's VR (frameLayout.ts).
  make("pair-16x9.mp4", [
    "-f", "lavfi", "-i", "testsrc2=size=640x720:rate=24:duration=60",
    "-f", "lavfi", "-i", "sine=frequency=330:duration=60",
    "-filter_complex", "[0:v]split[l][r];[l][r]hstack[v]", "-map", "[v]", "-map", "1:a", ...mp4,
  ]);
  // 360° top and bottom: in each eye, straight ahead (the middle fifth) is green, to the left red, to the right blue;
  // the top (left) eye bright, the bottom (right) one dim.
  const eye360 = ["red", "lime", "blue"].map((c, i) => `color=c=${c}:s=${i === 1 ? 204 : 410}x512:r=24:d=60`);
  make("vr360-eyes.mp4", [
    ...[...eye360, ...eye360].flatMap((source) => ["-f", "lavfi", "-i", source]),
    "-f", "lavfi", "-i", "sine=frequency=440:duration=60",
    "-filter_complex", "[0:v][1:v][2:v]hstack=3[t];[3:v][4:v][5:v]hstack=3,colorchannelmixer=rr=0.3:gg=0.3:bb=0.3[b];[t][b]vstack,format=yuv420p[v]",
    "-map", "[v]", "-map", "6:a", ...mp4,
  ]);
  make("letterbox.mkv", [
    "-f", "lavfi", "-i", "testsrc2=size=1920x804:rate=24:duration=90",
    "-f", "lavfi", "-i", "testsrc2=size=1920x696:rate=24:duration=90",
    "-f", "lavfi", "-i", "sine=frequency=330:duration=90",
    "-filter_complex", [
      "[0:v]drawbox=color=black@0.85:t=fill:enable='between(t,70,76)',fade=t=in:st=26:d=4[film]",
      "[1:v]eq=brightness=-0.15[middle]",
      "[film][middle]overlay=0:54:enable='between(t,12,26)'[scene]",
      "[scene]drawbox=x=840:y=362:w=240:h=80:color=gray:t=fill:enable='lt(t,12)'[opening]",
      "[opening]pad=1920:1080:0:138:black[v]",
    ].join(";"),
    "-map", "[v]", "-map", "2:a",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-pix_fmt", "yuv420p", "-g", "48",
    "-c:a", "aac", "-b:a", "64k", "-f", "matroska",
  ]);
}

const repo = join(import.meta.dirname, "../..");

/** The main checkout's .artifacts, which outlives any one worktree. This checkout's own when git can't say. */
function mainArtifacts() {
  const git = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: repo, encoding: "utf8" });
  return join(git.status === 0 ? dirname(git.stdout.trim()) : repo, ".artifacts");
}

/**
 * Puts the test videos in `dir`. They're encoded once per machine, in the main checkout's .artifacts/test-videos/, and
 * copied from there (a clone that takes no space where the file system can), so a new worktree doesn't encode eight
 * minutes of video again. A changed recipe gets a new folder, named after the source of makeTestVideos.
 */
export function testVideo(dir: string, store = join(mainArtifacts(), "test-videos"), encode = makeTestVideos) {
  const recipe = createHash("sha1").update(encode.toString()).digest("hex").slice(0, 12);
  const stamp = join(dir, "recipe");
  if (existsSync(stamp) && readFileSync(stamp, "utf8") === recipe) return;
  const made = join(store, recipe);
  if (!existsSync(made)) {
    // Made beside and renamed when whole, so a stopped run never leaves half a video for the next one.
    const partial = `${made}.${process.pid}.partial`;
    try {
      encode(partial);
      renameSync(partial, made);
    } catch (error) {
      rmSync(partial, { recursive: true, force: true });
      // Another worktree finished the same videos first.
      if (!existsSync(made)) throw error;
    }
  }
  cpSync(made, dir, { recursive: true, mode: constants.COPYFILE_FICLONE });
  writeFileSync(stamp, recipe);
}

const SOURCES = [
  { name: "[TB+] AIOStreams 1080p", description: "Test.Movie.2026.1080p.WEB-DL.x264-KRIDA\n💾 1.2 GB 👤 120 🌐 English", size: 1_200_000_000 },
  { name: "[TB+] AIOStreams 720p", description: "Test.Movie.2026.720p.WEB-DL.x264-KRIDA\n💾 700 MB 👤 80 🌐 English", size: 700_000_000 },
  { name: "[TB+] AIOStreams 2160p", description: "Test.Movie.2026.2160p.WEB-DL.HDR.x265-KRIDA\n💾 8 GB 👤 40 🌐 English", size: 8_000_000_000 },
];

/**
 * A fault an e2e script asks for by writing its name here (scripts/e2e-play-errors.ts), read on every list request:
 * "rate-limit" (how AIOStreams says so: an HTTP 200 whose only stream is the problem), "down" (a 502),
 * "broken-links" (sources whose links answer 404), or "no-sources" (nothing at all, as for a film nobody shares).
 * No file, no fault.
 */
export const FAULT_FILE = join(import.meta.dirname, "../../.qa/aio-fault");
const fault = () => (existsSync(FAULT_FILE) ? readFileSync(FAULT_FILE, "utf8").trim() : "");
const problem = (title: string, description: string) => ({
  name: title, description, externalUrl: "https://github.com/Viren070/AIOStreams",
  streamData: { type: "error", error: { title, description } },
});

/** The owner's files: what TorBox's web downloads hold (My files), and the stand-in file each one's link serves. */
const MY_FILES: { id: number; name: string; file: string; stalls?: boolean }[] = [
  { id: 101, name: "Regress Home Movie 1080p.mp4", file: "test.mp4" },
  { id: 102, name: "Regress_Scene_180_LR.mp4", file: "vr180-eyes.mp4" },
  { id: 103, name: "Regress_Pano_360_TB.mp4", file: "vr360-eyes.mp4" },
  // Its own link fails, so the player falls back to TorBox's stream.
  { id: 104, name: "Regress Broken Original 720p.mp4", file: "" },
  // Its stream never starts, as TorBox's doesn't for a file over 4K: each segment answers a timeout after a wait.
  { id: 105, name: "Regress Too Big 8K.mp4", file: "test.mp4", stalls: true },
  { id: 106, name: "Regress Pair 1080p.mp4", file: "pair-16x9.mp4" },
];
// A folder added later holding copies of two files above, as an upload of everything at once does: My files shows
// each once, and removing one of the folder's files hides it, since TorBox deletes only whole downloads.
const FOLDER = { id: 107, name: "Regress Everything", files: [MY_FILES[0], MY_FILES[5]] };

/** What a backend needs to use the stand-ins at `base`. */
export const providerEnv = (base: string) => ({
  AIOSTREAMS_URL: base, AIOSTREAMS_UUID: "test", AIOSTREAMS_PASSWORD: "test",
  TORBOX_API_KEY: "test", TORBOX_API_URL: `${base}/v1/api`, INTRODB_API_URL: base,
});

export async function startProviders(mediaDir: string): Promise<Providers> {
  testVideo(mediaDir);
  let base = "";
  const deleted = new Set<number>();
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const json = (body: unknown) => {
      res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
      res.end(JSON.stringify(body));
    };
    const path = url.pathname;
    if (path === "/api/v1/user") return json({ data: { encryptedPassword: "test" } });
    if (/^\/stremio\/[^/]+\/[^/]+\/stream\/(movie|series)\/.+\.json$/.test(path)) {
      const now = fault();
      if (now === "rate-limit") return json({ streams: [problem("[❌] AIOStreams", "Rate Limit Exceeded")] });
      if (now === "down") {
        res.writeHead(502);
        return res.end("Bad gateway");
      }
      if (now === "no-sources") return json({ streams: [] });
      const link = now === "broken-links" ? "gone" : "play";
      return json({ streams: SOURCES.map((s, i) => ({ ...s, url: `${base}/${link}/${i + 1}`, behaviorHints: { filename: `${s.description.split("\n")[0]}.mkv`, videoSize: s.size } })) });
    }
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
    // The account's torrents hold one file, the size every stand-in stream reports. Its link reads test.mkv, apart
    // from the 2160p source's (torrent 3, which the app picks), whose film has black bars built in.
    if (path === "/v1/api/torrents/mylist") return json({ success: true, data: [{ id: 1, files: [{ id: 1, size: 1_200_000_000 }] }] });
    if (path === "/v1/api/torrents/requestdl")
      return json({ success: true, data: `${base}/dld/${url.searchParams.get("torrent_id")}?token=${url.searchParams.get("token")}` });
    const item = (f: (typeof MY_FILES)[number], id = 0) => ({ id, short_name: f.name, size: 40_000_000, mimetype: "video/mp4" });
    const webdl = (f: (typeof MY_FILES)[number]) => ({ id: f.id, name: f.name, created_at: "2026-11-05T12:00:00Z", download_finished: true, files: [item(f)] });
    const folder = { id: FOLDER.id, name: FOLDER.name, created_at: "2026-11-06T12:00:00Z", download_finished: true, files: FOLDER.files.map(item) };
    if (path === "/v1/api/webdl/mylist") {
      const one = url.searchParams.get("id");
      const all = [...MY_FILES.map(webdl), folder].filter((d) => !deleted.has(d.id));
      return json({ success: true, data: one ? all.find((d) => d.id === Number(one)) ?? all[0] : all });
    }
    if (path === "/v1/api/webdl/controlwebdownload" && req.method === "POST") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        deleted.add(JSON.parse(body).webdl_id);
        json({ success: true, data: null });
      });
      return;
    }
    // Adding a file (My files' uploads): taken, as the next id; the list stays the two above.
    if (path === "/v1/api/webdl/createwebdownload") return json({ success: true, data: { webdownload_id: 103, hash: "test" } });
    if (path === "/v1/api/webdl/requestdl")
      return json({ success: true, data: `${base}/dlw/${url.searchParams.get("web_id")}?token=${url.searchParams.get("token")}` });
    const dld = /^\/(dld|dlw)\/(\d+)$/.exec(path);
    if (dld && url.searchParams.get("token") === "test") {
      const name = dld[1] === "dlw" ? MY_FILES.find((f) => f.id === Number(dld[2]))?.file ?? (Number(dld[2]) === FOLDER.id ? FOLDER.files[Number(url.searchParams.get("file_id"))]?.file : undefined) ?? "test.mp4" : dld[2] === "3" ? "letterbox.mkv" : "test.mkv";
      if (!name) {
        res.writeHead(404, { "access-control-allow-origin": "*" });
        return res.end();
      }
      const mkv = readFileSync(join(mediaDir, name));
      const type = name.endsWith(".mp4") ? "video/mp4" : "application/octet-stream";
      const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "") ?? [];
      if (from === undefined) {
        res.writeHead(200, { "content-type": type, "accept-ranges": "bytes", "access-control-allow-origin": "*" });
        return res.end(mkv);
      }
      const start = Number(from);
      const end = Math.min(to ? Number(to) : mkv.length - 1, mkv.length - 1);
      if (start >= mkv.length) {
        res.writeHead(416, { "content-range": `bytes */${mkv.length}` });
        return res.end();
      }
      res.writeHead(206, { "content-type": type, "content-range": `bytes ${start}-${end}/${mkv.length}`, "access-control-allow-origin": "*" });
      return res.end(mkv.subarray(start, end + 1));
    }
    if (path.startsWith("/v1/api/")) return json({ success: true, data: [] });
    if (path === "/segments") return json({ intro: { start_sec: 2, end_sec: 12 }, recap: null, outro: { start_sec: 50, end_sec: 58 } });
    if (/^\/stream\/test-105\/.*\.ts$/.test(path)) {
      setTimeout(() => {
        res.writeHead(408, { "access-control-allow-origin": "*" });
        res.end();
      }, 20_000);
      return;
    }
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
