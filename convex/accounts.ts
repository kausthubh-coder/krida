import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, mutation } from "./functions";
import { assertSafeTarget } from "./lib/deployment";
import { hashPassword, randomHex, requireProfile, sha256 } from "./lib/auth";
import { accountId, checkPassword, findDevice, forget, issueDevice, replacePassword } from "./lib/accounts";

declare const process: { env: Record<string, string | undefined> };

function invalid(message: string): never {
  throw new ConvexError({ code: "INVALID", message });
}

function normalize(value: string) {
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalid("Enter a valid email address.");
  return email;
}

function byEmail(ctx: QueryCtx, email: string) {
  return ctx.db.query("accounts").withIndex("by_email", q => q.eq("email", email)).unique();
}

async function primary(ctx: QueryCtx, token: string) {
  const me = await requireProfile(ctx, token);
  const id = accountId(ctx, me.account);
  const account = id && await ctx.db.get(id);
  if (!account || account.primary !== me._id) invalid("Open the main profile to manage this account.");
  return account;
}

// Explicit assignments keep the original profile ids, libraries, PIN salts and owner flag.
// Never let a browser trusted for one person inherit access to a different person's account.
export const migrate = internalMutation({
  args: {
    groups: v.array(v.object({
      email: v.string(), primary: v.id("profiles"), members: v.array(v.id("profiles")),
      // Explicitly retire a second personal login while retaining its profile and PIN.
      convertPersonal: v.optional(v.array(v.id("profiles"))),
    })),
    confirmProd: v.optional(v.boolean()),
  },
  returns: v.array(v.id("accounts")),
  handler: async (ctx, { groups, confirmProd }) => {
    assertSafeTarget("accounts:migrate", confirmProd);
    const ids: Id<"accounts">[] = [];
    const assignments = new Map<Id<"profiles">, Id<"accounts">>();
    const merged = new Map<Id<"accounts">, Id<"profiles">>();
    const oldKeys = new Set<string | undefined>();
    for (const group of groups) {
      const email = normalize(group.email);
      const p = await ctx.db.get(group.primary);
      const convert = group.convertPersonal ?? [];
      if (!p || p.expiresAt !== undefined || p.sharedViewer || p.managed || group.members.length + convert.length >= 12)
        invalid("Choose a personal profile and up to 11 additional profiles.");
      if (await byEmail(ctx, email)) invalid("That email is already in use.");
      const id = await ctx.db.insert("accounts", {
        primary: p._id, email, friends: [], salt: p.salt, passwordHash: p.passwordHash,
        failedAttempts: p.failedAttempts, lockedUntil: p.lockedUntil,
      });
      ids.push(id);
      if (convert.length) merged.set(id, p._id);
      for (const profileId of [p._id, ...group.members, ...convert]) {
        const member = await ctx.db.get(profileId);
        if (!member || member.expiresAt !== undefined || accountId(ctx, member.account)) invalid("Check the profile assignments.");
        const converting = convert.includes(profileId);
        if (converting) {
          if (member._id === p._id || member.owner || member.managed || member.sharedViewer || member.account !== p.account)
            invalid("Only another personal profile in the same household can become managed.");
        } else if (member._id !== p._id && !member.managed && !member.sharedViewer) invalid("Check the profile assignments.");
        assignments.set(profileId, id);
        oldKeys.add(member.account);
        await ctx.db.patch(profileId, {
          account: id, managed: converting ? true : member.managed,
          passwordHash: randomHex(32), oneTap: member.pinHash ? undefined : true,
        });
      }
    }
    for (const id of ids) await ctx.db.patch(id, { friends: ids.filter(other => other !== id) });
    for (const key of oldKeys) {
      for (const device of await ctx.db.query("devices").withIndex("by_account", q => q.eq("account", key)).collect()) {
        const account = device.lastProfileId && assignments.get(device.lastProfileId);
        const sessions = await ctx.db.query("sessions").withIndex("by_device", q => q.eq("deviceId", device._id)).collect();
        // A device trusted by a retired password must not gain one-tap access to the owner.
        const primaryId = account && merged.get(account);
        const trusted = !primaryId || sessions.some(s => s.profileId === primaryId);
        if (account && trusted && sessions.every(s => assignments.get(s.profileId) === account)) await ctx.db.patch(device._id, { account });
        else if (account || sessions.some(s => assignments.has(s.profileId))) await forget(ctx, device._id);
      }
    }
    return ids;
  },
});

const deviceResult = v.object({ deviceToken: v.string() });
export const login = mutation({
  args: { email: v.string(), password: v.string(), label: v.string() },
  returns: v.union(deviceResult, v.null()),
  handler: async (ctx, { email, password, label }) => {
    const account = await byEmail(ctx, normalize(email));
    if (!password || password.length > 256) return null;
    if (!account) {
      await hashPassword(password, randomHex(16));
      return null;
    }
    if (!await checkPassword(ctx, account, password)) return null;
    return issueDevice(ctx, account._id, label);
  },
});

export const device = query({
  args: { deviceToken: v.string() },
  returns: v.union(v.null(), v.object({ email: v.optional(v.string()), primary: v.optional(v.id("profiles")) })),
  handler: async (ctx, { deviceToken }) => {
    const device = await findDevice(ctx, deviceToken);
    if (!device) return null;
    const id = accountId(ctx, device.account);
    if (!id) return {};
    const account = await ctx.db.get(id);
    return account && { email: account.email, primary: account.primary };
  },
});

type Kind = Doc<"accountLinks">["kind"];
async function link(ctx: QueryCtx, code: string, kind: Kind) {
  const hash = await sha256(code);
  const row = await ctx.db.query("accountLinks").withIndex("by_hash", q => q.eq("hash", hash)).unique();
  return row && row.kind === kind && row.expiresAt > Date.now() ? row : null;
}

async function createLink(ctx: MutationCtx, account: Id<"accounts">, kind: Kind, email?: string) {
  const previous = await ctx.db.query("accountLinks").withIndex("by_kind", q => q.eq("account", account).eq("kind", kind)).unique();
  if (previous) await ctx.db.delete(previous._id);
  const code = randomHex(32);
  const expiresAt = Date.now() + (kind === "invite" ? 7 * 86400_000 : 30 * 60_000);
  await ctx.db.insert("accountLinks", { account, kind, email, hash: await sha256(code), expiresAt });
  return code;
}

export const invite = mutation({
  args: { token: v.string() },
  returns: v.string(),
  handler: async (ctx, { token }) => {
    const account = await primary(ctx, token);
    return createLink(ctx, account._id, "invite");
  },
});

export const invitation = query({
  args: { code: v.string() },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { code }) => {
    const invite = await link(ctx, code, "invite");
    const account = invite && await ctx.db.get(invite.account);
    return account ? (await ctx.db.get(account.primary))?.name ?? null : null;
  },
});

export const join = mutation({
  args: { code: v.string(), name: v.string(), email: v.string(), password: v.string(), label: v.string() },
  returns: deviceResult,
  handler: async (ctx, args) => {
    const invite = await link(ctx, args.code, "invite");
    const friend = invite && await ctx.db.get(invite.account);
    if (!invite || !friend) invalid("This invite expired or was already used. Ask for a new link.");
    const email = normalize(args.email);
    const name = args.name.trim();
    if (!name || name.length > 24) invalid("Enter a name with 1 to 24 characters.");
    if (args.password.length < 8 || args.password.length > 256) invalid("Use 8 to 256 characters.");
    if (await byEmail(ctx, email)) invalid("That email is already in use. Sign in instead.");
    const primary = await ctx.db.insert("profiles", {
      name, hue: 205, salt: randomHex(16), passwordHash: randomHex(32), order: 0, failedAttempts: 0,
      oneTap: true, prefs: { audioLang: "eng", sounds: true }, prepare: false,
    });
    const salt = randomHex(16);
    const id = await ctx.db.insert("accounts", {
      primary, email, friends: [friend._id], salt, passwordHash: await hashPassword(args.password, salt), failedAttempts: 0,
    });
    await ctx.db.patch(primary, { account: id });
    await ctx.db.patch(friend._id, { friends: [...friend.friends, id] });
    await ctx.db.delete(invite._id);
    return issueDevice(ctx, id, args.label);
  },
});

function mailEnabled() {
  return !!(process.env.RESEND_API_KEY && process.env.KRIDA_MAIL_FROM && process.env.KRIDA_APP_URL);
}

async function sendLink(ctx: MutationCtx, account: Doc<"accounts">, kind: "verify" | "reset", email: string) {
  if (!mailEnabled()) invalid("Email delivery isn’t set up yet. Try signing in with your phone.");
  if ((account.mailAt ?? 0) > Date.now() - 60_000) {
    if (kind === "verify") invalid("Wait a minute before requesting another email.");
    return;
  }
  const code = await createLink(ctx, account._id, kind, email);
  await ctx.db.patch(account._id, { mailAt: Date.now() });
  await ctx.scheduler.runAfter(0, internal.accounts.deliver, { kind, code, email });
}

const mailKind = v.union(v.literal("verify"), v.literal("reset"));
export const deliver = internalAction({
  args: { kind: mailKind, code: v.string(), email: v.string() },
  returns: v.null(),
  handler: async (_, { kind, code, email }) => {
    const url = new URL("/" + kind, process.env.KRIDA_APP_URL);
    url.hash = "code=" + code;
    const subject = kind === "reset" ? "Reset your Krida password" : "Confirm your Krida email";
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer " + process.env.RESEND_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ from: process.env.KRIDA_MAIL_FROM, to: [email], subject,
        text: subject + " using this link within 30 minutes. If you didn’t request this, ignore this email.\n\n" + url.href }),
    });
    if (!response.ok) throw new Error("Krida email failed (" + response.status + ")");
    return null;
  },
});

export const requestReset = mutation({
  args: { email: v.string() },
  returns: v.null(),
  handler: async (ctx, { email }) => {
    if (!mailEnabled()) invalid("Email delivery isn’t set up yet. Try signing in with your phone.");
    const account = await byEmail(ctx, normalize(email));
    if (account?.verified) await sendLink(ctx, account, "reset", account.email);
    return null;
  },
});

export const requestEmail = mutation({
  args: { token: v.string(), email: v.string(), password: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { token, email, password }) => {
    const account = await primary(ctx, token);
    if (!await checkPassword(ctx, account, password)) return false;
    email = normalize(email);
    const existing = await byEmail(ctx, email);
    if (existing && existing._id !== account._id) invalid("That email is already in use.");
    await sendLink(ctx, account, "verify", email);
    return true;
  },
});

export const confirmEmail = mutation({
  args: { code: v.string() },
  returns: v.null(),
  handler: async (ctx, { code }) => {
    const row = await link(ctx, code, "verify");
    if (!row?.email) invalid("This link has expired. Request a new email in Settings.");
    const existing = await byEmail(ctx, row.email);
    if (existing && existing._id !== row.account) invalid("That email is already in use.");
    await ctx.db.patch(row.account, { email: row.email, verified: true, mailAt: undefined });
    await ctx.db.delete(row._id);
    const reset = await ctx.db.query("accountLinks").withIndex("by_kind", q => q.eq("account", row.account).eq("kind", "reset")).unique();
    if (reset) await ctx.db.delete(reset._id);
    return null;
  },
});

export const reset = mutation({
  args: { code: v.string(), password: v.string() },
  returns: v.null(),
  handler: async (ctx, { code, password }) => {
    const row = await link(ctx, code, "reset");
    if (!row) invalid("This link has expired. Request a new password reset.");
    await replacePassword(ctx, row.account, password);
    return null;
  },
});
