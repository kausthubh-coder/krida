// The picture people share of a profile: the top of the page as a portrait card, drawn on a canvas.
import type { PageTitle } from "../../../convex/lib/publicPage";
import { artwork } from "../../data/api";
import { art, getMeta } from "../../data/cinemeta";

const W = 1080;
const H = 1350;
const EDGE = 72;
const FONT = '"Inter Variable", sans-serif';
// A canvas can't read CSS tokens: these are the page, the text and the quiet text.
const PAGE = "#191916";
const TEXT = "#f4f2eb";
const QUIET = "#bdbbb3";

/** An image the canvas may export, or null: hosts that don't allow that leave their title as text. */
function load(src: string | null | undefined) {
  return new Promise<HTMLImageElement | null>((resolve) => {
    if (!src) return resolve(null);
    const img = new Image();
    const give = setTimeout(() => resolve(null), 6000);
    img.crossOrigin = "anonymous";
    img.onload = () => { clearTimeout(give); resolve(img); };
    img.onerror = () => { clearTimeout(give); resolve(null); };
    img.src = src;
  });
}

/** Kitsu's own pictures can't be exported, so an anime is looked up by its IMDb id when it has one. */
const imdbOf = (t: PageTitle) => t.id.startsWith("kitsu:")
  ? getMeta(t.type, t.id).then((m) => (m.imdb_id?.startsWith("tt") ? m.imdb_id : t.id), () => t.id)
  : Promise.resolve(t.id);

/** Fills a box with an image, cropping what doesn't fit. */
function cover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number, from = 0.5) {
  const scale = Math.max(w / img.width, h / img.height);
  const [sw, sh] = [w / scale, h / scale];
  ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) * from, sw, sh, x, y, w, h);
}

function lines(ctx: CanvasRenderingContext2D, text: string, width: number, max: number) {
  const out: string[] = [];
  let row = "";
  for (const word of text.split(/\s+/)) {
    const next = row ? `${row} ${word}` : word;
    if (row && ctx.measureText(next).width > width) { out.push(row); row = word; } else row = next;
  }
  out.push(row);
  if (out.length <= max) return out;
  return [...out.slice(0, max - 1), `${out[max - 1].replace(/[,.;:]?$/, "")}…`];
}

export async function drawShareImage({ name, bio, facts, top, lead, link }: {
  name: string; bio?: string; facts: string; top: PageTitle[]; lead?: PageTitle; link: string;
}): Promise<Blob> {
  // Metahub's posters can't be exported; TMDB's can.
  const found = async (t: PageTitle) => artwork(await imdbOf(t), { name: t.name, year: t.year, type: t.type }).catch(() => null);
  const [backdrop, posters] = await Promise.all([
    lead ? imdbOf(lead).then((id) => load(art.backgroundLarge(id))).then(async (img) => img ?? load((await found(lead))?.background)) : null,
    Promise.all(top.map(async (t) => load((await found(t))?.poster))),
    document.fonts.load(`700 100px ${FONT}`),
  ]);

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.fillStyle = PAGE;
  ctx.fillRect(0, 0, W, H);

  const row = (W - 2 * EDGE - 3 * 20) / 4;
  const postersTop = H - 150 - row * 1.5;
  // Everything else is measured up from the posters, so a card without them closes up.
  let y = top.length ? postersTop - 52 : H - 160;
  const inner = W - 2 * EDGE;
  const say = (text: string[], font: string, height: number, color: string) => {
    ctx.font = font;
    ctx.fillStyle = color;
    for (const line of [...text].reverse()) { ctx.fillText(line, EDGE, y); y -= height; }
  };
  const fits = (size: number) => { ctx.font = `700 ${size}px ${FONT}`; ctx.letterSpacing = `${-size * 0.05}px`; return ctx.measureText(name).width <= inner; };
  let size = 190;
  while (size > 64 && !fits(size)) size -= 4;

  ctx.letterSpacing = "0px";
  ctx.font = `500 40px ${FONT}`;
  const about = bio ? lines(ctx, bio, inner, 3) : [];
  const nameLine = y - (facts ? 56 : 0) - about.length * 54 - 30;

  if (backdrop) {
    const height = Math.min(H, nameLine + 60);
    cover(ctx, backdrop, 0, 0, W, height, 0.2);
    const fade = ctx.createLinearGradient(0, 0, 0, height);
    fade.addColorStop(0, `${PAGE}59`);
    fade.addColorStop(0.25, `${PAGE}00`);
    fade.addColorStop(0.55, `${PAGE}33`);
    fade.addColorStop(0.85, `${PAGE}d9`);
    fade.addColorStop(1, PAGE);
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, W, height + 1);
  }

  if (facts) say([facts], `400 30px ${FONT}`, 60, QUIET);
  if (about.length) say(about, `500 40px ${FONT}`, 54, TEXT);
  y = nameLine;
  ctx.letterSpacing = `${-size * 0.05}px`;
  say(size > 64 ? [name] : lines(ctx, name, inner, 2), `700 ${size}px ${FONT}`, size, TEXT);
  ctx.letterSpacing = "0px";

  top.forEach((t, i) => {
    const x = EDGE + i * (row + 20);
    const img = posters[i];
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, postersTop, row, row * 1.5, 18);
    ctx.clip();
    if (img) cover(ctx, img, x, postersTop, row, row * 1.5);
    else {
      ctx.fillStyle = `${TEXT}1a`;
      ctx.fillRect(x, postersTop, row, row * 1.5);
      ctx.fillStyle = TEXT;
      ctx.font = `600 26px ${FONT}`;
      lines(ctx, t.name, row - 36, 6).forEach((line, n) => ctx.fillText(line, x + 18, postersTop + 48 + n * 34));
    }
    ctx.restore();
  });

  // The mark (ui/wordmark.tsx) and the link.
  ctx.save();
  ctx.translate(EDGE, H - 93);
  ctx.scale(0.9, 0.9);
  ctx.translate(-12, -17);
  ctx.fillStyle = ctx.strokeStyle = TEXT;
  ctx.lineWidth = 5;
  ctx.lineJoin = "round";
  for (const [from, alpha] of [[15, 0.32], [27, 1]] as const) {
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.moveTo(from, 20);
    ctx.lineTo(from + 20, 32);
    ctx.lineTo(from, 44);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
  ctx.fillStyle = TEXT;
  ctx.font = `650 34px ${FONT}`;
  ctx.fillText("krida", EDGE + 46, H - 67);
  ctx.textAlign = "right";
  ctx.fillStyle = QUIET;
  ctx.font = `400 28px ${FONT}`;
  ctx.fillText(link.replace(/^https?:\/\//, ""), W - EDGE, H - 67);

  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't create image"))), "image/jpeg", 0.92));
}
