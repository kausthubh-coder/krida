/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";
import { sha256 } from "../convex/lib/auth";

const modules = import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]);
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

async function fixture() {
  const t = convexTest(schema, modules);
  async function add(name: string, account?: string) {
    const password = "qa-password";
    const profileId = await t.mutation(internal.profiles.add, { name, account, password, hue: 42 });
    const session = await t.mutation(api.profiles.signIn, { profileId, password });
    if (!session.ok) throw new Error(session.message);
    return { profileId, token: session.token, deviceToken: session.deviceToken };
  }
  const home = await add("Home-QA");
  const friend = await add("Friend-QA", "Friends");
  return { t, home, friend };
}

test("account devices open unlocked profiles and check PINs without granting account management", async () => {
  const { t, home, friend } = await fixture();
  const { token, deviceToken } = home;
  const profileId = await t.mutation(api.profiles.addProfile, { token, name: "Family", pin: "0123" });
  await expect(t.mutation(api.profiles.addProfile, { token, name: " family " })).rejects.toThrow(/already has a profile/);
  await expect(t.mutation(api.profiles.addProfile, { token, name: "Other", pin: "123" })).rejects.toThrow(/four-digit/);
  await expect(t.mutation(api.profiles.signIn, { profileId, deviceToken, password: "" })).rejects.toThrow(/personal profile/);
  await expect(t.mutation(api.profiles.signInWithPin, { profileId, deviceToken: friend.deviceToken, pin: "0123" }))
    .rejects.toThrow(/this account/);
  expect(await t.mutation(api.profiles.beginTvLogin, { profileId })).toBeNull();
  const member = await t.mutation(api.profiles.signInWithPin, { profileId, deviceToken, pin: "0123" });
  if (!member.ok) throw new Error(member.message);
  await expect(t.query(api.profiles.devices, { token: member.token })).rejects.toThrow(/personal profile/);
  await expect(t.mutation(api.profiles.addProfile, { token: member.token, name: "Other" })).rejects.toThrow(/personal profile/);
  await t.mutation(api.profiles.unlockMode, { token: member.token, oneTap: true });
  expect((await t.mutation(api.profiles.signIn, { profileId, deviceToken, password: "" })).ok).toBe(true);
  await expect(t.mutation(api.profiles.signIn, { profileId, deviceToken: friend.deviceToken, password: "" })).rejects.toThrow(/personal profile/);
  await expect(t.mutation(api.profiles.signIn, { profileId, password: "" })).rejects.toThrow(/personal profile/);
});

test("a personal profile must opt in to one tap and setting a PIN turns it back off", async () => {
  const { t, home, friend } = await fixture();
  const { token, profileId, deviceToken } = home;
  const open = { profileId, password: "", deviceToken };
  expect((await t.mutation(api.profiles.signIn, open)).ok).toBe(false);
  await t.mutation(api.profiles.unlockMode, { token, oneTap: true });
  expect((await t.mutation(api.profiles.signIn, open)).ok).toBe(true);
  await expect(t.mutation(api.profiles.signIn, { ...open, deviceToken: friend.deviceToken })).rejects.toThrow(/personal profile/);
  await t.mutation(api.profiles.setPin, { token, pin: "1234" });
  expect((await t.mutation(api.profiles.signIn, open)).ok).toBe(false);
  await t.mutation(api.profiles.unlockMode, { token, oneTap: false });
  expect((await t.query(api.profiles.me, { token }))?.hasPin).toBe(false);
  expect((await t.mutation(api.profiles.signIn, open)).ok).toBe(false);
  await t.mutation(api.profiles.forgetDevice, { deviceToken });
  expect(await t.query(api.profiles.me, { token })).toBeNull();
  expect(await t.query(api.profiles.trustedAccount, { deviceToken })).toBeNull();
});

test("desktop approval binds a revocable device, including every profile session on it", async () => {
  const { t, home, friend } = await fixture();
  const { profileId, token } = home;
  const request = await t.mutation(api.profiles.beginTvLogin, { profileId, desktop: true });
  if (!request) throw new Error("No request");
  const { code } = request;
  expect(await t.query(api.profiles.tvLoginStatus, { code, token })).toBe("desktop");
  expect(await t.mutation(api.profiles.approveTvLogin, { code, token: friend.token })).toBe(false);
  expect(await t.mutation(api.profiles.approveTvLogin, { code, token })).toBe(true);
  const desktop = await t.mutation(api.profiles.finishTvLogin, request);
  if (!desktop) throw new Error("No session");
  const id = await t.mutation(api.profiles.addProfile, { token, name: "Family" });
  const second = await t.mutation(api.profiles.signIn, { profileId: id, deviceToken: desktop.deviceToken, password: "" });
  if (!second.ok) throw new Error(second.message);
  const devices = await t.query(api.profiles.devices, { token });
  expect(devices.map(d => [d.label, d.current, d.profileId])).toEqual([["Browser", true, profileId], ["Desktop", false, id]]);
  expect((await t.query(api.profiles.devices, { token: friend.token })).map(d => d.profileId)).toEqual([friend.profileId]);
  await t.mutation(api.profiles.revoke, { token: friend.token, id: devices[1].id });
  expect((await t.query(api.profiles.me, { token: desktop.token }))?._id).toBe(profileId);
  await t.mutation(api.profiles.revoke, { token, id: devices[1].id });
  for (const ended of [desktop, second]) expect(await t.query(api.profiles.me, { token: ended.token })).toBeNull();
  expect(await t.query(api.profiles.trustedAccount, { deviceToken: desktop.deviceToken })).toBeNull();
  expect((await t.query(api.profiles.me, { token }))?._id).toBe(profileId);
});

test("older sessions can be listed and ended without revoking another account", async () => {
  const { t, home, friend } = await fixture();
  const id = await t.run(async ctx => ctx.db.insert("sessions", {
    tokenHash: await sha256("legacy"), profileId: home.profileId, createdAt: 100,
  }));
  const devices = await t.query(api.profiles.devices, { token: home.token });
  expect(devices[1]).toEqual({ id, profileId: home.profileId, lastUsedAt: 100, label: "Earlier sign-in", current: false });
  await t.mutation(api.profiles.revoke, { token: friend.token, id });
  expect((await t.query(api.profiles.me, { token: "legacy" }))?._id).toBe(home.profileId);
  await t.mutation(api.profiles.revoke, { token: home.token, id });
  expect(await t.query(api.profiles.me, { token: "legacy" })).toBeNull();
});

test("sign out others keeps this device and other accounts, and removes legacy sessions", async () => {
  const { t, home, friend } = await fixture();
  const { token, profileId } = home;
  const other = await t.mutation(api.profiles.signIn, { profileId, password: "qa-password" });
  if (!other.ok) throw new Error(other.message);
  await t.run(async ctx => ctx.db.insert("sessions", {
    tokenHash: await sha256("old-tv"), profileId, createdAt: 10,
  }));
  await t.mutation(api.profiles.signOutOthers, { token });
  expect((await t.query(api.profiles.devices, { token })).map(d => d.current)).toEqual([true]);
  expect(await t.query(api.profiles.me, { token: "old-tv" })).toBeNull();
  expect(await t.query(api.profiles.me, { token: other.token })).toBeNull();
  expect(await t.query(api.profiles.trustedAccount, { deviceToken: other.deviceToken })).toBeNull();
  expect((await t.query(api.profiles.me, { token: friend.token }))?._id).toBe(friend.profileId);
});

test("a party can include profiles from this account and another, with their own memberships", async () => {
  const { t, home, friend } = await fixture();
  const profileId = await t.mutation(api.profiles.addProfile, { token: home.token, name: "Family" });
  const family = await t.mutation(api.profiles.signIn, { profileId, password: "", deviceToken: home.deviceToken });
  if (!family.ok) throw new Error(family.message);
  const token = home.token;
  const roomId = await t.mutation(api.rooms.createParty, { token, inviteIds: [profileId, friend.profileId] });
  for (const invitee of [family, friend]) {
    const auth = { token: invitee.token };
    const invites = await t.query(api.invites.mine, auth);
    expect(invites.map(i => i.roomId)).toEqual([roomId]);
    await t.mutation(api.invites.respond, { ...auth, inviteId: invites[0]._id, accept: true });
    await t.mutation(api.rooms.join, { ...auth, roomId });
  }
  const room = await t.query(api.rooms.get, { roomId, token });
  expect(room?.members.map(m => m.name).sort()).toEqual(["Family", "Friend-QA", "Home-QA"]);
});

const credentials = { email: "one@example.test", password: "existing-password", label: "Test browser" };
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

async function migratedAccounts() {
  const t = convexTest(schema, modules);
  const first = await t.mutation(internal.profiles.add, { name: "Owner", hue: 145, password: credentials.password });
  const second = await t.mutation(internal.profiles.add, { name: "Friend", hue: 205, password: "other-password" });
  const session = await t.mutation(api.profiles.signIn, { profileId: first, password: credentials.password });
  if (!session.ok) throw new Error(session.message);
  const token = session.token;
  const family = await t.mutation(api.profiles.addProfile, { token, name: "Family", pin: "1234" });
  const groups = [
    { email: " One@Example.test ", primary: first, members: [family] },
    { email: "two@example.test", primary: second, members: [] },
  ];
  const [id] = await t.mutation(internal.accounts.migrate, { groups });
  return { t, id, token, first, second, family, previous: session.deviceToken, groups };
}

test("migration keeps sessions and PINs, with no public directory or cross-account access", async () => {
  const { t, token, first, family, second, previous, groups } = await migratedAccounts();
  expect((await t.query(api.profiles.me, { token }))?._id).toBe(first);
  expect(await t.query(api.profiles.list, {})).toEqual([]);
  expect(await t.query(api.accounts.device, { deviceToken: previous })).toEqual({ email: credentials.email, primary: first });
  const device = (await t.mutation(api.accounts.login, credentials))!;
  expect((await t.query(api.profiles.list, device)).map(p => p.name)).toEqual(["Owner", "Family"]);
  expect((await t.query(api.profiles.list, { token })).map(p => p.name)).toEqual(["Owner", "Friend", "Family"]);
  expect((await t.mutation(api.profiles.signInWithPin, { ...device, profileId: family, pin: "1234" })).ok).toBe(true);
  await expect(t.mutation(api.profiles.signIn, { ...device, profileId: second, password: "" })).rejects.toThrow(/personal profile/);
  await expect(t.mutation(api.profiles.manage, { token, profileId: second, name: "X", hue: 1 })).rejects.toThrow(/can’t edit/);
  await expect(t.mutation(api.profiles.manage, { token, profileId: first, name: "X", hue: 1, remove: true })).rejects.toThrow(/Keep the main/);
  await expect(t.mutation(internal.accounts.migrate, { groups })).rejects.toThrow(/already in use/);
  vi.stubEnv("CONVEX_CLOUD_URL", "https://marvelous-hare-564.convex.cloud");
  await expect(t.mutation(internal.accounts.migrate, { groups })).rejects.toThrow(/production/);
});

test("merging personal logins keeps both PINs and shared viewers without trusting the retired login's devices", async () => {
  const { t, home, friend } = await fixture();
  const second = await t.mutation(internal.profiles.add, { name: "Second", password: "secondary-password", hue: 70 });
  const session = await t.mutation(api.profiles.signIn, { profileId: second, password: "secondary-password" });
  if (!session.ok) throw new Error(session.message);
  await t.mutation(api.profiles.setPin, { token: session.token, pin: "1052" });
  const kid = await t.mutation(api.profiles.addProfile, { token: home.token, name: "Kid", pin: "0234" });
  await t.mutation(internal.profiles.addSharedViewers, {});
  const shared = (await t.query(api.profiles.list, {})).filter(p => p.sharedViewer);
  const group = { email: credentials.email, primary: home.profileId, members: [kid, ...shared.map(p => p._id)] };
  const migrate = (id: typeof second) => t.mutation(internal.accounts.migrate, { groups: [{ ...group, convertPersonal: [id] }] });
  await expect(migrate(friend.profileId)).rejects.toThrow(/same household/);
  await t.run(ctx => ctx.db.patch(second, { owner: true }));
  await expect(migrate(second)).rejects.toThrow(/same household/);
  await t.run(ctx => ctx.db.patch(second, { owner: undefined }));
  await expect(t.mutation(internal.accounts.migrate, {
    groups: [{ ...group, members: [...group.members, second] }],
  })).rejects.toThrow(/assignments/);
  await migrate(second);
  expect(await t.query(api.accounts.device, { deviceToken: session.deviceToken })).toBeNull();
  expect(await t.query(api.profiles.me, { token: session.token })).toBeNull();
  expect((await t.query(api.profiles.me, { token: home.token }))?.email).toBe(group.email);
  expect(await t.mutation(api.accounts.login, { ...credentials, password: "secondary-password" })).toBeNull();
  const device = (await t.mutation(api.accounts.login, { ...credentials, password: "qa-password" }))!;
  expect((await t.query(api.profiles.list, device)).map(p => p._id)).toEqual([
    home.profileId, second, kid, ...shared.map(p => p._id),
  ]);
  expect(shared.map(p => p.sharedViewer)).toEqual(["family", "guest"]);
  for (const profile of shared)
    expect((await t.mutation(api.profiles.signIn, { ...device, profileId: profile._id, password: "" })).ok).toBe(true);
  for (const [profileId, pin] of [[second, "1052"], [kid, "0234"]] as const) {
    const opened = await t.mutation(api.profiles.signInWithPin, { ...device, profileId, pin });
    if (!opened.ok) throw new Error(opened.message);
    expect((await t.query(api.profiles.me, { token: opened.token }))?.managed).toBe(true);
    await expect(t.mutation(api.accounts.invite, { token: opened.token })).rejects.toThrow(/main profile/);
  }
});

test("password lockout is shared across sign-in forms and expires", async () => {
  const { t, first } = await migratedAccounts();
  for (let i = 0; i < 5; i++)
    expect(await t.mutation(api.accounts.login, { ...credentials, password: "wrong" })).toBeNull();
  expect(await t.mutation(api.accounts.login, credentials)).toBeNull();
  expect((await t.mutation(api.profiles.signIn, { profileId: first, password: credentials.password })).ok).toBe(false);
  vi.setSystemTime(Date.now() + 300_001);
  expect((await t.mutation(api.accounts.login, credentials))?.deviceToken).toMatch(/^[a-f0-9]{64}$/);
});

test("a one-use invite only connects the two friends, never their households or friends of friends", async () => {
  const { t, token, first, second, family } = await migratedAccounts();
  const code = await t.mutation(api.accounts.invite, { token });
  const args = { ...credentials, email: "new@example.test", name: "New", code };
  const device = await t.mutation(api.accounts.join, args);
  await expect(t.mutation(api.accounts.join, args)).rejects.toThrow(/already used/);
  const [p] = await t.query(api.profiles.list, device);
  const opened = await t.mutation(api.profiles.signIn, { profileId: p._id, ...device, password: "" });
  if (!opened.ok) throw new Error(opened.message);
  const auth = { token: opened.token };
  expect((await t.query(api.profiles.list, auth)).map(p => p.name)).toEqual(["New", "Owner"]);
  for (const id of [second, family])
    await expect(t.mutation(api.rooms.createParty, { ...auth, inviteIds: [id] })).rejects.toThrow(/Invite a friend/);
  const roomId = await t.mutation(api.rooms.createParty, { ...auth, inviteIds: [first] });
  expect((await t.query(api.invites.mine, { token })).map(i => i.roomId)).toEqual([roomId]);
  const next = await t.mutation(api.accounts.invite, { token });
  vi.setSystemTime(Date.now() + 7 * 86400_000);
  expect(await t.query(api.accounts.invitation, { code: next })).toBeNull();
});

test("recovery only mails verified addresses and invalidates all sessions, devices and used links", async () => {
  const { t, token, previous } = await migratedAccounts();
  vi.stubEnv("RESEND_API_KEY", "test-only");
  vi.stubEnv("KRIDA_MAIL_FROM", "test@example.test");
  vi.stubEnv("KRIDA_APP_URL", "https://example.test");
  const mail: { text: string; to: string[] }[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    mail.push(JSON.parse(String(init.body)));
    return new Response("{}");
  });
  const email = "new-email@example.test";
  await t.mutation(api.accounts.requestReset, { email: credentials.email });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(mail).toEqual([]);
  expect(await t.mutation(api.accounts.requestEmail, { token, email, password: credentials.password })).toBe(true);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(mail[0].to).toEqual([email]);
  const code = mail[0].text.split("#code=")[1];
  await t.mutation(api.accounts.confirmEmail, { code });
  await expect(t.mutation(api.accounts.confirmEmail, { code })).rejects.toThrow(/expired/);
  // A confirmation must not consume the reset cooldown. Repeated resets still send only once.
  await t.mutation(api.accounts.requestReset, { email });
  await t.mutation(api.accounts.requestReset, { email });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(mail).toHaveLength(2);
  expect(mail[1].to).toEqual([email]);
  const reset = { code: mail[1].text.split("#code=")[1], password: "updated-password" };
  await t.mutation(api.accounts.reset, reset);
  await expect(t.mutation(api.accounts.reset, reset)).rejects.toThrow(/expired/);
  expect(await t.query(api.profiles.me, { token })).toBeNull();
  expect(await t.query(api.accounts.device, { deviceToken: previous })).toBeNull();
  expect(await t.mutation(api.accounts.login, { ...credentials, email })).toBeNull();
  expect((await t.mutation(api.accounts.login, { ...credentials, email, password: reset.password }))?.deviceToken).toMatch(/^[a-f0-9]{64}$/);
});
