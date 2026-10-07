import { ConvexError, v } from "convex/values";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { prefsValidator } from "./schema";
import {
  hashPassword,
  profileFromToken,
  publicProfile,
  randomHex,
  requireProfile,
  safeEqual,
  sha256,
} from "./lib/auth";

const MAX_ATTEMPTS = 5;
const LOCK_MS = 5 * 60 * 1000;

export const list = query({
  args: {},
  handler: async (ctx) => {
    const profiles = await ctx.db.query("profiles").collect();
    return profiles.sort((a, b) => a.order - b.order).map(publicProfile);
  },
});

export const me = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    const profile = await profileFromToken(ctx, token);
    if (!profile) return null;
    return { ...publicProfile(profile), prefs: profile.prefs };
  },
});

export const signIn = mutation({
  args: { profileId: v.id("profiles"), password: v.string() },
  handler: async (ctx, { profileId, password }) => {
    const profile = await ctx.db.get(profileId);
    if (!profile) throw new ConvexError({ code: "NOT_FOUND", message: "That profile no longer exists" });
    const now = Date.now();
    if (profile.lockedUntil && profile.lockedUntil > now) {
      const minutes = Math.ceil((profile.lockedUntil - now) / 60000);
      throw new ConvexError({
        code: "LOCKED",
        message: `Too many wrong passwords. Try again in ${minutes} min.`,
      });
    }
    const hash = await hashPassword(password, profile.salt);
    if (!safeEqual(hash, profile.passwordHash)) {
      const failedAttempts = profile.failedAttempts + 1;
      const locked = failedAttempts >= MAX_ATTEMPTS;
      await ctx.db.patch(profileId, {
        failedAttempts: locked ? 0 : failedAttempts,
        lockedUntil: locked ? now + LOCK_MS : undefined,
      });
      // Returned, not thrown: a thrown error would roll back the attempt counter.
      return { ok: false as const, message: "Wrong password. Check it and try again." };
    }
    await ctx.db.patch(profileId, { failedAttempts: 0, lockedUntil: undefined });
    const token = randomHex(32);
    await ctx.db.insert("sessions", { profileId, tokenHash: await sha256(token), createdAt: now });
    return { ok: true as const, token };
  },
});

export const signOut = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const tokenHash = await sha256(token);
    const session = await ctx.db
      .query("sessions")
      .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
      .unique();
    if (session) await ctx.db.delete(session._id);
  },
});

export const update = mutation({
  args: {
    token: v.string(),
    name: v.optional(v.string()),
    hue: v.optional(v.number()),
    prefs: v.optional(
      prefsValidator,
    ),
  },
  handler: async (ctx, { token, name, hue, prefs }) => {
    const profile = await requireProfile(ctx, token);
    const patch: Record<string, unknown> = {};
    if (name !== undefined) {
      const trimmed = name.trim();
      if (!trimmed) throw new ConvexError({ code: "INVALID", message: "Enter a name" });
      if (trimmed.length > 24) throw new ConvexError({ code: "INVALID", message: "Use 24 characters or fewer" });
      patch.name = trimmed;
    }
    if (hue !== undefined) patch.hue = ((Math.round(hue) % 360) + 360) % 360;
    if (prefs) patch.prefs = prefs;
    await ctx.db.patch(profile._id, patch);
  },
});

export const changePassword = mutation({
  args: { token: v.string(), current: v.string(), next: v.string() },
  handler: async (ctx, { token, current, next }) => {
    const profile = await requireProfile(ctx, token);
    const hash = await hashPassword(current, profile.salt);
    if (!safeEqual(hash, profile.passwordHash)) {
      return { ok: false as const, field: "current" as const, message: "Your current password is wrong" };
    }
    if (next.length < 6) {
      return { ok: false as const, field: "next" as const, message: "Use at least 6 characters" };
    }
    const salt = randomHex(16);
    await ctx.db.patch(profile._id, { salt, passwordHash: await hashPassword(next, salt) });
    // Sign out every other device that used the old password.
    const keep = await sha256(token);
    const sessions = await ctx.db
      .query("sessions")
      .withIndex("by_profile", (q) => q.eq("profileId", profile._id))
      .collect();
    for (const s of sessions) if (s.tokenHash !== keep) await ctx.db.delete(s._id);
    return { ok: true as const };
  },
});

export const validate = internalQuery({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    const profile = await profileFromToken(ctx, token);
    return profile?._id ?? null;
  },
});

export const prefsOf = internalQuery({
  args: { profileId: v.id("profiles") },
  handler: async (ctx, { profileId }) => (await ctx.db.get(profileId))?.prefs ?? null,
});

export const seed = internalMutation({
  args: {
    profiles: v.array(v.object({ name: v.string(), hue: v.number(), password: v.string() })),
  },
  handler: async (ctx, { profiles }) => {
    const existing = await ctx.db.query("profiles").first();
    if (existing) throw new Error("Profiles already exist");
    let order = 0;
    for (const p of profiles) {
      const salt = randomHex(16);
      await ctx.db.insert("profiles", {
        name: p.name,
        hue: p.hue,
        salt,
        passwordHash: await hashPassword(p.password, salt),
        order: order++,
        failedAttempts: 0,
        prefs: { audioLang: "eng", subLang: undefined, sounds: true },
      });
    }
  },
});

export const resetPassword = internalMutation({
  args: { name: v.string(), password: v.string() },
  handler: async (ctx, { name, password }) => {
    const profile = (await ctx.db.query("profiles").collect()).find((p) => p.name === name);
    if (!profile) throw new Error("No such profile");
    const salt = randomHex(16);
    await ctx.db.patch(profile._id, {
      salt,
      passwordHash: await hashPassword(password, salt),
      failedAttempts: 0,
      lockedUntil: undefined,
    });
  },
});

/** Adds one more profile (from the CLI). */
export const add = internalMutation({
  args: { name: v.string(), hue: v.number(), password: v.string() },
  handler: async (ctx, { name, hue, password }) => {
    const all = await ctx.db.query("profiles").collect();
    if (all.some((p) => p.name === name)) throw new Error("A profile with that name exists");
    const salt = randomHex(16);
    return await ctx.db.insert("profiles", {
      name,
      hue,
      salt,
      passwordHash: await hashPassword(password, salt),
      order: Math.max(-1, ...all.map((p) => p.order)) + 1,
      failedAttempts: 0,
      prefs: { audioLang: "eng", subLang: undefined, sounds: true },
    });
  },
});

/** Removes a profile and everything that belongs only to it (from the CLI). */
export const remove = internalMutation({
  args: { name: v.string() },
  handler: async (ctx, { name }) => {
    const profile = (await ctx.db.query("profiles").collect()).find((p) => p.name === name);
    if (!profile) throw new Error("No such profile");
    const id = profile._id;
    const owned = [
      ...(await ctx.db.query("sessions").withIndex("by_profile", (q) => q.eq("profileId", id)).collect()),
      ...(await ctx.db.query("library").withIndex("by_profile", (q) => q.eq("profileId", id)).collect()),
      ...(await ctx.db.query("progress").withIndex("by_profile_updated", (q) => q.eq("profileId", id)).collect()),
      ...(await ctx.db.query("feedback").withIndex("by_profile", (q) => q.eq("profileId", id)).collect()),
      ...(await ctx.db.query("recs").withIndex("by_profile", (q) => q.eq("profileId", id)).collect()),
      ...(await ctx.db.query("connections").withIndex("by_profile", (q) => q.eq("profileId", id)).collect()),
      ...(await ctx.db.query("tracked").withIndex("by_profile", (q) => q.eq("profileId", id)).collect()),
      ...(await ctx.db.query("roomMembers").withIndex("by_profile", (q) => q.eq("profileId", id)).collect()),
    ];
    for (const doc of owned) await ctx.db.delete(doc._id);
    await ctx.db.delete(id);
  },
});
