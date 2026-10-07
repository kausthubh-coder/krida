import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireProfile } from "./lib/auth";

export const list = query({
  args: { token: v.string(), roomId: v.id("rooms") },
  handler: async (ctx, { token, roomId }) => {
    await requireProfile(ctx, token);
    const rows = await ctx.db
      .query("messages")
      .withIndex("by_room", (q) => q.eq("roomId", roomId))
      .order("desc")
      .take(60);
    return rows.reverse();
  },
});

export const send = mutation({
  args: {
    token: v.string(),
    roomId: v.id("rooms"),
    kind: v.union(v.literal("chat"), v.literal("reaction")),
    body: v.string(),
  },
  handler: async (ctx, { token, roomId, kind, body }) => {
    const me = await requireProfile(ctx, token);
    const text = body.trim();
    if (!text) return;
    if (text.length > 500) throw new ConvexError({ code: "INVALID", message: "Keep messages under 500 characters" });
    await ctx.db.insert("messages", { roomId, profileId: me._id, kind, body: text, createdAt: Date.now() });
    // Chatting counts as still watching.
    const room = await ctx.db.get(roomId);
    if (room?.autoStreak) await ctx.db.patch(roomId, { autoStreak: 0 });
  },
});
