import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalQuery, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { internalMutation, mutation } from "./functions";
import { profileFromToken, requireProfile } from "./lib/auth";
import { feedbackRowOf, listRowOf, progressRowOf, simklRowOf, viewingRowOf } from "./lib/libraryViews";
import { handleFrom, pageTitles, pageTitleValidator, publicPageJob } from "./lib/publicPage";
import {
  BIO_MAX, creditsFrom, creditsValidator, likedTitles, NOTE_MAX, PICKS_MAX, recommendValidator, showcase, showcaseValidator, TOP_MAX,
} from "./lib/showcase";
import { unwatchedFor } from "./lib/unwatched";
import { factsOfTitles } from "./wrapped";

/*
 * Public profiles: a page at /u/<handle> that anyone with the link can open, signed in or not. Off until its owner
 * turns it on. Visitors read a stored copy, so a visit reads one document rather than someone's whole history, and a
 * visit asks for a new copy only when something changed and the last is old enough.
 */

const MINUTE = 60_000;
// Building a copy reads the whole history. People with an account (the owner looking at their new score) wait less.
const REBUILD_SIGNED_IN = 2 * MINUTE;
const REBUILD_ANYONE = 60 * MINUTE;
// The credits come from the newest of what they liked; past this many, one more changes nothing.
const MAX_LIKED = 300;

async function publicByHandle(ctx: QueryCtx, handle: string) {
  const profile = await ctx.db.query("profiles").withIndex("by_handle", (q) => q.eq("handle", handle)).first();
  return profile?.isPublic ? profile : null;
}

const pageOf = (ctx: QueryCtx, id: Id<"profiles">) =>
  ctx.db.query("publicPages").withIndex("by_profile", (q) => q.eq("profileId", id)).first();
const choicesOf = (ctx: QueryCtx, id: Id<"profiles">) =>
  ctx.db.query("showcases").withIndex("by_profile", (q) => q.eq("profileId", id)).first();
const jobOf = (ctx: QueryCtx, id: Id<"profiles">) =>
  ctx.db.query("jobs").withIndex("by_name", (q) => q.eq("name", publicPageJob(id))).first();

/** Takes no token, so every visitor shares one cached answer. Null when there's no such page, or it was turned off. */
export const page = query({
  args: { handle: v.string() },
  returns: v.union(v.null(), v.object({
    name: v.string(), hue: v.number(),
    // Missing until the first copy is built, a second or two after the page is turned on.
    titles: v.optional(v.array(pageTitleValidator)),
    showcase: v.optional(showcaseValidator),
    credits: v.optional(creditsValidator),
  })),
  handler: async (ctx, { handle }) => {
    const profile = await publicByHandle(ctx, handle);
    if (!profile) return null;
    const stored = await pageOf(ctx, profile._id);
    return {
      name: profile.name, hue: profile.hue, titles: stored?.titles, credits: stored?.credits,
      showcase: stored ? showcase(stored.titles, await choicesOf(ctx, profile._id) ?? undefined) : undefined,
    };
  },
});

async function startBuild(ctx: MutationCtx, id: Id<"profiles">) {
  const job = await jobOf(ctx, id);
  // `jobId` stays until the copy is saved, so a build that failed is tried again (visit).
  const jobId = await ctx.scheduler.runAfter(0, internal.publicProfiles.build, { profileId: id });
  const run = { ranAt: Date.now(), jobId };
  if (job) await ctx.db.patch(job._id, run);
  else await ctx.db.insert("jobs", { name: publicPageJob(id), ...run });
}

/** Someone opened the page: build a new copy if it's out of date. */
export const visit = mutation({
  args: { handle: v.string(), token: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { handle, token }) => {
    const profile = await publicByHandle(ctx, handle);
    if (!profile) return null;
    const job = await jobOf(ctx, profile._id);
    const ranAt = job?.ranAt ?? 0;
    const wait = (await profileFromToken(ctx, token)) ? REBUILD_SIGNED_IN : REBUILD_ANYONE;
    if (Date.now() - ranAt < wait) return null;
    // Every write to a profile's own tables moves its newest change forward (functions.ts).
    const change = await ctx.db.query("changes").withIndex("by_profile_at", (q) => q.eq("profileId", profile._id)).order("desc").first();
    if (job?.jobId || (change && change.at >= ranAt)) await startBuild(ctx, profile._id);
    return null;
  },
});

async function freeHandle(ctx: QueryCtx, me: Doc<"profiles">) {
  const base = handleFrom(me.name);
  for (let n = 1; ; n++) {
    const handle = n === 1 ? base : `${base}-${n}`;
    if (!(await ctx.db.query("profiles").withIndex("by_handle", (q) => q.eq("handle", handle)).first())) return handle;
  }
}

/** Turns the page on or off. The link stays the same when it's turned back on, or the profile is renamed. */
export const setPublic = mutation({
  args: { token: v.string(), on: v.boolean() },
  returns: v.union(v.null(), v.string()),
  handler: async (ctx, { token, on }) => {
    const me = await requireProfile(ctx, token);
    if (me.sharedViewer || me.expiresAt !== undefined)
      throw new ConvexError({ code: "FORBIDDEN", message: "Only a personal profile can have a public page." });
    if (!on) {
      await ctx.db.patch(me._id, { isPublic: false });
      const stored = await pageOf(ctx, me._id);
      if (stored) await ctx.db.delete(stored._id);
      return null;
    }
    const handle = me.handle ?? await freeHandle(ctx, me);
    if (!me.isPublic) {
      await ctx.db.patch(me._id, { isPublic: true, handle });
      await startBuild(ctx, me._id);
    }
    return handle;
  },
});

const trimmed = (text: string | undefined, max: number) => text?.replace(/\s+/g, " ").trim().slice(0, max).trim() || undefined;

/** Changes what the page leads with. A part left out stays as it is; null hands it back to be filled in from scores. */
export const setShowcase = mutation({
  args: {
    token: v.string(),
    bio: v.optional(v.union(v.null(), v.string())),
    top: v.optional(v.union(v.null(), v.array(v.string()))),
    recommends: v.optional(v.union(v.null(), v.array(recommendValidator))),
    misses: v.optional(v.union(v.null(), v.array(v.string()))),
  },
  returns: v.null(),
  handler: async (ctx, { token, bio, top, recommends, misses }) => {
    const me = await requireProfile(ctx, token);
    if (!me.isPublic) throw new ConvexError({ code: "FORBIDDEN", message: "Turn on your public profile first." });
    const ids = (list: string[], max: number) => [...new Set(list)].slice(0, max);
    const patch = {
      ...(bio !== undefined && { bio: trimmed(bio ?? undefined, BIO_MAX) }),
      ...(top !== undefined && { top: top ? ids(top, TOP_MAX) : undefined }),
      ...(recommends !== undefined && {
        recommends: recommends?.filter((r, i) => recommends.findIndex((o) => o.id === r.id) === i).slice(0, PICKS_MAX)
          .map((r) => ({ id: r.id, note: trimmed(r.note, NOTE_MAX) })),
      }),
      ...(misses !== undefined && { misses: misses ? ids(misses, PICKS_MAX) : undefined }),
    };
    const row = await choicesOf(ctx, me._id);
    if (row) await ctx.db.patch(row._id, patch);
    else await ctx.db.insert("showcases", { profileId: me._id, ...patch });
    return null;
  },
});

const pageArgs = { profileId: v.id("profiles"), cursor: v.union(v.string(), v.null()) };

export const trackedPage = internalQuery({
  args: pageArgs,
  handler: async (ctx, { profileId, cursor }) => {
    const rows = await ctx.db.query("tracked").withIndex("by_profile", (q) => q.eq("profileId", profileId).eq("source", "simkl"))
      .paginate({ cursor, numItems: 150 });
    return { page: rows.page.map(simklRowOf), isDone: rows.isDone, continueCursor: rows.continueCursor };
  },
});

export const playsPage = internalQuery({
  args: pageArgs,
  handler: async (ctx, { profileId, cursor }) => {
    const rows = await ctx.db.query("progress").withIndex("by_profile_updated", (q) => q.eq("profileId", profileId)).order("desc")
      .paginate({ cursor, numItems: 300 });
    return {
      page: rows.page.map((p) => ({ ...progressRowOf(p), private: p.private, ref: p.media.ref?.imdbId })),
      isDone: rows.isDone, continueCursor: rows.continueCursor,
    };
  },
});

export const ownRows = internalQuery({
  args: { profileId: v.id("profiles") },
  handler: async (ctx, { profileId }) => {
    const [viewing, list, feedback, unwatched] = await Promise.all([
      ctx.db.query("viewing").withIndex("by_profile", (q) => q.eq("profileId", profileId)).collect(),
      ctx.db.query("library").withIndex("by_profile", (q) => q.eq("profileId", profileId)).order("desc").collect(),
      ctx.db.query("feedback").withIndex("by_profile", (q) => q.eq("profileId", profileId)).collect(),
      unwatchedFor(ctx, profileId),
    ]);
    return {
      viewing: viewing.map(viewingRowOf), list: list.map(listRowOf), unwatched: [...unwatched],
      feedback: feedback.map((f) => ({ ...feedbackRowOf(f), type: f.type, name: f.name, poster: f.poster, at: f.at })),
    };
  },
});

async function all<T>(load: (cursor: string | null) => Promise<{ page: T[]; isDone: boolean; continueCursor: string }>) {
  const out: T[] = [];
  for (let cursor: string | null = null; ;) {
    const next = await load(cursor);
    out.push(...next.page);
    if (next.isDone) return out;
    cursor = next.continueCursor;
  }
}

/** An action, since a long history is too big for one query. */
export const build = internalAction({
  args: { profileId: v.id("profiles") },
  returns: v.null(),
  handler: async (ctx, { profileId }) => {
    const own = await ctx.runQuery(internal.publicProfiles.ownRows, { profileId });
    const tracked = await all((cursor) => ctx.runQuery(internal.publicProfiles.trackedPage, { profileId, cursor }));
    const plays = await all((cursor) => ctx.runQuery(internal.publicProfiles.playsPage, { profileId, cursor }));
    const titles = pageTitles(tracked, own, plays);
    const liked = likedTitles(titles).slice(0, MAX_LIKED);
    await ctx.runMutation(internal.publicProfiles.save, { profileId, titles, credits: creditsFrom(liked, await factsOfTitles(ctx, liked)) });
    return null;
  },
});

export const save = internalMutation({
  args: { profileId: v.id("profiles"), titles: v.array(pageTitleValidator), credits: creditsValidator },
  returns: v.null(),
  handler: async (ctx, { profileId, titles, credits }) => {
    // Turned off, or the profile deleted, while it was being built.
    if (!(await ctx.db.get(profileId))?.isPublic) return null;
    const stored = await pageOf(ctx, profileId);
    if (stored) await ctx.db.patch(stored._id, { titles, credits });
    else await ctx.db.insert("publicPages", { profileId, titles, credits });
    const job = await jobOf(ctx, profileId);
    if (job) await ctx.db.patch(job._id, { jobId: undefined });
    return null;
  },
});
