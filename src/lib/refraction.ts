/**
 * Refraction for liquid glass: the backdrop bends at a glass control's rim and stays straight in the middle,
 * like a lens, instead of only blurring. Chromium is the only engine that renders an SVG filter in
 * `backdrop-filter` (Safari and Firefox accept it and draw nothing), so everywhere else glass stays frosted,
 * unless it holds a copy of what's behind it (`RefractCopy`): every engine can bend an element with `filter`.
 *
 * Add `refract` to a `glass` element and it gets a displacement map drawn for its size and corner radius:
 * `--lens` holds the filter and `data-lensed` switches the glass to it (see styles.css). The filter is sized to
 * the element, so while a control changes shape (the dock folding) the last map stretches with it; a new map is
 * drawn only once the size has settled, in idle time, and encoded off the main thread. Keep `refract` on small
 * floating controls: panels you read (`glass-thick`) stay frosted, where a rim would cost texture memory and
 * nobody could see it.
 */

const SVG_NS = "http://www.w3.org/2000/svg";
// Filters kept for sizes no element uses any more, so a control that comes back doesn't redraw its map.
const SPARE = 12;
const SETTLE_MS = 140;

type Lens = { id: string; users: number; node: SVGFilterElement; lastUsed: number; ready: Promise<void>; url?: string };

const lenses = new Map<string, Lens>();
// The lens an element wears, and the one being drawn for it.
const keyOf = new WeakMap<Element, string>();
const wanted = new WeakMap<Element, string>();
const timers = new WeakMap<Element, number>();
let defs: SVGSVGElement | null = null;
let next = 0;

/** Chromium only: it's the one engine that applies an SVG filter to the backdrop. */
export function canRefract() {
  const brands = (navigator as Navigator & { userAgentData?: { brands: { brand: string }[] } }).userAgentData?.brands;
  return !!brands?.some((b) => b.brand === "Chromium");
}

/** What wears the lenses: the glass itself where the backdrop can bend, otherwise the copies inside it. */
const copies = !canRefract();
const WEARS = copies ? "[data-refract-copy]" : ".refract";

/**
 * A displacement map for a rounded rectangle: red moves pixels across, green moves them down, 128 is still.
 * Only a band along the rim bends (the slope of a rounded edge), so the middle reads untouched.
 */
function drawMap(w: number, h: number, r: number, band: number) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const image = ctx.createImageData(w, h);
  const d = image.data;
  // Signed distance to the rounded rectangle's edge: negative inside.
  const sdf = (x: number, y: number) => {
    const qx = Math.abs(x - w / 2) - (w / 2 - r);
    const qy = Math.abs(y - h / 2) - (h / 2 - r);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      d[i] = 128;
      d[i + 1] = 128;
      d[i + 2] = 128;
      d[i + 3] = 255;
      // Most of a wide control is its flat middle.
      if (x > band && x < w - band && y > band && y < h - band) continue;
      const px = x + 0.5;
      const py = y + 0.5;
      const inside = -sdf(px, py);
      if (inside <= 0 || inside >= band) continue;
      const t = 1 - inside / band;
      const m = t * t * t;
      const nx = sdf(px + 1, py) - sdf(px - 1, py);
      const ny = sdf(px, py + 1) - sdf(px, py - 1);
      const l = Math.hypot(nx, ny) || 1;
      d[i] = 128 - (nx / l) * m * 127;
      d[i + 1] = 128 - (ny / l) * m * 127;
    }
  }
  ctx.putImageData(image, 0, 0);
  // toBlob encodes off the main thread; toDataURL blocked it for up to a quarter second on first use.
  return new Promise<string>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(URL.createObjectURL(blob)) : reject(new Error("No lens map"))), "image/png"),
  );
}

function lensFor(key: string, w: number, h: number, r: number) {
  const found = lenses.get(key);
  if (found) return found;
  if (!defs) {
    defs = document.createElementNS(SVG_NS, "svg");
    defs.setAttribute("aria-hidden", "true");
    defs.setAttribute("width", "0");
    defs.setAttribute("height", "0");
    defs.style.position = "absolute";
    document.body.append(defs);
  }
  const band = Math.min(22, Math.round(h * 0.42), Math.round(w * 0.42));
  // How far the rim bends, in pixels, kept to what reads as glass rather than a fisheye.
  const scale = Math.min(34, Math.round(h * 0.55));
  const id = `lens-${next++}`;
  const filter = document.createElementNS(SVG_NS, "filter");
  // Sized to the element: if it changes shape, this map stretches with it until its own is drawn.
  Object.entries({
    id,
    x: "0",
    y: "0",
    width: "1",
    height: "1",
    filterUnits: "objectBoundingBox",
    // Safari reads a bounding-box scale against the height for the vertical bend, so copies give it in pixels
    // and let the map fill the filter's region on its own.
    primitiveUnits: copies ? "userSpaceOnUse" : "objectBoundingBox",
    "color-interpolation-filters": "sRGB",
  }).forEach(([k, v]) => filter.setAttribute(k, v));
  const image = document.createElementNS(SVG_NS, "feImage");
  Object.entries(copies ? {} : { x: "0", y: "0", width: "1", height: "1" }).forEach(([k, v]) => image.setAttribute(k, v));
  image.setAttribute("preserveAspectRatio", "none");
  image.setAttribute("result", "map");
  const displace = document.createElementNS(SVG_NS, "feDisplacementMap");
  // In bounding-box units the scale is a fraction of the width.
  Object.entries({ in: "SourceGraphic", in2: "map", scale: String(copies ? scale : scale / w), xChannelSelector: "R", yChannelSelector: "G" }).forEach(
    ([k, v]) => displace.setAttribute(k, v),
  );
  filter.append(image, displace);
  defs.append(filter);
  const lens: Lens = { id, users: 0, node: filter, lastUsed: 0, ready: Promise.resolve() };
  // Nobody wears it until the map is in: a filter without its map would shift the whole backdrop.
  lens.ready = drawMap(w, h, r, band)
    .then((url) => {
      lens.url = url;
      image.setAttribute("href", url);
    })
    // Without a map the glass just stays frosted.
    .catch(() => {});
  lenses.set(key, lens);
  return lens;
}

function unuse(lens: Lens) {
  lens.users--;
  lens.lastUsed = performance.now();
  // Drop the least recently used maps nobody wears.
  const spare = [...lenses.entries()].filter(([, l]) => l.users <= 0).sort((a, b) => a[1].lastUsed - b[1].lastUsed);
  for (const [k, l] of spare.slice(0, Math.max(0, spare.length - SPARE))) {
    l.node.remove();
    if (l.url) URL.revokeObjectURL(l.url);
    lenses.delete(k);
  }
}

function release(el: Element) {
  const key = keyOf.get(el);
  if (!key) return;
  keyOf.delete(el);
  const lens = lenses.get(key);
  if (lens) unuse(lens);
}

function fit(el: HTMLElement, w: number, h: number) {
  if (w < 8 || h < 8) return;
  // Sizes snap to a small grid. The map stretches with the element, so a few pixels either way look the same,
  // and a dock that settles a pixel off doesn't draw another map.
  const qw = Math.round(w / 8) * 8;
  const qh = Math.round(h / 2) * 2;
  const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
  const r = Math.round(Math.min(radius, qw / 2, qh / 2));
  const key = `${qw}x${qh}r${r}`;
  if (keyOf.get(el) === key || wanted.get(el) === key) return;
  wanted.set(el, key);
  const lens = lensFor(key, qw, qh, r);
  lens.users++;
  // The old lens stays on until the new one is ready, so the glass never flickers flat.
  void lens.ready.then(() => {
    if (!lens.url || wanted.get(el) !== key || !el.isConnected) return unuse(lens);
    wanted.delete(el);
    release(el);
    keyOf.set(el, key);
    el.style.setProperty("--lens", `url(#${lens.id})`);
    el.dataset.lensed = "";
  });
}

// Safari has no idle callbacks; there the map is drawn on the next task.
const idle = (f: () => void) => (typeof requestIdleCallback === "function" ? requestIdleCallback(f, { timeout: 500 }) : setTimeout(f));

function forget(el: HTMLElement) {
  window.clearTimeout(timers.get(el));
  wanted.delete(el);
  release(el);
  el.style.removeProperty("--lens");
  delete el.dataset.lensed;
}

/**
 * Watches the page for `.refract` glass (or, outside Chromium, the copies inside it) and keeps each one's lens
 * fitted to its size. Call once at startup; it does nothing with reduced transparency on, and undoes itself if
 * that turns on.
 */
export function startRefraction() {
  const reduced = matchMedia("(prefers-reduced-transparency: reduce)");
  const watched = new Set<HTMLElement>();
  const sizes = new ResizeObserver((entries) => {
    for (const { target, borderBoxSize } of entries) {
      const el = target as HTMLElement;
      // The observer already knows the size, so nothing has to lay the page out to ask. Hidden glass (a rail's
      // arrows until you point at the row) reports nothing and is skipped.
      const { inlineSize: w, blockSize: h } = borderBoxSize[0];
      window.clearTimeout(timers.get(el));
      if (w < 8 || h < 8) continue;
      // Wait until the shape stops changing, then fit in idle time: refraction can arrive a moment late,
      // a page switch or a scroll can't.
      timers.set(
        el,
        window.setTimeout(() => idle(() => el.isConnected && fit(el, w, h)), SETTLE_MS),
      );
    }
  });
  const add = (el: HTMLElement) => {
    if (watched.has(el)) return;
    watched.add(el);
    sizes.observe(el);
  };
  const remove = (el: HTMLElement) => {
    if (!watched.delete(el)) return;
    sizes.unobserve(el);
    forget(el);
  };
  const each = (node: Node, f: (el: HTMLElement) => void) => {
    if (!(node instanceof HTMLElement)) return;
    if (node.matches(WEARS)) f(node);
    node.querySelectorAll<HTMLElement>(WEARS).forEach(f);
  };
  const tree = new MutationObserver((records) => {
    for (const record of records) {
      record.removedNodes.forEach((n) => each(n, remove));
      record.addedNodes.forEach((n) => each(n, add));
    }
  });
  const start = () => {
    tree.observe(document.body, { childList: true, subtree: true });
    each(document.body, add);
  };
  const stop = () => {
    tree.disconnect();
    [...watched].forEach(remove);
  };
  if (!reduced.matches) start();
  reduced.addEventListener("change", () => (reduced.matches ? stop() : start()));
}
