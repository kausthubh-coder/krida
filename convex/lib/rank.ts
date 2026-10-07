import { parseSource, type SourceInfo } from "./parse";

/**
 * How TorBox's conversion copes with a file. Every file is re-encoded to 8-bit H.264 with stereo AAC; measured on
 * TorBox (October 2026): 1080p at 36 Mbps converts 10–25× faster than playback, 4K at 23 Mbps 1.6×, and 4K at
 * 99 Mbps only 0.7×, which buffers.
 */
export type Speed = "smooth" | "slow" | "buffer" | "unknown";

export type RankContext = {
  type: "movie" | "series";
  name?: string;
  season?: number;
  episode?: number;
  /** Profile preferences as ISO 639-2 codes ("eng", "jpn"). */
  audioLang?: string;
  subLang?: string;
};

export type SourceOption = Omit<SourceInfo, "path"> & {
  /** Position in the stored list: what `prepare` and the room's `sourceIndex` use. */
  index: number;
  /** Every position holding the same file (several addons and indexers often list one file). */
  indices: number[];
  /** Addon and indexer pairs the file was found on. */
  foundOn: string[];
  speed: Speed;
  /** Why this is probably not the requested episode, e.g. "Episode 6" or "OAD". */
  mismatch?: string;
  /** Dolby Vision without an HDR10 base: colors can come out wrong after conversion. */
  dvOnly: boolean;
  score: number;
};

const LANGUAGE_NAMES: Record<string, string> = {
  eng: "English", spa: "Spanish", fre: "French", ger: "German", ita: "Italian", por: "Portuguese", hin: "Hindi",
  tam: "Tamil", tel: "Telugu", jpn: "Japanese", kor: "Korean", chi: "Chinese", ara: "Arabic", rus: "Russian",
  tur: "Turkish",
};
export const languageFor = (code?: string) => (code ? LANGUAGE_NAMES[code] : undefined);

/** Labels AIOStreams uses for a mix of languages rather than one. */
export const LANGUAGE_GROUPS = ["Multi", "Dual Audio", "Dubbed"];

export function speedOf(info: Pick<SourceInfo, "resolution" | "bitrate" | "size" | "packSize">): Speed {
  const fourK = info.resolution === "2160p";
  if (info.bitrate) {
    if (fourK) return info.bitrate > 45 ? "buffer" : info.bitrate > 30 ? "slow" : "smooth";
    return info.bitrate > 90 ? "buffer" : "smooth";
  }
  if (!info.size) return "unknown";
  return fourK && info.size > 40e9 ? "buffer" : "smooth";
}

const SPIN_OFFS: [RegExp, string][] = [
  [/\b(OAD|OVA|ONA)\b/i, "OAD"],
  [/\b(NCOP|NCED|creditless)\b/i, "Opening or ending"],
  [/\b(junior high|chuugakkou|lost girls|short anime|chibi)\b/i, "Spin-off"],
  [/\b(SP\d+|specials?|recap)\b/i, "Special"],
];

/** Says why a file is probably not the requested episode, or nothing when it looks right. */
export function mismatchOf(filename: string | undefined, ctx: RankContext): string | undefined {
  if (ctx.type !== "series" || !filename) return undefined;
  const base = filename.replace(/\.[a-z0-9]{2,4}$/i, "");
  const title = (ctx.name ?? "").toLowerCase();
  for (const [re, label] of SPIN_OFFS) {
    const m = re.exec(base);
    if (m && !title.includes(m[0].toLowerCase())) return label;
  }
  if (/final season/i.test(base) && ctx.season === 1) return "Final Season";

  const { season, episode } = ctx;
  if (episode === undefined) return undefined;
  const se =
    /\bS(\d{1,2})\s?E(\d{1,4})\b/i.exec(base) ??
    /\bS(\d{1,2})\s+-\s+(\d{1,4})\b/i.exec(base) ??
    /\b(\d{1,2})x(\d{2,3})\b/.exec(base);
  if (se) {
    const s = Number(se[1]);
    const e = Number(se[2]);
    if (season !== undefined && s !== season) return `Season ${s}`;
    if (e !== episode && season !== undefined) return `Episode ${e}`;
    return undefined;
  }
  // Anime numbering: "Title - 07", "Title E07". Later seasons may count on from the first.
  const abs = /(?:\s-\s|\bE)(\d{1,4})(?:v\d)?(?=[\s\].([]|$)/i.exec(base);
  if (abs) {
    const n = Number(abs[1]);
    if (n !== episode && (season === 1 || n < episode)) return `Episode ${n}`;
  }
  return undefined;
}

function hasLanguage(languages: string[], name: string) {
  if (languages.includes(name)) return true;
  return languages.includes("Dual Audio") && (name === "English" || name === "Japanese");
}

const RES_POINTS: Record<string, number> = { "2160p": 30, "1440p": 27, "1080p": 24, "720p": 14, SD: 4 };
const QUALITY_POINTS: Record<string, number> = {
  Remux: 8, BluRay: 6, "WEB-DL": 5, WEB: 4, WEBRip: 3, HDRip: 2, HDTV: 1, DVD: 0, CAM: -30,
};
const BITRATE_CAP: Record<string, number> = { "2160p": 30, "1440p": 35, "1080p": 40, "720p": 15, SD: 6 };

function scoreOf(o: Omit<SourceOption, "score">, position: number, total: number, ctx: RankContext) {
  let score = RES_POINTS[o.resolution ?? ""] ?? 12;
  score += QUALITY_POINTS[o.quality ?? ""] ?? 2;
  const cap = BITRATE_CAP[o.resolution ?? ""] ?? 30;
  if (o.bitrate) score += (Math.min(o.bitrate, cap) / cap) * 6;
  // Your AIOStreams sort order still counts, a little.
  score += 4 * (1 - position / Math.max(total, 1));
  if (!o.cached) score -= 20;
  if (o.speed === "buffer") score -= 25;
  else if (o.speed === "slow") score -= 6;
  else if (o.speed === "unknown") score -= 8;
  if (o.upscale) score -= 10;
  if (o.dvOnly) score -= 6;
  if (o.mismatch) score -= 40;
  const audio = languageFor(ctx.audioLang);
  if (audio && o.languages.length) {
    if (hasLanguage(o.languages, audio)) score += 3;
    else if (!o.languages.some((l) => LANGUAGE_GROUPS.includes(l))) score -= 10;
  }
  const subs = languageFor(ctx.subLang);
  if (subs && o.subtitles.includes(subs)) score += 2;
  return Math.round(score * 10) / 10;
}

/**
 * Parses, folds duplicates (one file listed by several addons or indexers) and scores the addon's list.
 * Options keep the addon's order; `pick` is what Krida would play on its own.
 */
export function rankSources(
  items: { name: string; description: string; filename?: string; size?: number }[],
  ctx: RankContext,
) {
  const options: Omit<SourceOption, "score">[] = [];
  const byFile = new Map<string, Omit<SourceOption, "score">[]>();

  items.forEach((item, index) => {
    const { path: _path, ...info } = parseSource(item.name, item.description, item.filename, item.size);
    const key = (info.filename ?? `#${index}`).toLowerCase();
    const found = info.indexer && info.indexer !== info.addon ? `${info.addon} (${info.indexer})` : info.addon;
    const same = byFile
      .get(key)
      ?.find((o) =>
        o.size && info.size
          ? Math.abs(o.size - info.size) / o.size < 0.01
          : !!(o.packSize && info.packSize && Math.abs(o.packSize - info.packSize) / o.packSize < 0.02),
      );
    if (same) {
      same.indices.push(index);
      if (!same.foundOn.includes(found)) same.foundOn.push(found);
      same.seeders = Math.max(same.seeders ?? 0, info.seeders ?? 0) || undefined;
      same.size ??= info.size;
      same.bitrate ??= info.bitrate;
      same.indexer ??= info.indexer;
      if (info.languages.length > same.languages.length) same.languages = info.languages;
      if (info.subtitles.length > same.subtitles.length) same.subtitles = info.subtitles;
      same.speed = speedOf(same);
      return;
    }
    const option = {
      ...info,
      index,
      indices: [index],
      foundOn: [found],
      speed: speedOf(info),
      mismatch: mismatchOf(info.filename, ctx),
      dvOnly: info.hdr.includes("DV") && info.hdr.length === 1,
    };
    options.push(option);
    byFile.set(key, [...(byFile.get(key) ?? []), option]);
  });

  const ranked: SourceOption[] = options.map((o, position) => ({
    ...o,
    score: scoreOf(o, position, options.length, ctx),
  }));
  const best = [...ranked].sort((a, b) => b.score - a.score);
  const pick =
    best.find((o) => o.speed === "smooth" && !o.mismatch && !o.upscale && o.cached) ?? best.find((o) => !o.mismatch);
  return { options: ranked, best, pick };
}

/** Context for a Stremio video id: "tt123:1:7" is season 1, episode 7; "kitsu:12:7" is episode 7. */
export function contextFor(type: "movie" | "series", videoId: string): RankContext {
  if (type === "movie") return { type };
  const parts = videoId.split(":");
  if (parts[0] === "kitsu") return { type, episode: Number(parts[2]) || undefined };
  return { type, season: Number(parts[1]) || undefined, episode: Number(parts[2]) || undefined };
}
