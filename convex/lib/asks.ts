import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { circle } from "./accounts";
import { isGuest } from "./rooms";
import { titleIds } from "./titleIds";

/** Who `me` can ask to watch something another night: friends and the household, never a guest or a shared viewer. */
export async function askable(ctx: QueryCtx, me: Doc<"profiles">) {
  if (isGuest(me) || me.sharedViewer) return [];
  return (await circle(ctx, me)).filter((p) => p._id !== me._id && p.expiresAt === undefined && !p.sharedViewer &&
    // A friend's circle has no managed profiles of ours in it, so they'd never see one's ask.
    (!me.managed || p.account === me.account));
}

/**
 * `me` has watched this title, so the asks about it are settled. In private mode nothing a friend sees may change, or
 * it would say what was watched: my answers stay, and an ask I never answered gets a "no", which friends aren't shown.
 */
export async function settleAsks(ctx: MutationCtx, me: Doc<"profiles">, id: string) {
  const ids: string[] = await titleIds(ctx, me._id, id);
  const mine = (await Promise.all(ids.map((id) =>
    ctx.db.query("asks").withIndex("by_title", (q) => q.eq("profileId", me._id).eq("id", id)).collect()))).flat();
  const theirs = (await ctx.db.query("asks").withIndex("by_with", (q) => q.eq("withId", me._id)).collect())
    .filter((r) => ids.includes(r.id));
  if (!me.prefs.private) {
    for (const r of [...mine, ...theirs]) await ctx.db.delete(r._id);
    return;
  }
  for (const { id, type, name, poster, year, state, profileId } of theirs)
    if (state === "in" && !mine.some((m) => m.id === id && m.withId === profileId))
      await ctx.db.insert("asks", { profileId: me._id, withId: profileId, id, type, name, poster, year, state: "no", at: Date.now() });
}
