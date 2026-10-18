import { useEffect, useRef, useState, type ReactNode } from "react";
import { motion } from "motion/react";
import {
  PopcornIcon,
  XIcon,
} from "@phosphor-icons/react";
import type { Id } from "../../../convex/_generated/dataModel";
import { getMeta, nextEpisode, useAsync } from "../../data/cinemeta";
import { mediaFor, type Media } from "../play";
import { Avatar, cx, IconButton } from "../../ui/ui";
import type { Member, RoomData } from "./shared";
import { presenceLine, type Presence } from "./presence";
import { ChatBody, useUnread } from "./chat";
import { CopyLinkButton, PartyMenu } from "./partyMenu";
import { EpisodesView } from "./episodes";
import { Invites } from "./invitePanel";
import { NextRow } from "./lobby";

/** Both side panels share one width, so the player makes room for them the same way. */
export const PANEL_WIDTH = "wide:w-[372px]";

/** Header buttons: 32px for a mouse, 44px under a finger. */
export const HEADER_ICON = "text-fg-muted pointer-coarse:size-11";

// ---------------------------------------------------------------------------------------------
// The Party button

/**
 * Who's here, in one button, with a dot when there's chat you haven't read. In the player's controls it's an
 * icon in the capsule's glass, not glass of its own.
 */
export function PartyButton({
  room,
  online,
  active,
  onClick,
  tone = "glass",
  className,
}: {
  room: RoomData;
  online: Member[];
  active: boolean;
  onClick: () => void;
  tone?: "glass" | "capsule";
  className?: string;
}) {
  const unread = useUnread(room._id, active, true);
  const label = unread ? `Party, ${unread} new message${unread === 1 ? "" : "s"}` : "Party";
  const dot = unread > 0 && <span className="absolute top-1 right-1 size-2.5 rounded-full bg-accent ring-2 ring-black/60" />;
  if (tone === "capsule")
    return (
      <IconButton
        label={label}
        aria-pressed={active}
        onClick={onClick}
        className={cx("relative size-11", active ? "lens" : "hover:bg-white/14", className)}
      >
        <PopcornIcon weight={active ? "fill" : "regular"} />
        {dot}
      </IconButton>
    );
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      aria-label={label}
      className={cx("press relative flex h-10 items-center gap-2 rounded-full pr-4 pl-1.5 glass", active ? "bg-white/20!" : "hover:bg-white/14!", className)}
    >
      <span className="flex -space-x-2">
        {online.slice(0, 3).map((m) => (
          <Avatar key={m._id} name={m.name} hue={m.hue} size={28} ring className="ring-black/60" />
        ))}
      </span>
      <span className="text-body font-medium">Party</span>
      {unread > 0 && <span className="absolute -top-0.5 -right-0.5 size-3 rounded-full bg-accent ring-2 ring-black" />}
    </button>
  );
}

// ---------------------------------------------------------------------------------------------
// Panels

export function SidePanel({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A dialog on top handles its own Escape.
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  // Closed, focus goes back to the button that opened it, unless it has already moved on.
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const panel = ref.current;
    return () => {
      const at = document.activeElement;
      if ((!at || at === document.body || panel?.contains(at)) && opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return (
    <motion.aside
      ref={ref}
      aria-label={label}
      initial={{ opacity: 0, x: 24 }}
      animate={{ opacity: 1, x: 0, transition: { duration: 0.24, ease: [0.23, 1, 0.32, 1] } }}
      exit={{ opacity: 0, x: 12, transition: { duration: 0.12, ease: "easeIn" } }}
      className={cx(
        "absolute inset-x-3 bottom-[calc(12px+env(safe-area-inset-bottom))] z-20 flex max-h-[80dvh] flex-col overflow-hidden rounded-sheet glass-thick",
        // The same pane, width and margin as the Party panel beside the app (Dock.tsx).
        "h-[70dvh] wide:inset-y-3 wide:right-3 wide:left-auto wide:h-auto wide:max-h-none",
        PANEL_WIDTH,
      )}
    >
      {children}
    </motion.aside>
  );
}

export type UpNext =
  | { kind: "next"; media: Media; addedBy: Id<"profiles"> }
  | { kind: "episode"; media: Media; thumbnail?: string }
  | { kind: "stopped"; by: Id<"profiles"> }
  | { kind: "none" };

/**
 * What comes after this: whatever someone lined up, then the next episode, unless someone said stop.
 * `stoppedNext` is what would have played, for the end card's "Play it anyway".
 */
export function useUpNext(room: RoomData) {
  const media = room.media;
  const series = useAsync(media?.type === "series" ? `meta:series:${media.imdbId}` : null, () =>
    getMeta("series", media!.imdbId),
  );
  const nextEp = series.data && media ? nextEpisode(series.data, media.videoId) : undefined;
  const autoNext = series.data && nextEp ? mediaFor(series.data, nextEp) : undefined;
  const stopped = !!media && room.stopAfter?.videoId === media.videoId;
  const upNext: UpNext = !media
    ? { kind: "none" }
    : stopped
      ? { kind: "stopped", by: room.stopAfter!.by }
      : room.next
        ? { kind: "next", media: room.next.media as Media, addedBy: room.next.addedBy }
        : autoNext
          ? { kind: "episode", media: autoNext, thumbnail: nextEp?.thumbnail }
          : { kind: "none" };
  const stoppedNext = stopped ? ((room.next?.media as Media | undefined) ?? autoNext) : undefined;
  return { upNext, stoppedNext };
}

/** Each member and what they're doing right now. */
function usePresence(room: RoomData, online: Member[]): (Presence & { hue: number })[] {
  const onlineById = new Map(online.map((m) => [m._id as string, m]));
  return room.members.map((m) => {
    const here = onlineById.get(m._id);
    const status = !here
      ? "away"
      : here.buffering
        ? "buffering"
        : here.watching
          ? room.status === "idle"
            ? "here"
            : "watching"
          : "browsing";
    return { id: m._id, name: m.name, hue: m.hue, isMe: m.isMe, status };
  });
}

/**
 * "Party", the people in it and what they're doing, then the link, the rarely used options and a
 * way to close. The title row is as tall as the top nav, so the two read as one bar.
 */
export function PartyHeader({
  room,
  online,
  inPlayer,
  onClose,
}: {
  room: RoomData;
  online: Member[];
  inPlayer?: boolean;
  onClose: () => void;
}) {
  const people = usePresence(room, online);
  const line = presenceLine(people);
  return (
    <div className="flex shrink-0 flex-col gap-2 px-4 pt-3 pb-4">
      <div className="-mr-2 flex h-10 items-center gap-1">
        <h2 className="min-w-0 flex-1 text-title font-semibold">Party</h2>
        <CopyLinkButton roomId={room._id} />
        <PartyMenu room={room} inPlayer={inPlayer} />
        <IconButton label="Close" size="sm" className={HEADER_ICON} onClick={onClose}>
          <XIcon />
        </IconButton>
      </div>
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="flex shrink-0 -space-x-1.5">
          {people.slice(0, 4).map((p) => (
            <span key={p.id} className={cx("relative", p.status === "away" && "opacity-50")}>
              <Avatar name={p.name} hue={p.hue} size={24} className="ring-2 ring-surface" />
              {p.status !== "away" && (
                <span
                  aria-hidden
                  className={cx(
                    "absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-surface",
                    p.status === "browsing" ? "bg-fg-faint" : "bg-success",
                  )}
                />
              )}
            </span>
          ))}
        </span>
        <p className="min-w-0 flex-1 truncate text-body text-fg-muted" title={line}>
          {line}
        </p>
      </div>
    </div>
  );
}

/**
 * The top of the panel: invites, then what's on the table or what's playing and next. It scrolls on
 * its own past half the panel, so the conversation always keeps room.
 */
export function PanelTop({ children }: { children: ReactNode }) {
  return (
    <div className="flex max-h-[50%] min-h-0 shrink-0 flex-col gap-4 overflow-y-auto overscroll-contain px-2 pb-4">{children}</div>
  );
}

/**
 * The party inside the player: who isn't here, what comes next, and the conversation. Episodes
 * swaps in over the chat and back.
 */
export function PartyPanel({
  room,
  online,
  upNext,
  onClose,
}: {
  room: RoomData;
  online: Member[];
  upNext: UpNext;
  onClose: () => void;
}) {
  const [view, setView] = useState<"chat" | "episodes">("chat");
  const isSeries = room.media?.type === "series";
  return (
    <SidePanel label="Party" onClose={onClose}>
      {view === "episodes" && room.media ? (
        <EpisodesView room={room} online={online} onBack={() => setView("chat")} onClose={onClose} />
      ) : (
        <>
          <PartyHeader room={room} online={online} inPlayer onClose={onClose} />
          <PanelTop>
            <Invites room={room} />
            {room.media && <NextRow room={room} upNext={upNext} onEpisodes={isSeries ? () => setView("episodes") : undefined} />}
          </PanelTop>
          <ChatBody room={room} />
        </>
      )}
    </SidePanel>
  );
}
