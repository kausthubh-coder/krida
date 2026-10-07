import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { useAuthed } from "../lib/session";
import { useParty, type MyParty } from "../lib/party";
import { useStartParty, type Media } from "../lib/play";
import { useNow } from "../party/shared";
import { StartPartySheet } from "./together";
import { Avatar, cx } from "./ui";

type Ctx = { openStartParty: (media?: Media, startAt?: number) => void };
const PartyUIContext = createContext<Ctx | null>(null);

/** Owns the "Start a watch party" sheet so any button in the app can open it. */
export function PartyUIProvider({ children }: { children: ReactNode }) {
  const start = useStartParty();
  const [state, setState] = useState<{ open: boolean; media?: Media; startAt?: number }>({ open: false });
  const openStartParty = useCallback((media?: Media, startAt?: number) => setState({ open: true, media, startAt }), []);
  return (
    <PartyUIContext.Provider value={{ openStartParty }}>
      {children}
      <StartPartySheet
        open={state.open}
        media={state.media}
        onClose={() => setState((s) => ({ ...s, open: false }))}
        onStart={(inviteIds) => start(inviteIds, state.media, state.startAt)}
      />
    </PartyUIContext.Provider>
  );
}

export function useOpenStartParty() {
  const ctx = useContext(PartyUIContext);
  if (!ctx) throw new Error("useOpenStartParty outside PartyUIProvider");
  return ctx.openStartParty;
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
  // Presence is a heartbeat, so "here" is judged on this clock rather than by the server.
  const now = useNow(10_000);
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
  const navigate = useNavigate();
  const start = useStartParty();
  const openStartParty = useOpenStartParty();
  const others = (profiles ?? []).filter((p) => p._id !== me._id);

  const entry: PartyEntry = party
    ? { kind: "mine", party }
    : live?.[0]
      ? { kind: "theirs", room: live[0] }
      : { kind: "none", others };

  const go = () => {
    if (entry.kind === "mine") navigate(`/watch/${entry.party._id}`);
    else if (entry.kind === "theirs") navigate(`/watch/${entry.room._id}`);
    // With one friend there's nobody to choose: start and invite them.
    else if (others.length === 1) void start([others[0]._id]);
    else openStartParty();
  };
  return { entry, go, loading: party === undefined };
}

function whatLabel(media?: { name: string } | null) {
  return media ? media.name : "picking";
}

/** Header button: where the party lives while you browse. */
export function PartyNavButton() {
  const { entry, go, loading } = usePartyEntry();
  if (loading) return null;
  const base =
    "press flex h-10 max-w-[360px] min-w-0 items-center gap-2 rounded-full bg-white/8 pr-4 pl-1.5 text-body font-medium hover:bg-white/12";

  if (entry.kind === "mine") {
    const { party } = entry;
    return (
      <button onClick={go} className={base} aria-label={`Back to your party, ${whatLabel(party.media)}`}>
        <span className="flex shrink-0 -space-x-2">
          {party.members.slice(0, 3).map((m) => (
            <Avatar key={m._id} name={m.name} hue={m.hue} size={28} ring />
          ))}
        </span>
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-success" />
        <span className="truncate">
          Back to party <span className="text-fg-muted">· {whatLabel(party.media)}</span>
        </span>
      </button>
    );
  }
  if (entry.kind === "theirs") {
    const { room } = entry;
    const names = room.members.map((m) => m.name).join(" and ");
    const what = room.media ? `is watching ${room.media.name}` : "is in a party";
    return (
      <button onClick={go} className={cx(base, "pr-1.5")}>
        <Avatar name={room.members[0].name} hue={room.members[0].hue} size={28} className="ring-2 ring-success" />
        <span className="truncate">
          {names} <span className="text-fg-muted">{what}</span>
        </span>
        <span className="grid h-7 shrink-0 place-items-center rounded-full bg-accent px-3 text-on-accent">Join</span>
      </button>
    );
  }
  const friend = entry.others.length === 1 ? entry.others[0] : undefined;
  return (
    <button onClick={go} className={base}>
      {friend ? (
        <Avatar name={friend.name} hue={friend.hue} size={28} />
      ) : (
        <span className="flex -space-x-2">
          {entry.others.slice(0, 3).map((p) => (
            <Avatar key={p._id} name={p.name} hue={p.hue} size={28} ring />
          ))}
        </span>
      )}
      <span className="truncate">{friend ? `Watch with ${friend.name}` : "Watch together"}</span>
    </button>
  );
}
