import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { hashPassword, randomHex, safeEqual, sha256 } from "./auth";

export function accountId(ctx: QueryCtx, key?: string) {
  return key ? ctx.db.normalizeId("accounts", key) : null;
}

export async function household(ctx: QueryCtx, key?: string) {
  return ctx.db.query("profiles").withIndex("by_account", q => q.eq("account", key)).take(100);
}

// Friends share their personal profile, never the household's guest or child profiles.
export async function circle(ctx: QueryCtx, me: Doc<"profiles">) {
  if (me.expiresAt !== undefined) return [];
  const id = accountId(ctx, me.account);
  if (!id) return (await ctx.db.query("profiles").take(200)).filter(p => p.expiresAt === undefined && !accountId(ctx, p.account));
  const account = await ctx.db.get(id);
  const people = await household(ctx, id);
  for (const friend of account?.friends ?? []) {
    const other = await ctx.db.get(friend);
    const profile = other && await ctx.db.get(other.primary);
    if (profile) people.push(profile);
  }
  return people;
}

export async function canContact(ctx: QueryCtx, me: Doc<"profiles">, other: Id<"profiles">) {
  return (await circle(ctx, me)).some(p => p._id === other);
}

// Invitations can come from another participant, even if the host isn't a direct friend.
export async function invitedTo(ctx: QueryCtx, roomId: Id<"rooms">, profileId: Id<"profiles">) {
  const invites = await ctx.db.query("invites").withIndex("by_room", q => q.eq("roomId", roomId)).order("desc").take(100);
  return invites.some(i => i.toId === profileId && i.kind !== "knock" && (i.status === "pending" || i.status === "accepted")
    && Date.now() - i.createdAt <= 10 * 60_000);
}

export async function findDevice(ctx: QueryCtx, deviceToken?: string) {
  if (!deviceToken) return null;
  const tokenHash = await sha256(deviceToken);
  return ctx.db.query("devices").withIndex("by_tokenHash", q => q.eq("tokenHash", tokenHash)).unique();
}

export async function issueDevice(ctx: MutationCtx, account: string, label: string) {
  const deviceToken = randomHex(32);
  await ctx.db.insert("devices", {
    account, label: label.trim().slice(0, 48), tokenHash: await sha256(deviceToken),
    createdAt: Date.now(), lastUsedAt: Date.now(),
  });
  return { deviceToken };
}

export async function forget(ctx: MutationCtx, deviceId: Id<"devices">) {
  const sessions = await ctx.db.query("sessions").withIndex("by_device", q => q.eq("deviceId", deviceId)).collect();
  for (const session of sessions) await ctx.db.delete(session._id);
  await ctx.db.delete(deviceId);
}

// All password entry points share the same counter. Callers must return failures, never throw them.
export async function checkPassword(ctx: MutationCtx, account: Doc<"accounts">, password: string) {
  const now = Date.now();
  if ((account.lockedUntil ?? 0) > now) return false;
  const valid = !!password && safeEqual(await hashPassword(password, account.salt), account.passwordHash);
  const attempts = valid ? 0 : account.failedAttempts + 1;
  await ctx.db.patch(account._id, {
    failedAttempts: attempts >= 5 ? 0 : attempts,
    lockedUntil: attempts >= 5 ? now + 5 * 60_000 : undefined,
  });
  return valid;
}

export async function replacePassword(ctx: MutationCtx, id: Id<"accounts">, password: string, keep?: string) {
  if (password.length < 8 || password.length > 256)
    throw new ConvexError({ code: "INVALID", message: "Use 8 to 256 characters." });
  const salt = randomHex(16);
  await ctx.db.patch(id, { salt, passwordHash: await hashPassword(password, salt), failedAttempts: 0, lockedUntil: undefined });
  const hash = keep && await sha256(keep);
  const current = hash ? await ctx.db.query("sessions").withIndex("by_tokenHash", q => q.eq("tokenHash", hash)).unique() : null;
  for (const d of await ctx.db.query("devices").withIndex("by_account", q => q.eq("account", id)).collect()) {
    if (d._id !== current?.deviceId) await forget(ctx, d._id);
  }
  for (const p of await household(ctx, id)) {
    for (const s of await ctx.db.query("sessions").withIndex("by_profile", q => q.eq("profileId", p._id)).collect()) {
      if (!s.deviceId && s.tokenHash !== hash) await ctx.db.delete(s._id);
    }
  }
  for (const link of await ctx.db.query("accountLinks").withIndex("by_kind", q => q.eq("account", id)).collect())
    await ctx.db.delete(link._id);
}
