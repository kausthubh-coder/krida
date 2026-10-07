import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { requireProfile } from "./lib/auth";
import { enqueue, listChangePending } from "./simkl";
import { internal } from "./_generated/api";

export const list = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const profile = await requireProfile(ctx, token);
    return await ctx.db
      .query("library")
      .withIndex("by_profile", (q) => q.eq("profileId", profile._id))
      .order("desc")
      .collect();
  },
});

/** Titles on my list that someone else saved too: the easy picks when choosing together. */
export const shared = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const me = await requireProfile(ctx, token);
    const others = (await ctx.db.query("profiles").collect()).filter((p) => p._id !== me._id);
    const mine = await ctx.db
      .query("library")
      .withIndex("by_profile", (q) => q.eq("profileId", me._id))
      .order("desc")
      .collect();
    const out = [];
    for (const row of mine) {
      for (const other of others) {
        const theirs = await ctx.db
          .query("library")
          .withIndex("by_profile_imdb", (q) => q.eq("profileId", other._id).eq("imdbId", row.imdbId))
          .first();
        if (theirs) {
          out.push(row);
          break;
        }
      }
    }
    return out;
  },
});

export const has = query({
  args: { token: v.string(), imdbId: v.string() },
  handler: async (ctx, { token, imdbId }) => {
    const profile = await requireProfile(ctx, token);
    const row = await ctx.db
      .query("library")
      .withIndex("by_profile_imdb", (q) => q.eq("profileId", profile._id).eq("imdbId", imdbId))
      .first();
    return row !== null;
  },
});

export const toggle = mutation({
  args: {
    token: v.string(),
    item: v.object({
      type: v.union(v.literal("movie"), v.literal("series")),
      imdbId: v.string(),
      name: v.string(),
      poster: v.optional(v.string()),
      year: v.optional(v.string()),
    }),
    // Explicit target state, so a double click can't flip it back.
    saved: v.boolean(),
  },
  handler: async (ctx, { token, item, saved }) => {
    const profile = await requireProfile(ctx, token);
    const rows = await ctx.db
      .query("library")
      .withIndex("by_profile_imdb", (q) => q.eq("profileId", profile._id).eq("imdbId", item.imdbId))
      .collect();
    const tracked = await ctx.db
      .query("tracked")
      .withIndex("by_profile_id", (q) => q.eq("profileId", profile._id).eq("id", item.imdbId))
      .first();
    const out = { id: item.imdbId, type: item.type, name: item.name, year: item.year };
    if (saved && rows.length === 0) {
      await ctx.db.insert("library", { profileId: profile._id, ...item, addedAt: Date.now() });
      // On the Simkl watchlist too, unless Simkl already has it somewhere (watched, dropped…).
      if (!tracked) await enqueue(ctx, profile._id, "plan", out);
    }
    if (!saved && rows.length > 0) {
      for (const r of rows) await ctx.db.delete(r._id);
      // Off the Simkl watchlist too, but only if it's just planned there: nothing watched is touched.
      if (tracked?.status === "plantowatch" || (await listChangePending(ctx, profile._id, item.imdbId)))
        await enqueue(ctx, profile._id, "unplan", out);
    }
    if (saved !== rows.length > 0) await ctx.scheduler.runAfter(15_000, internal.recs.computeAll, {});
  },
});

/** The Simkl watchlist, kept in My list: new planned titles come in, ones that moved on (watched, dropped) leave. */
export const fromSimkl = internalMutation({
  args: {
    profileId: v.id("profiles"),
    planned: v.array(
      v.object({
        id: v.string(),
        type: v.union(v.literal("movie"), v.literal("series")),
        name: v.string(),
        poster: v.optional(v.string()),
        year: v.optional(v.string()),
        addedAt: v.optional(v.number()),
      }),
    ),
    notPlanned: v.array(v.string()),
  },
  handler: async (ctx, { profileId, planned, notPlanned }) => {
    const find = async (imdbId: string) =>
      await ctx.db
        .query("library")
        .withIndex("by_profile_imdb", (q) => q.eq("profileId", profileId).eq("imdbId", imdbId))
        .first();
    for (const p of planned) {
      // Krida just changed this entry and Simkl hasn't heard yet: Krida's change wins.
      if (await listChangePending(ctx, profileId, p.id)) continue;
      const existing = await find(p.id);
      if (existing) {
        if (!existing.source) await ctx.db.patch(existing._id, { source: "simkl" });
        continue;
      }
      await ctx.db.insert("library", {
        profileId,
        type: p.type,
        imdbId: p.id,
        name: p.name,
        poster: p.poster,
        year: p.year,
        addedAt: p.addedAt ?? Date.now(),
        source: "simkl",
      });
    }
    for (const id of notPlanned) {
      if (await listChangePending(ctx, profileId, id)) continue;
      const row = await find(id);
      if (row?.source === "simkl") await ctx.db.delete(row._id);
    }
  },
});

type Entry = {
  id: string;
  type: "movie" | "series";
  name: string;
  poster?: string;
  year?: string;
  // What the card says under the title.
  note?: string;
  progress?: number;
  at: number;
};

const episode = (s?: number, e?: number) => (s !== undefined && e !== undefined ? `S${s} E${e}` : "");

/**
 * The Library: My list, what you're in the middle of, and what you've watched, from Krida and Simkl
 * together. Krida's own history wins where both know a title.
 */
export const overview = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const me = await requireProfile(ctx, token);
    const list = await ctx.db
      .query("library")
      .withIndex("by_profile", (q) => q.eq("profileId", me._id))
      .order("desc")
      .collect();
    const progress = await ctx.db
      .query("progress")
      .withIndex("by_profile_updated", (q) => q.eq("profileId", me._id))
      .order("desc")
      .take(400);
    const tracked = await ctx.db
      .query("tracked")
      .withIndex("by_profile", (q) => q.eq("profileId", me._id).eq("source", "simkl"))
      .collect();

    const watching = new Map<string, Entry>();
    const watched = new Map<string, Entry>();
    for (const p of progress) {
      const id = p.media.imdbId;
      if (watching.has(id) || watched.has(id) || p.hidden) continue;
      const base = { id, type: p.media.type, name: p.media.name, poster: p.media.poster, year: p.media.year, at: p.updatedAt };
      if (p.media.type === "movie" && p.finished) watched.set(id, { ...base, note: "Watched" });
      else
        watching.set(id, {
          ...base,
          note:
            p.media.type === "series"
              ? `${p.finished ? "Finished" : "On"} ${episode(p.media.season, p.media.episode)}`
              : undefined,
          progress: p.finished ? undefined : p.position / Math.max(1, p.duration),
        });
    }
    for (const t of tracked) {
      if (watching.has(t.id) || watched.has(t.id)) continue;
      const base = {
        id: t.id,
        type: t.type,
        name: t.name,
        poster: t.id.startsWith("tt") ? undefined : t.poster,
        year: t.year,
        at: t.lastWatchedAt ?? t.addedAt ?? 0,
      };
      if (t.status === "watching" || t.status === "hold")
        watching.set(t.id, {
          ...base,
          note:
            t.nextEpisode !== undefined
              ? `Next: ${episode(t.nextSeason ?? 1, t.nextEpisode)}`
              : t.status === "hold"
                ? "On hold"
                : undefined,
          progress: t.watchedEpisodes && t.totalEpisodes ? t.watchedEpisodes / t.totalEpisodes : undefined,
        });
      else if (t.status === "completed") watched.set(t.id, { ...base, note: t.rating ? `You rated it ${t.rating}/10` : t.year });
    }
    const byRecent = (a: Entry, b: Entry) => b.at - a.at;
    return {
      list: list.map((l) => ({
        id: l.imdbId,
        type: l.type,
        name: l.name,
        poster: l.poster,
        year: l.year,
        note: l.year,
        at: l.addedAt,
      })),
      watching: [...watching.values()].sort(byRecent),
      watched: [...watched.values()].sort(byRecent),
    };
  },
});
