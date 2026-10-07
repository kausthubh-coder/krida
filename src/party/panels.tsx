import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { useMutation, useQuery } from "convex/react";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import {
  ArrowLeftIcon,
  ChatTextIcon,
  CheckIcon,
  DotsThreeIcon,
  LinkIcon,
  PaperPlaneRightIcon,
  PlayIcon,
  QueueIcon,
  SignOutIcon,
  SmileyIcon,
  SquaresFourIcon,
  XIcon,
} from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { useAuthed } from "../lib/session";
import { art, episodeTitle, getMeta, useAsync, type Video } from "../lib/cinemeta";
import { episodeLabel, timeLeft } from "../lib/format";
import { errorMessage, mediaFor, type Media } from "../lib/play";
import { playAdd, playMessage, playSend } from "../lib/sound";
import { Art } from "../components/artwork";
import { Avatar, Button, cx, IconButton } from "../components/ui";
import { mediaLabel, useServerNow, type Member, type RoomData } from "./shared";

/** Both side panels share one width, so the player makes room for them the same way. */
export const PANEL_WIDTH = "md:w-[380px]";

export const REACTIONS = ["😂", "😮", "😍", "🔥", "😭", "👏"];

// ---------------------------------------------------------------------------------------------
// Small shared pieces

/** Chat from other people since the panel was last open, with a soft blip as each arrives. */
function useUnread(room: RoomData, open: boolean) {
  const { token, me } = useAuthed();
  const messages = useQuery(api.messages.list, { token, roomId: room._id });
  const [seenAt, setSeenAt] = useState(() => Date.now());
  useEffect(() => {
    if (open) setSeenAt(Date.now());
  }, [open, messages]);
  const heard = useRef<number | null>(null);
  useEffect(() => {
    if (!messages) return;
    const latest = messages.filter((m) => m.kind === "chat" && m.profileId !== me._id).at(-1)?.createdAt ?? 0;
    if (heard.current !== null && latest > heard.current && !open) playMessage();
    heard.current = latest;
  }, [messages, me._id, open]);
  return (messages ?? []).filter((m) => m.kind === "chat" && m.profileId !== me._id && m.createdAt > seenAt).length;
}

/** Chat over the picture is a preference: some people want the picture alone. */
const OVERLAY_KEY = "krida.chatOverlay";
export function useChatOverlayPref() {
  const [on, setOn] = useState(() => localStorage.getItem(OVERLAY_KEY) !== "off");
  useEffect(() => {
    const onStorage = (e: StorageEvent) => e.key === OVERLAY_KEY && setOn(e.newValue !== "off");
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  const set = (value: boolean) => {
    localStorage.setItem(OVERLAY_KEY, value ? "on" : "off");
    setOn(value);
  };
  return [on, set] as const;
}

/** "You and Friend" for whoever is here right now. */
function hereLine(online: Member[]) {
  const others = online.filter((m) => !m.isMe).map((m) => m.name);
  return others.length ? `You and ${others.join(" and ")}` : "Just you so far";
}

/** A menu that drops down from its button and closes on Escape or a click outside. */
function Menu({ label, children }: { label: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    // Capture first, so Escape closes the menu without also closing the panel underneath.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);
  return (
    <div ref={root} className="relative">
      <IconButton
        ref={trigger}
        label={label}
        size="sm"
        className="text-fg-muted"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <DotsThreeIcon weight="bold" />
      </IconButton>
      <div
        role="menu"
        data-open={open || undefined}
        className={cx(
          "absolute top-full right-0 z-10 mt-2 w-60 origin-top-right rounded-card bg-overlay p-1 shadow-overlay",
          "invisible scale-95 opacity-0 transition-[opacity,scale,visibility] duration-100 ease-in",
          "data-open:visible data-open:scale-100 data-open:opacity-100 data-open:duration-200 data-open:ease-snappy",
        )}
      >
        {children(() => setOpen(false))}
      </div>
    </div>
  );
}

function MenuItem({
  icon,
  children,
  onClick,
  danger,
  checked,
}: {
  icon: ReactNode;
  children: ReactNode;
  onClick: () => void;
  danger?: boolean;
  checked?: boolean;
}) {
  return (
    <button
      role={checked === undefined ? "menuitem" : "menuitemcheckbox"}
      aria-checked={checked}
      onClick={onClick}
      className={cx(
        "flex h-10 w-full items-center gap-3 rounded-[8px] px-3 text-left text-body text-fg-muted hover:bg-white/8 hover:text-fg",
        danger && "hover:text-danger",
      )}
    >
      <span className="text-[18px]">{icon}</span>
      <span className="flex-1">{children}</span>
      {checked && <CheckIcon weight="bold" className="text-accent" />}
    </button>
  );
}

/** Copy link, back to picking, chat over video, leave: the things you do rarely. */
function PartyMenu({ room, inPlayer }: { room: RoomData; inPlayer?: boolean }) {
  const { token } = useAuthed();
  const navigate = useNavigate();
  const leave = useMutation(api.rooms.leave);
  const stop = useMutation(api.rooms.stop);
  const [overlay, setOverlay] = useChatOverlayPref();
  return (
    <Menu label="More party options">
      {(close) => (
        <>
          <MenuItem
            icon={<LinkIcon />}
            onClick={() => {
              void navigator.clipboard.writeText(location.href).catch(() => {});
              playAdd();
              toast("Party link copied", { description: "It opens after signing in." });
              close();
            }}
          >
            Copy party link
          </MenuItem>
          {inPlayer && (
            <MenuItem icon={<ChatTextIcon />} checked={overlay} onClick={() => setOverlay(!overlay)}>
              Show chat over the video
            </MenuItem>
          )}
          {room.kind === "party" && room.status !== "idle" && (
            <MenuItem
              icon={<SquaresFourIcon />}
              onClick={() => {
                close();
                void stop({ token, roomId: room._id });
              }}
            >
              Back to picking
            </MenuItem>
          )}
          {room.kind === "party" && (
            <>
              <div className="my-1 h-px bg-line" />
              <MenuItem
                icon={<SignOutIcon />}
                danger
                onClick={async () => {
                  close();
                  await leave({ token, roomId: room._id, announce: true });
                  navigate("/");
                }}
              >
                Leave party
              </MenuItem>
            </>
          )}
        </>
      )}
    </Menu>
  );
}

function CopyLinkButton() {
  const [copied, setCopied] = useState(false);
  return (
    <IconButton
      size="sm"
      className="text-fg-muted"
      label={copied ? "Link copied" : "Copy party link (opens after signing in)"}
      onClick={async () => {
        await navigator.clipboard.writeText(location.href).catch(() => {});
        playAdd();
        setCopied(true);
        setTimeout(() => setCopied(false), 1600);
      }}
    >
      <span className="relative grid size-[1em] place-items-center">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={copied ? "ok" : "link"}
            initial={{ opacity: 0, scale: 0.25, filter: "blur(4px)" }}
            animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
            exit={{ opacity: 0, scale: 0.25, filter: "blur(4px)" }}
            transition={{ type: "spring", duration: 0.3, bounce: 0 }}
            className="grid place-items-center"
          >
            {copied ? <CheckIcon weight="bold" className="text-accent" /> : <LinkIcon />}
          </motion.span>
        </AnimatePresence>
      </span>
    </IconButton>
  );
}

// ---------------------------------------------------------------------------------------------
// The Party button

/** Who's here, in one button, with a dot when there's chat you haven't read. */
export function PartyButton({
  room,
  online,
  active,
  onClick,
  tone = "glass",
}: {
  room: RoomData;
  online: Member[];
  active: boolean;
  onClick: () => void;
  tone?: "glass" | "plain";
}) {
  const unread = useUnread(room, active);
  const label = unread ? `Party, ${unread} new message${unread === 1 ? "" : "s"}` : "Party";
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      aria-label={label}
      className={cx(
        "press relative flex h-10 items-center gap-2 rounded-full pr-4 pl-1.5",
        tone === "glass" && (active ? "bg-white/20 backdrop-blur-md" : "bg-black/40 backdrop-blur-md hover:bg-black/60"),
        tone === "plain" && (active ? "bg-white/15" : "bg-white/8 hover:bg-white/12"),
      )}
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
  return (
    <motion.aside
      aria-label={label}
      initial={{ opacity: 0, x: 24 }}
      animate={{ opacity: 1, x: 0, transition: { duration: 0.24, ease: [0.23, 1, 0.32, 1] } }}
      exit={{ opacity: 0, x: 12, transition: { duration: 0.12, ease: "easeIn" } }}
      className={cx(
        "absolute inset-x-0 bottom-0 z-20 flex max-h-[80dvh] flex-col overflow-hidden rounded-t-sheet bg-raised/95 shadow-overlay backdrop-blur-xl",
        "h-[70dvh] md:inset-y-4 md:right-4 md:left-auto md:h-auto md:max-h-none md:rounded-sheet",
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
 * Everything about the party while something is on: who's here, what comes next, and the
 * conversation. Episodes swaps in over the chat and back.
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
          <div className="flex shrink-0 items-center gap-3 py-3 pr-3 pl-5">
            <span className="flex shrink-0 -space-x-2">
              {online.slice(0, 3).map((m) => (
                <Avatar key={m._id} name={m.name} hue={m.hue} size={28} className="ring-2 ring-raised" />
              ))}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-subhead font-semibold">Party</span>
              <span className="block truncate text-caption text-fg-faint">
                {hereLine(online)} · {room.status === "ready" ? "watching" : "getting ready"}
              </span>
            </span>
            <PartyMenu room={room} inPlayer />
            <IconButton label="Close" size="sm" className="text-fg-muted" onClick={onClose}>
              <XIcon />
            </IconButton>
          </div>
          <PeopleList room={room} online={online} onlyAbsent />
          {room.media && <NextCard room={room} upNext={upNext} onEpisodes={isSeries ? () => setView("episodes") : undefined} />}
          <ChatBody room={room} />
        </>
      )}
    </SidePanel>
  );
}

/** The lobby's sidebar (and its sheet on phones): who's here, then the conversation. */
export function LobbyParty({ room, online, onClose }: { room: RoomData; online: Member[]; onClose?: () => void }) {
  return (
    <>
      <div className="flex shrink-0 items-center gap-1 pt-4 pr-3 pb-2 pl-5">
        <h2 className="flex-1 text-title font-semibold">Party</h2>
        <CopyLinkButton />
        <PartyMenu room={room} />
        {onClose && (
          <IconButton label="Close" size="sm" className="text-fg-muted" onClick={onClose}>
            <XIcon />
          </IconButton>
        )}
      </div>
      <PeopleList room={room} online={online} />
      <ChatBody room={room} />
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// People

/** Each person and what they're doing; anyone who isn't here gets an Invite, with its countdown. */
export function PeopleList({ room, online, onlyAbsent }: { room: RoomData; online: Member[]; onlyAbsent?: boolean }) {
  const { token, me } = useAuthed();
  const profiles = useQuery(api.profiles.list);
  const invites = useQuery(api.invites.forRoom, { token, roomId: room._id });
  const send = useMutation(api.invites.send);
  const now = useServerNow(1000);
  const onlineById = new Map(online.map((m) => [m._id as string, m]));
  const memberById = new Map(room.members.map((m) => [m._id as string, m]));

  const rows = (profiles ?? [])
    .map((p) => {
      const here = onlineById.get(p._id);
      const member = memberById.get(p._id);
      const invite = invites?.filter((i) => i.toId === p._id).sort((a, b) => b.createdAt - a.createdAt)[0];
      const pending = invite?.status === "pending" && now < invite.expiresAt ? invite : undefined;
      const left = pending ? Math.max(0, Math.ceil((pending.expiresAt - now) / 1000)) : 0;
      const status = here
        ? here.buffering
          ? "buffering"
          : here.watching
            ? "here"
            : "browsing"
        : member
          ? "away"
          : pending
            ? `invited · expires in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`
            : invite?.status === "declined"
              ? "said not now"
              : invite
                ? "didn’t answer"
                : "not here";
      return { p, here, member, pending, status };
    })
    .filter((r) => !onlyAbsent || (r.p._id !== me._id && !r.here?.watching));

  if (rows.length === 0) return null;
  return (
    <ul className={cx("flex shrink-0 flex-col px-5", onlyAbsent ? "pb-2" : "pb-3")}>
      {rows.map(({ p, here, member, pending, status }) => (
        <li key={p._id} className="flex h-11 items-center gap-3">
          <span className={cx("relative shrink-0", !here && "opacity-50")}>
            <Avatar name={p.name} hue={p.hue} size={28} />
            {here && (
              <span
                className={cx(
                  "absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-raised",
                  here.watching ? "bg-success" : "bg-fg-faint",
                )}
              />
            )}
          </span>
          <span className="min-w-0 flex-1 truncate text-body">
            <span className="font-medium text-fg">{p._id === me._id ? "You" : p.name}</span>
            <span className="text-fg-faint tabular-nums"> · {status}</span>
          </span>
          {!here && !member && p._id !== me._id && (
            <Button
              variant={pending ? "ghost" : "secondary"}
              className="h-9 px-3.5"
              onClick={() =>
                void send({ token, roomId: room._id, toId: p._id as Id<"profiles"> }).catch((e) =>
                  toast.error(errorMessage(e, "Couldn't send the invite")),
                )
              }
            >
              {pending ? "Invite again" : "Invite"}
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------------------------
// What comes next

function NextCard({ room, upNext, onEpisodes }: { room: RoomData; upNext: UpNext; onEpisodes?: () => void }) {
  const { token, me } = useAuthed();
  const profiles = useQuery(api.profiles.list);
  const setStopAfter = useMutation(api.rooms.setStopAfter);
  const clearNext = useMutation(api.rooms.clearNext);
  const name = (id: string) => (id === me._id ? "You" : (profiles?.find((p) => p._id === id)?.name ?? "Someone"));
  const isSeries = room.media?.type === "series";

  let body: ReactNode;
  if (upNext.kind === "stopped") {
    body = (
      <>
        <div className="flex items-center gap-3">
          <Thumb media={room.media as Media} dim />
          <div className="min-w-0">
            <p className="text-caption font-semibold text-fg-faint">Autoplay off</p>
            <p className="truncate text-body font-medium">Stopping after this{isSeries ? " episode" : ""}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            className="h-9 px-3.5"
            onClick={() => void setStopAfter({ token, roomId: room._id, on: false, videoId: room.media!.videoId })}
          >
            Keep going
          </Button>
          <span className="truncate text-caption text-fg-faint">{name(upNext.by)} turned this on</span>
        </div>
      </>
    );
  } else if (upNext.kind === "none") {
    body = (
      <div className="flex items-center gap-3">
        <p className="min-w-0 flex-1 text-body text-fg-muted">
          Nothing after this. Use <QueueIcon className="inline align-[-2px]" /> on any title to line something up.
        </p>
        {onEpisodes && (
          <Button className="h-9 px-3.5" onClick={onEpisodes}>
            Episodes
          </Button>
        )}
      </div>
    );
  } else {
    body = (
      <>
        <div className="flex items-center gap-3">
          <Thumb media={upNext.media} thumbnail={upNext.kind === "episode" ? upNext.thumbnail : undefined} />
          <div className="min-w-0">
            <p className="text-caption font-semibold text-fg-faint">
              {upNext.kind === "next" ? `Next · lined up by ${name(upNext.addedBy)}` : "Next · plays automatically"}
            </p>
            <p className="truncate text-body font-medium" title={mediaLabel(upNext.media)}>
              {upNext.media.season !== undefined && upNext.media.imdbId === room.media?.imdbId
                ? `${episodeLabel(upNext.media.season, upNext.media.episode)}${upNext.media.episodeTitle ? ` · ${upNext.media.episodeTitle}` : ""}`
                : mediaLabel(upNext.media)}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onEpisodes && (
            <Button className="h-9 px-3.5" onClick={onEpisodes}>
              Episodes
            </Button>
          )}
          {upNext.kind === "next" && (
            <Button variant="ghost" className="h-9 px-3.5" onClick={() => void clearNext({ token, roomId: room._id })}>
              Remove
            </Button>
          )}
          <Button
            variant="ghost"
            className="h-9 px-3.5"
            onClick={() => void setStopAfter({ token, roomId: room._id, on: true, videoId: room.media!.videoId })}
          >
            Stop after this
          </Button>
        </div>
      </>
    );
  }
  return <div className="mx-4 flex shrink-0 flex-col gap-3 rounded-card bg-white/5 p-3">{body}</div>;
}

function Thumb({ media, thumbnail, dim }: { media: Media; thumbnail?: string; dim?: boolean }) {
  return (
    <Art
      src={thumbnail ?? media.background ?? art.background(media.imdbId)}
      alt=""
      fallbackTitle={media.name}
      className={cx("aspect-video w-[72px] shrink-0 rounded-[6px] img-outline", dim && "brightness-50 grayscale")}
    />
  );
}

/** The show's episodes, inside the panel: play one now, or line it up for after this. */
function EpisodesView({
  room,
  online,
  onBack,
  onClose,
}: {
  room: RoomData;
  online: Member[];
  onBack: () => void;
  onClose: () => void;
}) {
  const { token } = useAuthed();
  const media = room.media!;
  const meta = useAsync(`meta:series:${media.imdbId}`, () => getMeta("series", media.imdbId));
  const progress = useQuery(api.progress.forTitle, { token, imdbId: media.imdbId });
  const requestSwitch = useMutation(api.rooms.requestSwitch);
  const setNext = useMutation(api.rooms.setNext);
  const seasons = useMemo(() => {
    const list = [...new Set((meta.data?.videos ?? []).map((v) => v.season))].sort((a, b) => a - b);
    return [...list.filter((s) => s > 0), ...list.filter((s) => s === 0)];
  }, [meta.data?.videos]);
  const [season, setSeason] = useState(media.season ?? 1);
  const [open, setOpen] = useState<string | null>(null);
  const byVideo = useMemo(() => new Map((progress ?? []).map((p) => [p.videoId, p])), [progress]);
  const episodes = (meta.data?.videos ?? []).filter((v) => v.season === season);
  const someoneElseWatching = online.some((m) => !m.isMe && m.watching);
  const current = useRef<HTMLLIElement>(null);
  useEffect(() => {
    current.current?.scrollIntoView({ block: "center" });
  }, [meta.data]);

  const playNow = async (v: Video) => {
    const result = await requestSwitch({ token, roomId: room._id, media: mediaFor(meta.data!, v) }).catch((e) => {
      toast.error(errorMessage(e, "Couldn't switch to that"));
      return null;
    });
    if (result === "asked") onClose();
  };

  return (
    <>
      <div className="flex shrink-0 items-center gap-1 py-3 pr-3 pl-2">
        <IconButton label="Back to chat" size="sm" onClick={onBack}>
          <ArrowLeftIcon />
        </IconButton>
        <h2 className="flex-1 text-title font-semibold">Episodes</h2>
        <IconButton label="Close" size="sm" className="text-fg-muted" onClick={onClose}>
          <XIcon />
        </IconButton>
      </div>
      <div role="tablist" aria-label="Seasons" className="flex shrink-0 gap-1 overflow-x-auto px-5 pb-3 scrollbar-none">
        {seasons.map((s) => (
          <button
            key={s}
            role="tab"
            aria-selected={s === season}
            onClick={() => setSeason(s)}
            className={cx(
              "press h-8 shrink-0 rounded-full px-3 text-body font-medium",
              s === season ? "bg-fg text-page" : "text-fg-muted hover:bg-white/8 hover:text-fg",
            )}
          >
            {s === 0 ? "Specials" : `Season ${s}`}
          </button>
        ))}
      </div>
      <ol className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-3 pb-4">
        {episodes.map((v) => {
          const row = byVideo.get(v.id);
          const isCurrent = v.id === media.videoId;
          const isNext = v.id === room.next?.media.videoId;
          const upcoming = v.released ? new Date(v.released).getTime() > Date.now() : false;
          const expanded = open === v.id && !isCurrent;
          return (
            <li key={v.id} ref={isCurrent ? current : undefined} className={cx("rounded-control", (isCurrent || expanded) && "bg-white/6")}>
              <button
                disabled={upcoming || isCurrent}
                onClick={() => setOpen(expanded ? null : v.id)}
                aria-expanded={expanded}
                className={cx("flex w-full items-center gap-3 p-2 text-left", row?.finished && !isCurrent && "opacity-55")}
              >
                <Art
                  src={v.thumbnail ?? art.background(media.imdbId)}
                  alt=""
                  className="aspect-video w-24 shrink-0 rounded-[6px] img-outline"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body font-medium">
                    <span className="text-fg-faint tabular-nums">{v.episode}.</span> {episodeTitle(v)}
                  </span>
                  <span className={cx("block truncate text-caption", isCurrent || isNext ? "text-accent" : "text-fg-faint")}>
                    {isCurrent
                      ? "Watching now"
                      : isNext
                        ? "Lined up for after this"
                        : upcoming
                          ? "Not out yet"
                          : row?.finished
                            ? "Watched"
                            : row
                              ? timeLeft(row.position, row.duration)
                              : (v.overview ?? "")}
                  </span>
                </span>
              </button>
              {expanded && (
                <div className="flex flex-wrap gap-2 px-2 pb-2">
                  <Button variant="primary" className="h-9 px-3.5" icon={<PlayIcon weight="fill" />} onClick={() => void playNow(v)}>
                    {someoneElseWatching ? "Ask to play now" : "Play now"}
                  </Button>
                  {!isNext && (
                    <Button
                      className="h-9 px-3.5"
                      icon={<QueueIcon />}
                      onClick={() => {
                        playAdd();
                        void setNext({ token, roomId: room._id, media: mediaFor(meta.data!, v) });
                        setOpen(null);
                      }}
                    >
                      Play after this
                    </Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Chat

/** Messages, with what happened in the party ("Friend put on Dune") as quiet lines between them. */
export function ChatBody({ room }: { room: RoomData }) {
  const { token, me } = useAuthed();
  const messages = useQuery(api.messages.list, { token, roomId: room._id });
  const send = useMutation(api.messages.send);
  const profiles = useQuery(api.profiles.list);
  const [text, setText] = useState("");
  const [reacting, setReacting] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const byId = new Map((profiles ?? []).map((p) => [p._id as string, p]));

  // The same thing twice in a row (a refresh that re-joined) says nothing new: show it once.
  const shown = useMemo(() => {
    const out: NonNullable<typeof messages> = [];
    for (const m of messages ?? []) {
      if (m.kind === "reaction") continue;
      const prev = out.at(-1);
      if (m.kind === "event" && prev?.kind === "event" && prev.body === m.body && prev.profileId === m.profileId) continue;
      out.push(m);
    }
    return out;
  }, [messages]);

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [shown.length]);

  return (
    <>
      <div ref={list} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-5 pt-4 pb-3">
        {shown.length === 0 && (
          <p className="m-auto max-w-[28ch] py-12 text-center text-body text-fg-faint">
            Messages stay with this party. Say something, or react with the smiley.
          </p>
        )}
        <div className="mt-auto" />
        {shown.map((m) => {
          const author = byId.get(m.profileId);
          if (m.kind === "event")
            return (
              <p key={m._id} className="text-center text-caption text-fg-faint">
                <span className="font-medium text-fg-muted">{m.profileId === me._id ? "You" : (author?.name ?? "Someone")}</span> {m.body}
              </p>
            );
          const mine = m.profileId === me._id;
          return (
            <div key={m._id} className={cx("flex gap-2", mine && "flex-row-reverse")}>
              {author && <Avatar name={author.name} hue={author.hue} size={24} className="mt-0.5" />}
              <p
                className={cx(
                  "max-w-[80%] rounded-[14px] px-3 py-2 text-body break-words",
                  mine ? "bg-accent/20 text-fg" : "bg-white/8 text-fg",
                )}
              >
                {m.body}
              </p>
            </div>
          );
        })}
      </div>
      <div className="flex shrink-0 flex-col gap-2 border-t border-line px-4 pt-3 pb-4">
        <AnimatePresence initial={false}>
          {reacting && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto", transition: { duration: 0.2, ease: [0.23, 1, 0.32, 1] } }}
              exit={{ opacity: 0, height: 0, transition: { duration: 0.12, ease: "easeIn" } }}
              className="flex justify-between overflow-hidden"
            >
              {REACTIONS.map((r) => (
                <button
                  key={r}
                  aria-label={`React ${r}`}
                  onClick={() => void send({ token, roomId: room._id, kind: "reaction", body: r })}
                  className="press grid size-11 place-items-center rounded-full text-[22px] hover:bg-white/8"
                >
                  {r}
                </button>
              ))}
            </motion.div>
          )}
        </AnimatePresence>
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!text.trim()) return;
            void send({ token, roomId: room._id, kind: "chat", body: text });
            playSend();
            setText("");
          }}
        >
          <IconButton
            type="button"
            label={reacting ? "Hide reactions" : "Reactions"}
            aria-pressed={reacting}
            onClick={() => setReacting((r) => !r)}
            className={cx("size-11", reacting ? "text-accent" : "text-fg-muted")}
          >
            <SmileyIcon weight={reacting ? "fill" : "regular"} />
          </IconButton>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Message"
            aria-label="Message"
            maxLength={500}
            className="h-11 min-w-0 flex-1 rounded-full bg-white/8 px-4 text-subhead text-fg outline-none placeholder:text-fg-faint focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-accent"
          />
          <IconButton type="submit" label="Send" className="size-11 bg-accent text-on-accent hover:bg-accent-hover">
            <PaperPlaneRightIcon weight="fill" />
          </IconButton>
        </form>
      </div>
    </>
  );
}

/** Reactions float up over the picture for a moment, then leave. */
export function ReactionLayer({ room, className }: { room: RoomData; className?: string }) {
  const { token } = useAuthed();
  const messages = useQuery(api.messages.list, { token, roomId: room._id });
  const mountedAt = useRef(Date.now());
  const [now, setNow] = useState(Date.now());
  const recent = (messages ?? []).filter(
    (m) => m.kind === "reaction" && m.createdAt > mountedAt.current - 1000 && now - m.createdAt < 2600,
  );
  useEffect(() => {
    if (recent.length === 0) return;
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [recent.length]);
  useEffect(() => {
    setNow(Date.now());
  }, [messages]);
  return (
    <div className={cx("pointer-events-none absolute right-8 bottom-28 h-64 w-24", className)}>
      <AnimatePresence>
        {recent.map((r, i) => (
          <motion.span
            key={r._id}
            initial={{ opacity: 0, y: 0, scale: 0.8 }}
            animate={{ opacity: [0, 1, 1, 0], y: -200, scale: 1, transition: { duration: 2.4, ease: "easeOut" } }}
            className="absolute bottom-0 text-[32px]"
            style={{ left: `${(i * 37) % 60}%` }}
          >
            {r.body}
          </motion.span>
        ))}
      </AnimatePresence>
    </div>
  );
}
