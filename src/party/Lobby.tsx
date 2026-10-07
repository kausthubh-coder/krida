import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { AnimatePresence } from "motion/react";
import { toast } from "sonner";
import { ArrowLeftIcon, PlayIcon, XIcon } from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { useAuthed } from "../lib/session";
import { art } from "../lib/cinemeta";
import { episodeLabel } from "../lib/format";
import { errorMessage } from "../lib/play";
import { playAdd, playRemove } from "../lib/sound";
import { Art } from "../components/artwork";
import { Avatar, Button, cx, IconButton } from "../components/ui";
import { Finder, type Pick } from "./Finder";
import { LobbyParty, PartyButton, SidePanel } from "./panels";
import { useServerNow, type Member, type RoomData, type Suggestion } from "./shared";

/**
 * The party with nothing playing yet: everyone lands here and picks together. A title you choose
 * goes on the table; when everyone here is in for the same one, it starts.
 */
export function Lobby({
  room,
  online,
  onPick,
  onBack,
}: {
  room: RoomData;
  online: Member[];
  onPick: (pick: Pick) => void;
  onBack: () => void;
}) {
  const { me } = useAuthed();
  const [partyOpen, setPartyOpen] = useState(false);
  const here = online.filter((m) => m.watching || m.isMe);
  const othersHere = here.filter((m) => !m.isMe);

  return (
    <div className="relative isolate h-full overflow-y-auto overscroll-contain bg-page">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[60dvh]"
        style={{
          background: `radial-gradient(60% 70% at 15% 0%, oklch(0.36 0.07 ${me.hue} / 0.4), transparent 70%), radial-gradient(45% 60% at 85% 0%, oklch(0.36 0.07 ${othersHere[0]?.hue ?? 75} / 0.3), transparent 70%)`,
        }}
      />
      <header className="sticky top-0 z-10 flex h-16 items-center gap-3 bg-page/80 px-4 backdrop-blur-xl md:px-8">
        <IconButton label="Back" onClick={onBack}>
          <ArrowLeftIcon />
        </IconButton>
        <p className="min-w-0 flex-1 truncate text-subhead font-semibold">Watch party</p>
        <span className="lg:hidden">
          <PartyButton room={room} online={online} active={partyOpen} tone="plain" onClick={() => setPartyOpen((o) => !o)} />
        </span>
      </header>

      <div className="mx-auto flex w-full max-w-[1400px] gap-8 px-4 pt-2 pb-16 md:px-8">
        <main className="flex min-w-0 flex-1 flex-col gap-6">
          <div className="flex flex-col gap-2">
            <h1 className="font-display text-[length:clamp(2rem,1.4rem+2.4vw,3rem)] leading-[1.05] font-semibold tracking-[-0.025em] text-balance">
              What are we watching?
            </h1>
            <p className="text-subhead text-fg-muted">
              {othersHere.length
                ? "Suggest something. It starts when you’re all in."
                : "Pick something to play, or suggest it for when they get here."}
            </p>
          </div>
          <div className="lg:hidden">
            <WaitingFor room={room} online={online} />
          </div>
          <Finder onPick={onPick} before={<Table room={room} here={here} />} />
        </main>

        <aside className="sticky top-20 hidden h-[calc(100dvh-104px)] w-[360px] shrink-0 flex-col overflow-hidden rounded-sheet bg-surface shadow-raised lg:flex">
          <LobbyParty room={room} online={online} />
        </aside>
      </div>

      <AnimatePresence>
        {partyOpen && (
          <div className="lg:hidden">
            <SidePanel label="Party" onClose={() => setPartyOpen(false)}>
              <LobbyParty room={room} online={online} onClose={() => setPartyOpen(false)} />
            </SidePanel>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** On phones the sidebar is tucked away, so someone you're waiting for gets a card up top. */
function WaitingFor({ room, online }: { room: RoomData; online: Member[] }) {
  const { token, me } = useAuthed();
  const profiles = useQuery(api.profiles.list);
  const invites = useQuery(api.invites.forRoom, { token, roomId: room._id });
  const send = useMutation(api.invites.send);
  const now = useServerNow(1000);
  const onlineIds = new Set(online.map((m) => m._id as string));
  const missing = (profiles ?? []).filter((p) => p._id !== me._id && !onlineIds.has(p._id));
  if (missing.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      {missing.map((p) => {
        const invite = invites?.filter((i) => i.toId === p._id).sort((a, b) => b.createdAt - a.createdAt)[0];
        const pending = invite?.status === "pending" && now < invite.expiresAt;
        const left = pending ? Math.ceil((invite.expiresAt - now) / 1000) : 0;
        return (
          <div key={p._id} className="flex items-center gap-3 rounded-card bg-white/5 p-3">
            <Avatar name={p.name} hue={p.hue} size={32} className="opacity-50" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-body font-medium">{p.name} hasn’t joined yet</p>
              <p className="truncate text-caption text-fg-faint tabular-nums">
                {pending
                  ? `Invite expires in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`
                  : invite?.status === "declined"
                    ? "Said not now"
                    : invite
                      ? "Didn’t answer"
                      : "Not invited yet"}
              </p>
            </div>
            <Button
              className="h-9 px-3.5"
              onClick={() =>
                void send({ token, roomId: room._id, toId: p._id as Id<"profiles"> }).catch((e) =>
                  toast.error(errorMessage(e, "Couldn't send the invite")),
                )
              }
            >
              {pending ? "Invite again" : "Invite"}
            </Button>
          </div>
        );
      })}
    </div>
  );
}

/** What's been suggested, who's in for each, and the countdown when everyone is. */
function Table({ room, here }: { room: RoomData; here: Member[] }) {
  const list = room.suggestions;
  return (
    <section className="flex flex-col gap-3">
      <h3 className="flex items-baseline gap-1.5 text-body font-medium text-fg-muted">
        On the table
        {list.length > 0 && <span className="text-fg-faint tabular-nums">{list.length}</span>}
      </h3>
      {list.length === 0 ? (
        <p className="max-w-[44ch] text-body text-fg-faint">
          Nothing yet. Open anything below or search, and Suggest it. It starts when you’re all in.
        </p>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-6 sm:grid-cols-[repeat(auto-fill,minmax(260px,320px))]">
          {list.map((s, i) => (
            <SuggestionCard key={s.id} room={room} item={s} index={i} here={here} />
          ))}
        </ul>
      )}
    </section>
  );
}

function SuggestionCard({ room, item, index, here }: { room: RoomData; item: Suggestion; index: number; here: Member[] }) {
  const { token, me } = useAuthed();
  const profiles = useQuery(api.profiles.list);
  const vote = useMutation(api.rooms.vote);
  const play = useMutation(api.rooms.playSuggestion);
  const cancel = useMutation(api.rooms.cancelStart);
  const remove = useMutation(api.rooms.removeSuggestion);
  const restore = useMutation(api.rooms.restoreSuggestion);
  const now = useServerNow(250);
  const name = (id: string) => profiles?.find((p) => p._id === id)?.name ?? "Someone";

  const m = item.media;
  const starting = room.starting?.suggestionId === item.id ? room.starting : undefined;
  const countdown = starting ? Math.max(1, Math.ceil((starting.at - now) / 1000)) : 0;
  const someoneElseStarting = !!room.starting && !starting;
  const iAmIn = item.inIds.includes(me._id);
  const waitingOn = here.filter((p) => !item.inIds.includes(p._id));
  const alone = here.length < 2;
  const inPeople = (profiles ?? []).filter((p) => item.inIds.includes(p._id as Id<"profiles">));

  const status = starting
    ? `Starting in ${countdown}`
    : alone
      ? item.by === me._id
        ? "You suggested"
        : `${name(item.by)} suggested`
      : iAmIn
        ? waitingOn.length
          ? `Waiting for ${waitingOn.map((p) => p.name).join(" and ")}`
          : "Everyone’s in"
        : "Waiting for you";

  return (
    <li className="group flex flex-col">
      <div className="relative">
        <Art
          src={m.background ?? art.background(m.imdbId)}
          alt=""
          fallbackTitle={m.name}
          className={cx(
            "aspect-video w-full rounded-card img-outline",
            starting && "ring-2 ring-accent ring-offset-2 ring-offset-page",
          )}
        />
        <IconButton
          label={`Take ${m.name} off the table`}
          size="sm"
          tone="glass"
          className="absolute top-2 right-2 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100"
          onClick={async () => {
            await remove({ token, roomId: room._id, suggestionId: item.id });
            playRemove();
            toast(`Took ${m.name} off the table`, {
              duration: 5000,
              action: { label: "Undo", onClick: () => void restore({ token, roomId: room._id, item, index }) },
            });
          }}
        >
          <XIcon />
        </IconButton>
      </div>
      <p className="mt-3 truncate text-body font-medium" title={m.name}>
        {m.season !== undefined ? `${m.name} · ${episodeLabel(m.season, m.episode)}` : m.name}
      </p>
      <p className="truncate text-caption text-fg-faint">
        {[m.episodeTitle ?? m.year, item.by === me._id ? "you suggested" : `${name(item.by)} suggested`]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <div className="mt-3 flex items-center gap-2">
        <span className="flex shrink-0 -space-x-2">
          {inPeople.map((p) => (
            <Avatar key={p._id} name={p.name} hue={p.hue} size={24} ring />
          ))}
        </span>
        <span
          className={cx(
            "min-w-0 flex-1 truncate text-body tabular-nums",
            starting ? "font-semibold text-accent" : "text-fg-faint",
          )}
          aria-live={starting ? "polite" : undefined}
        >
          {status}
        </span>
        {starting ? (
          <Button variant="ghost" className="h-9 px-3.5" onClick={() => void cancel({ token, roomId: room._id })}>
            Cancel
          </Button>
        ) : alone || iAmIn ? (
          <Button
            variant={alone && !someoneElseStarting ? "primary" : "secondary"}
            className="h-9 px-3.5"
            icon={<PlayIcon weight="fill" />}
            onClick={() => void play({ token, roomId: room._id, suggestionId: item.id })}
          >
            Play now
          </Button>
        ) : (
          <Button
            variant={someoneElseStarting ? "secondary" : "primary"}
            className="h-9 px-3.5"
            onClick={() => {
              playAdd();
              void vote({ token, roomId: room._id, suggestionId: item.id, in: true });
            }}
          >
            I’m in
          </Button>
        )}
      </div>
    </li>
  );
}
