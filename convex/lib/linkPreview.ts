import type { PageTitle } from "./publicPage";
import type { Showcase } from "./showcase";

const escapes: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (text: string) => text.replace(/[&<>"']/g, (c) => escapes[c]);

/** A page of nothing but the tags a chat app reads for a link's title, line and picture. */
export function linkPreview(page: { name: string; titles?: PageTitle[]; showcase?: Showcase } | null) {
  const title = page ? `${page.name} on Krida` : "Krida";
  const named = new Map(page?.titles?.map((t) => [t.id, t]));
  const top = page?.showcase?.top.flatMap((id) => named.get(id) ?? []) ?? [];
  const line = page?.showcase?.bio
    ?? (top.length ? `Favourites: ${top.map((t) => t.name).join(", ")}` : page ? "What they’ve watched and how they scored it" : "This profile isn’t public");
  // A backdrop fills a preview better than a poster does; only IMDb titles have one by id.
  const lead = top[0] ?? page?.titles?.[0];
  const image = lead?.id.startsWith("tt") ? `https://images.metahub.space/background/medium/${lead.id}/img` : lead?.poster;
  const tags = [
    ["og:type", "profile"], ["og:site_name", "Krida"], ["og:title", title], ["og:description", line],
    ...(image ? [["og:image", image], ["twitter:card", "summary_large_image"]] : []),
  ];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escape(title)}</title><meta name="description" content="${escape(line)}">${
    tags.map(([name, content]) => `<meta property="${name}" content="${escape(content)}">`).join("")}</head><body></body></html>`;
}
