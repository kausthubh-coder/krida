import { useMutation } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import { toast } from "../ui/toast";
import { useAuthed } from "./session";
import { useStoredQuery } from "./stored";
import { track } from "./telemetry";

/** Each friend, with the titles either of you wants to watch together another night (convex/asks.ts). */
export type Asks = FunctionReturnType<typeof api.asks.mine>;
export type Friend = Asks[number]["friend"];
export type AskedTitle = Asks[number]["titles"][number];
type Item = FunctionArgs<typeof api.asks.set>["item"];
type Answer = FunctionArgs<typeof api.asks.set>["state"];
/** A friend an answer goes to, and whether they're already in. */
type To = Pick<Friend, "_id" | "name"> & { them: boolean };

export function useAsks(): Asks | undefined {
  const { token } = useAuthed();
  return useStoredQuery(api.asks.mine, { token });
}

/** The asks as they'll be once the server has this answer. */
export function withAnswer(asks: Asks, item: Item, withIds: string[], state: Answer, now: number): Asks {
  return asks.map((entry) => {
    if (!withIds.includes(entry.friend._id)) return entry;
    const them = entry.titles.find((t) => t.id === item.id)?.them ?? false;
    const rest = entry.titles.filter((t) => t.id !== item.id);
    if (state === "clear" && !them) return { ...entry, titles: rest };
    return { ...entry, titles: [{ ...item, me: state === "clear" ? null : state, them, at: now }, ...rest] };
  });
}

/** Answer about a title with some friends. Every place showing it changes at once; a failure puts it back and says so. */
export function useSetAsk() {
  const { token } = useAuthed();
  const set = useMutation(api.asks.set).withOptimisticUpdate((store, { token, item, withIds, state }) => {
    const asks = store.getQuery(api.asks.mine, { token });
    if (asks) store.setQuery(api.asks.mine, { token }, withAnswer(asks, item, withIds, state, Date.now()));
  });
  const answer = async (title: Item, to: To[], state: Answer, where: "row" | "sheet" | "menu" | "undo") => {
    const failed = "Couldn’t save that. Try again.";
    // Convex would hold the change until the connection is back, with the card saying it's done all the while.
    if (!navigator.onLine) return void toast.error(failed);
    const { id, type, name, poster, year } = title;
    try {
      await set({ token, item: { id, type, name, poster, year }, withIds: to.map((f) => f._id), state });
    } catch (e) {
      return void toast.error(e instanceof ConvexError ? ((e.data as { message?: string })?.message ?? failed) : failed);
    }
    track("ask_set", { state, where });
    if (state !== "in") return;
    const asked = to.filter((f) => !f.them).map((f) => f.name);
    if (!asked.length) return void toast(`You’re both in for ${name}`);
    toast(`Asked ${asked.length > 2 ? `${asked.length} friends` : asked.join(" and ")}. It’s on their Home.`,
      { duration: 6000, action: { label: "Undo", onClick: () => void answer(title, to, "clear", "undo") } });
  };
  return answer;
}
