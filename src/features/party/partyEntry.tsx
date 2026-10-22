import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { useConvex, useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { toast } from "sonner";
import { PopcornIcon } from "@phosphor-icons/react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { useAuthed } from "../../data/session";
import { useParty, type MyParty } from "./party";
import { errorMessage, useStartParty, type Media } from "../play";
import { useServerNow } from "./shared";
import { useUnread } from "./chat";
import { StartPartySheet } from "./together";
import { cx } from "../../ui/ui";
import { DockTip } from "../../ui/dockTip";
import { STORAGE } from "../../data/storageKeys";

type Ctx = {
  openStartParty: (media?: Media, startAt?: number) => void;
  panelOpen: boolean;
  setPanelOpen: (open: boolean | ((open: boolean) => boolean)) => void;
};
const PartyUIContext = createContext<Ctx | null>(null);

// The panel stays as you left it across a refresh.
const PANEL_KEY = STORAGE.partyPanel;

/** Owns the "Start a watch party" sheet and the Party panel, so any part of the app can open them. */
export function PartyUIProvider({ children }: { children: ReactNode }) {
  const start = useStartParty();
  const [state, setState] = useState<{ open: boolean; media?: Media; startAt?: number }>({ open: false });
  const [panelOpen, setPanelOpen] = useState(() => sessionStorage.getItem(PANEL_KEY) === "open");
  useEffect(() => {
    sessionStorage.setItem(PANEL_KEY, panelOpen ? "open" : "closed");
  }, [panelOpen]);
  const openStartParty = useCallback((media?: Media, startAt?: number) => setState({ open: true, media, startAt }), []);
  return (
    <PartyUIContext.Provider value={{ openStartParty, panelOpen, setPanelOpen }}>
      {children}
      <StartPartySheet
        open={state.open}
        media={state.media}
        onClose={() => setState((s) => ({ ...s, open: false }))}
        onStart={async (inviteIds) => {
          const roomId = await start(inviteIds, state.media, state.startAt);
          if (roomId && !state.media) setPanelOpen(true);
          return !!roomId;
        }}
      />
    </PartyUIContext.Provider>
  );
}

function usePartyUI() {
  const ctx = useContext(PartyUIContext);
  if (!ctx) throw new Error("Party UI used outside PartyUIProvider");
  return ctx;
}

export function useOpenStartParty() {
  return usePartyUI().openStartParty;
}

/** Whether the Party panel is showing beside the page (or over it, on smaller screens). */
export function usePartyPanel() {
  const { panelOpen, setPanelOpen } = usePartyUI();
  return [panelOpen, setPanelOpen] as const;
}

/**
 * Into a party from an invite or the header: a party that's still picking is picked from right
 * here, with the panel open; one that's already watching opens the player.
 */
export function useEnterParty() {
  const { token } = useAuthed();
  const convex = useConvex();
  const navigate = useNavigate();
  const join = useMutation(api.rooms.join);
  const { setPanelOpen } = usePartyUI();
  return useCallback(
    async (roomId: Id<"rooms">) => {
      try {
        await join({ token, roomId });
        const room = await convex.query(api.rooms.get, { token, roomId });
        if (room && room.kind === "party" && room.status === "idle") setPanelOpen(true);
        else navigate(`/watch/${roomId}`);
      } catch (error) {
        toast.error(errorMessage(error, "Couldn't join this party"));
      }
    },
    [token, convex, join, navigate, setPanelOpen],
  );
}

type Profile = { _id: string; name: string; hue: number };
type LiveRoom = NonNullable<ReturnType<typeof useLiveRooms>>[number];

export type PartyEntry =
  | { kind: "mine"; party: MyParty }
  | { kind: "theirs"; room: LiveRoom }
  | { kind: "none"; others: Profile[] };

function useLiveRooms() {
  const { token } = useAuthed();
  const live = useQuery(api.rooms.live, { token });
  // Presence is a heartbeat, so "here" is judged here rather than by the server, on the server's clock.
  const now = useServerNow(10_000);
  return live
    ?.map((r) => ({ ...r, members: r.members.filter((m) => now - m.lastSeenAt < 60_000) }))
    .filter((r) => r.members.length > 0);
}

/**
 * The party, from anywhere: back to yours, into your friend's, or a new one with them. The header
 * button and the Party tab both read this, so they always agree.
 */
export function usePartyEntry() {
  const { me } = useAuthed();
  const party = useParty();
  const live = useLiveRooms();
  const profiles = useQuery(api.profiles.list);
  const start = useStartParty();
  const enter = useEnterParty();
  const { openStartParty, panelOpen, setPanelOpen } = usePartyUI();
  const others = (profiles ?? []).filter((p) => !p.temporary && p._id !== me._id);

  const entry: PartyEntry = party
    ? { kind: "mine", party }
    : live?.[0]
      ? { kind: "theirs", room: live[0] }
      : { kind: "none", others };

  const go = () => {
    // Your own party lives in the panel, wherever you are.
    if (entry.kind === "mine") setPanelOpen((o) => !o);
    else if (entry.kind === "theirs") void enter(entry.room._id);
    // With one friend there's nobody to choose: start and invite them.
    else if (others.length === 1)
      void start([others[0]._id]).then((roomId) => {
        if (roomId) setPanelOpen(true);
      });
    else openStartParty();
  };
  const unread = useUnread(party?._id, panelOpen);
  return { entry, go, panelOpen, unread, loading: party === undefined };
}

function whatLabel(media?: { name: string } | null) {
  return media ? media.name : "picking";
}

/**
 * The dock's party button: your party (it opens and closes the panel), your friend's, or a new one. It's one
 * icon whatever the state, like the dock's other places; faces stay in the party panel, since beside your own
 * avatar a friend's reads as a second you. A dot on the icon says a party is live (green) or has news (white),
 * and the tooltip says the rest.
 */
export function PartyNavButton() {
  // Shown while the party loads too (as "Watch together"), so the dock never changes width under the pointer.
  const { entry, go, panelOpen, unread } = usePartyEntry();
  const base = "dock-item press relative grid size-13 place-items-center rounded-full";
  const icon = (live: boolean, dot?: "live" | "news") => (
    <span className="relative">
      <PopcornIcon aria-hidden size={24} weight={live ? "fill" : "regular"} className="block" />
      {dot && (
        <span
          aria-hidden
          className={cx("absolute -top-0.5 -right-1 size-2.5 rounded-full ring-2 ring-black/40", dot === "news" ? "bg-accent" : "bg-success")}
        />
      )}
    </span>
  );

  if (entry.kind === "mine") {
    const { party } = entry;
    const news = unread > 0 && !panelOpen;
    const label = `Party, ${whatLabel(party.media)}${news ? `, ${unread} new message${unread === 1 ? "" : "s"}` : ""}`;
    return (
      <button
        onClick={go}
        // The tab bar's lens sits here while the panel is open. The dock's stays on the page: the open panel
        // beside it says where it came from, and a second lit pill would read as a second place you're on.
        data-lens="party"
        className={cx(base, "text-fg", panelOpen ? "bg-white/10" : "hover:bg-white/8")}
        aria-expanded={panelOpen}
        aria-controls="party-panel"
        aria-label={label}
      >
        {icon(true, news ? "news" : "live")}
        {!panelOpen && <DockTip>{label}</DockTip>}
      </button>
    );
  }
  if (entry.kind === "theirs") {
    const { room } = entry;
    const names = room.members.map((m) => m.name).join(" and ");
    const what = room.media ? `is watching ${room.media.name}` : "is in a party";
    return (
      <button onClick={go} aria-label={`${names} ${what}. Join`} className={cx(base, "text-fg hover:bg-white/8")}>
        {icon(false, "live")}
        <DockTip>{names} {what}. Join</DockTip>
      </button>
    );
  }
  const friend = entry.others.length === 1 ? entry.others[0] : undefined;
  const label = friend ? `Watch with ${friend.name}` : "Watch together";
  return (
    <button onClick={go} aria-label={label} className={cx(base, "text-fg-muted hover:bg-white/8 hover:text-fg")}>
      {icon(false)}
      <DockTip>{label}</DockTip>
    </button>
  );
}
