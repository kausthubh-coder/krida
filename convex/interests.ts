import { v } from "convex/values";
import { mutation } from "./functions";
import { accountId } from "./lib/accounts";
import { requireProfile } from "./lib/auth";
import { isTitleId } from "../shared/ids";

/*
 * What someone looked for without playing or rating it: title pages opened and searches made. Claude's picks for the
 * other profiles in an account read it (scripts/picks), because most of them never rate anything. Nobody's app shows it.
 */

const KEEP_MS = 90 * 86_400_000;
// A search box searches while you type, so "sta", "star w" and "star wars" this close together are one search.
const TYPING_MS = 60_000;
// Going back to the same page or search this soon isn't coming back to it, and isn't worth a write.
const AGAIN_MS = 10 * 60_000;

/** Notes one opened title or one search. The apps send it and move on; nothing waits for it. */
export const note = mutation({
  args: {
    token: v.string(),
    opened: v.optional(v.object({ id: v.string(), type: v.union(v.literal("movie"), v.literal("series")), name: v.string() })),
    searched: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { token, opened, searched }) => {
    const me = await requireProfile(ctx, token);
    if (me.expiresAt !== undefined || me.sharedViewer === "guest") return null;
    // The family's viewer is private from the start (addSharedViewers); on anyone else's profile it's their choice.
    if (me.prefs.private && me.sharedViewer !== "family") return null;
    const id = accountId(ctx, me.account);
    const account = id && (await ctx.db.get(id));
    // Only the other profiles' lists read this, so nothing is kept about the account's main one.
    if (account?.primary === me._id) return null;

    const now = Date.now();
    const save = async (kind: "opened" | "searched", key: string, name: string, type?: "movie" | "series") => {
      const row = await ctx.db.query("interests").withIndex("by_key", (q) => q.eq("profileId", me._id).eq("kind", kind).eq("key", key)).first();
      if (row && now - row.at < AGAIN_MS) return;
      if (row) await ctx.db.patch(row._id, { name, times: row.times + 1, at: now });
      else await ctx.db.insert("interests", { profileId: me._id, kind, key, name, type, times: 1, at: now });
    };
    if (opened && isTitleId(opened.id)) await save("opened", opened.id, opened.name.slice(0, 200), opened.type);
    const text = searched?.trim().replace(/\s+/g, " ").slice(0, 100) ?? "";
    if (text.length >= 3) {
      const key = text.toLowerCase();
      const last = await ctx.db.query("interests").withIndex("by_at", (q) => q.eq("profileId", me._id).gt("at", now - TYPING_MS)).order("desc").first();
      const typing = last?.kind === "searched" && last.key !== key && (key.startsWith(last.key) || last.key.startsWith(key));
      if (typing && last.key.length > key.length) return null;
      if (typing && last.times === 1) await ctx.db.delete(last._id);
      await save("searched", key, text);
    }
    for (const old of await ctx.db.query("interests").withIndex("by_at", (q) => q.eq("profileId", me._id).lt("at", now - KEEP_MS)).take(20))
      await ctx.db.delete(old._id);
    return null;
  },
});
