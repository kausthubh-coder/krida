import { circle } from "./lib/accounts";
import { v } from "convex/values";
import { query, type QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { publicProfile, requireProfile } from "./lib/auth";

/** What the others have been watching lately. */
async function friendRowsFor(ctx: QueryCtx, me: Doc<"profiles">) {
  if (me.sharedViewer) return [];
  const friends = [];
  for (const other of await circle(ctx, me)) {
    if (other._id === me._id || other.expiresAt !== undefined || other.sharedViewer) continue;
    const progress = await ctx.db
      .query("progress")
      .withIndex("by_profile_updated", (q) => q.eq("profileId", other._id))
      .order("desc")
      .take(60);
    const seen = new Set<string>();
    const items = [];
    for (const p of progress) {
      if (p.private || seen.has(p.media.imdbId)) continue;
      seen.add(p.media.imdbId);
      items.push({
        id: p.media.imdbId,
        type: p.media.type,
        name: p.media.name,
        poster: p.media.poster,
        background: p.media.background,
        logo: p.media.logo,
        year: p.media.year,
        genres: [] as string[],
        reason: p.finished ? "Finished" : p.media.season !== undefined ? `On S${p.media.season} E${p.media.episode}` : "Watching",
      });
    }
    if (items.length) friends.push({ key: `friend:${other._id}`, title: `${other.name} has been watching`, style: "poster" as const, items: items.slice(0, 20), profile: publicProfile(other),
      // Their public page, when they have one on.
      handle: other.isPublic ? other.handle : undefined });
  }
  return friends;
}

/** Home's "<friend> has been watching" rows. */
export const friends = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => await friendRowsFor(ctx, await requireProfile(ctx, token)),
});
