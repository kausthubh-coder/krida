import { ConvexError, v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { query } from "./_generated/server";
import { mutation } from "./functions";
import { askable } from "./lib/asks";
import { publicProfile, requireProfile } from "./lib/auth";
import { guestOnly, isGuest } from "./lib/rooms";
import { assertTitleId } from "./lib/titleIds";

/*
 * "I'm in" for another night: a title one friend wants to watch with another, kept until they've watched it. Each row is
 * one profile's answer about one title with one friend; they're both in when both rows say so.
 */

const MAX_IN = 40;
/** The oldest "no" past this is forgotten, so a profile's rows always fit in READ. */
const MAX_NO = 20;
const READ = MAX_IN + MAX_NO;

/** Where I stand with a title, and whether the friend is in. Their "no" is never told: it looks like no answer yet. */
type Asked = Pick<Doc<"asks">, "id" | "type" | "name" | "poster" | "year" | "at"> & { me: Doc<"asks">["state"] | null; them: boolean };

/** Each friend I can ask, with the titles either of us answered about, newest first. */
export const mine = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const me = await requireProfile(ctx, token);
    const friends = await askable(ctx, me);
    if (!friends.length) return [];
    const [own, theirs] = await Promise.all([
      ctx.db.query("asks").withIndex("by_profile", (q) => q.eq("profileId", me._id)).order("desc").take(READ),
      ctx.db.query("asks").withIndex("by_with", (q) => q.eq("withId", me._id)).order("desc").take(READ),
    ]);
    return friends.map((friend) => {
      const titles = new Map<string, Asked>();
      for (const { id, type, name, poster, year, state, at, withId } of own)
        if (withId === friend._id) titles.set(id, { id, type, name, poster, year, me: state, them: false, at });
      for (const { id, type, name, poster, year, state, at, profileId } of theirs) {
        if (profileId !== friend._id || state !== "in") continue;
        const known = titles.get(id);
        titles.set(id, known ? { ...known, them: true, at: Math.max(known.at, at) } : { id, type, name, poster, year, me: null, them: true, at });
      }
      return { friend: publicProfile(friend), titles: [...titles.values()].sort((a, b) => b.at - a.at) };
    });
  },
});

/** Say I'm in for a title with these friends (which asks them), or not now, or take my answer back. */
export const set = mutation({
  args: {
    token: v.string(),
    item: v.object({ id: v.string(), type: v.union(v.literal("movie"), v.literal("series")), name: v.string(),
      poster: v.optional(v.string()), year: v.optional(v.string()) }),
    withIds: v.array(v.id("profiles")),
    state: v.union(v.literal("in"), v.literal("no"), v.literal("clear")),
  },
  returns: v.null(),
  handler: async (ctx, { token, item, withIds, state }) => {
    const me = await requireProfile(ctx, token);
    if (isGuest(me)) throw guestOnly();
    if (me.sharedViewer) throw new ConvexError({ code: "FORBIDDEN", message: "This profile can't ask friends." });
    assertTitleId(item.id);
    const allowed = new Set((await askable(ctx, me)).map((p) => p._id));
    const friends = [...new Set(withIds)];
    if (friends.some((id) => !allowed.has(id))) throw new ConvexError({ code: "FORBIDDEN", message: "Ask a friend or someone on your account." });

    const answered = await ctx.db.query("asks").withIndex("by_title", (q) => q.eq("profileId", me._id).eq("id", item.id)).collect();
    for (const withId of friends) {
      const row = answered.find((r) => r.withId === withId);
      if (state === "clear") {
        if (row) await ctx.db.delete(row._id);
      } else if (row) await ctx.db.patch(row._id, { ...item, state, at: Date.now() });
      else await ctx.db.insert("asks", { profileId: me._id, withId, ...item, state, at: Date.now() });
    }

    const all = await ctx.db.query("asks").withIndex("by_profile", (q) => q.eq("profileId", me._id)).order("desc").collect();
    if (state === "in" && all.filter((r) => r.state === "in").length > MAX_IN)
      throw new ConvexError({ code: "INVALID", message: "You have 40 titles waiting. Take one back first." });
    for (const old of all.filter((r) => r.state === "no").slice(MAX_NO)) await ctx.db.delete(old._id);
    return null;
  },
});
