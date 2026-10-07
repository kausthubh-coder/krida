import { useEffect, useState } from "react";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";

export const SITE = import.meta.env.VITE_CONVEX_SITE_URL as string;
export const ONLINE_MS = 20_000;

export type RoomData = NonNullable<FunctionReturnType<typeof api.rooms.get>>;
export type Member = RoomData["members"][number];
export type Suggestion = RoomData["suggestions"][number];

export function useNow(every = 5000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(id);
  }, [every]);
  return now;
}

// This device's clock minus the server's, measured once per session. Countdowns that end on the
// server (invites, switch requests, "starting in 3") read the server's time, so a phone whose clock
// is off still shows the right number.
let serverOffset = 0;
let measuring: Promise<void> | null = null;

/** Date.now() on the server's clock, ticking every `every` ms. */
export function useServerNow(every = 1000) {
  const clock = useMutation(api.rooms.clock);
  const now = useNow(every);
  useEffect(() => {
    measuring ??= (async () => {
      let best = Infinity;
      for (let i = 0; i < 3; i++) {
        const t0 = Date.now();
        const server = await clock({}).catch(() => null);
        const t1 = Date.now();
        if (server !== null && t1 - t0 < best) {
          best = t1 - t0;
          serverOffset = server - (t0 + t1) / 2;
        }
      }
    })();
  }, [clock]);
  return now + serverOffset;
}

/** "Lost" and "Severance S1 E3" read the same way everywhere. */
export function mediaLabel(media: { name: string; season?: number; episode?: number }) {
  return media.season !== undefined && media.episode !== undefined
    ? `${media.name} · S${media.season} E${media.episode}`
    : media.name;
}

/** Back goes where you came from, or home when the page was opened directly. */
export function canGoBack() {
  return ((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0;
}
