import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { useMutation, useQuery } from "convex/react";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { ArrowLeftIcon } from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { useAuthed } from "../lib/session";
import { getMeta, nextEpisode, useAsync } from "../lib/cinemeta";
import { episodeLabel } from "../lib/format";
import { errorMessage, mediaFor, type Media } from "../lib/play";
import { playAdd, playJoin, playReady } from "../lib/sound";
import { ButtonLink, IconButton, Spinner } from "../components/ui";
import { SourcesSheet } from "../components/sources";
import { Lobby } from "../party/Lobby";
import { Preparing } from "../party/Preparing";
import { Player } from "../party/Player";
import { SwitchPrompt } from "../party/SwitchPrompt";
import { TitleSheet, type Pick } from "../party/Finder";
import { PartyButton, PartyPanel, type UpNext } from "../party/panels";
import { canGoBack, ONLINE_MS, useNow, type Member, type RoomData } from "../party/shared";

export function Watch() {
  const { roomId } = useParams<{ roomId: string }>();
  const { token } = useAuthed();
  const id = roomId as Id<"rooms">;
  const room = useQuery(api.rooms.get, { token, roomId: id });
  const join = useMutation(api.rooms.join);
  const leave = useMutation(api.rooms.leave);
  const [joinError, setJoinError] = useState<string | null>(null);
  const kind = useRef<string | undefined>(undefined);
  kind.current = room?.kind;

  useEffect(() => {
    join({ token, roomId: id }).catch((e) => setJoinError(errorMessage(e, "Couldn't join this party")));
    // Walking away from a party keeps you in it (the header takes you back); a solo room just ends.
    const leaveIfSolo = () => {
      if (kind.current !== "party") void leave({ token, roomId: id });
    };
    window.addEventListener("pagehide", leaveIfSolo);
    return () => {
      window.removeEventListener("pagehide", leaveIfSolo);
      leaveIfSolo();
    };
  }, [id, token, join, leave]);

  const m = room?.media;
  useEffect(() => {
    if (room === undefined || room === null) return;
    document.title = !m
      ? "Watch party — Krida"
      : m.episodeTitle
        ? `${m.name} · ${episodeLabel(m.season, m.episode)} — Krida`
        : `${m.name} — Krida`;
    return () => {
      document.title = "Krida";
    };
  }, [m?.videoId, room === null]); // eslint-disable-line react-hooks/exhaustive-deps

  if (room === undefined)
    return (
      <div className="grid h-dvh place-items-center bg-black">
        <Spinner className="text-fg-faint" />
      </div>
    );
  if (room === null || room.closedAt || joinError)
    return (
      <div className="grid h-dvh place-items-center bg-page px-6 text-center">
        <div className="flex flex-col items-center gap-3">
          <p className="text-subhead font-medium">{joinError ?? "This party has ended"}</p>
          <p className="max-w-[40ch] text-body text-fg-muted">Start a new one from the header, or play something.</p>
          <ButtonLink to="/" className="mt-2">
            Go home
          </ButtonLink>
        </div>
      </div>
    );
  return <Room room={room} />;
}

function Room({ room }: { room: RoomData }) {
  const { token, me } = useAuthed();
  const navigate = useNavigate();
  const now = useNow();
  const profiles = useQuery(api.profiles.list);
  const [partyOpen, setPartyOpen] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [pick, setPick] = useState<Pick | null>(null);
  const chooseSource = useMutation(api.rooms.chooseSource);
  const retry = useMutation(api.rooms.retry);
  const playNow = useMutation(api.rooms.playNow);
  const suggest = useMutation(api.rooms.suggest);
  const heartbeat = useMutation(api.rooms.heartbeat);

  useEffect(() => {
    document.documentElement.dataset.player = "";
    return () => {
      delete document.documentElement.dataset.player;
    };
  }, []);

  const online = room.members.filter((m) => m.isMe || now - m.lastSeenAt < ONLINE_MS);
  const othersHere = online.filter((m) => !m.isMe && m.watching);
  const arrival = useJoinMoments(online);
  useEventToasts(room, partyOpen);

  // A stream that took a while to start gets a cue: you may have looked away while it prepared.
  const preparingSince = useRef<number | null>(null);
  useEffect(() => {
    if (room.status === "preparing") preparingSince.current ??= Date.now();
    else if (room.status === "ready" && preparingSince.current !== null) {
      if (Date.now() - preparingSince.current > 2500) playReady();
      preparingSince.current = null;
    } else preparingSince.current = null;
  }, [room.status]);

  // Outside the player (lobby, preparing) we're still here and watching the screen.
  const playing = room.status === "ready" && !!room.stream;
  useEffect(() => {
    if (playing) return;
    const beat = () => void heartbeat({ token, roomId: room._id, watching: true }).catch(() => {});
    beat();
    const id = setInterval(beat, 5000);
    return () => clearInterval(id);
  }, [playing, heartbeat, token, room._id]);

  // What comes after this: whatever someone lined up, then the next episode, unless someone said stop.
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

  const suggestedIds = useMemo(() => new Set(room.suggestions.map((s) => s.media.videoId)), [room.suggestions]);
  const exit = () => (canGoBack() ? navigate(-1) : navigate("/"));
  const pickedBy =
    room.requestedBy && room.requestedBy !== me._id
      ? profiles?.find((p) => p._id === room.requestedBy)?.name
      : undefined;
  const togglePanel = () => setPartyOpen((o) => !o);

  const partyButton = <PartyButton room={room} online={online} active={partyOpen} onClick={togglePanel} />;

  return (
    <div className="fixed inset-0 overflow-hidden bg-black text-fg">
      {room.status === "idle" || !media ? (
        <Lobby room={room} online={online} onPick={setPick} onBack={exit} />
      ) : playing ? (
        <Player
          key={room.stream!._id}
          room={room}
          online={online}
          panelOpen={partyOpen}
          topBarButtons={partyButton}
          upNext={upNext}
          stoppedNext={stoppedNext}
          onExit={exit}
          onSources={() => setSourcesOpen(true)}
          onOpenParty={() => setPartyOpen(true)}
        />
      ) : (
        <Preparing
          room={room}
          pickedBy={pickedBy}
          onRetry={() => void retry({ token, roomId: room._id })}
          onSources={() => setSourcesOpen(true)}
          topBar={
            <div className="flex items-center gap-3 p-4 md:p-6">
              <IconButton label="Back" tone="glass" onClick={exit}>
                <ArrowLeftIcon />
              </IconButton>
              <div className="ml-auto flex items-center gap-2">{partyButton}</div>
            </div>
          }
        />
      )}

      {media && room.status !== "idle" && (
        <AnimatePresence>
          {partyOpen && (
            <PartyPanel key="party" room={room} online={online} upNext={upNext} onClose={() => setPartyOpen(false)} />
          )}
        </AnimatePresence>
      )}

      {media && room.status !== "idle" && <SwitchPrompt room={room} panelOpen={partyOpen} />}

      <TitleSheet
        pick={pick}
        onClose={() => setPick(null)}
        mode={othersHere.length ? "suggest" : "play"}
        suggestedIds={suggestedIds}
        onSuggest={(picked) => {
          setPick(null);
          playAdd();
          void suggest({ token, roomId: room._id, media: picked }).catch((e) =>
            toast.error(errorMessage(e, "Couldn't suggest that")),
          );
        }}
        onPlay={(picked, startAt) => {
          setPick(null);
          void playNow({ token, roomId: room._id, media: picked, startAt: startAt && startAt > 60 ? startAt : 0 }).catch(
            (e) => toast.error(errorMessage(e, "Couldn't switch to that")),
          );
        }}
      />

      <SourcesSheet
        media={sourcesOpen && media ? (media as Media) : null}
        currentIndex={room.sourceIndex}
        onClose={() => setSourcesOpen(false)}
        onPick={(index) => {
          setSourcesOpen(false);
          void chooseSource({ token, roomId: room._id, index });
        }}
      />

      <AnimatePresence>
        {arrival && (
          <motion.div
            key={arrival}
            initial={{ opacity: 0, y: -8, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1, transition: { duration: 0.3, ease: [0.23, 1, 0.32, 1] } }}
            exit={{ opacity: 0, transition: { duration: 0.15, ease: "easeIn" } }}
            className="pointer-events-none absolute top-4 left-1/2 z-30 -translate-x-1/2 rounded-full bg-overlay/95 px-4 py-2 text-body whitespace-nowrap shadow-overlay backdrop-blur-md"
          >
            <span className="font-medium">{arrival} joined</span>
            <span className="text-fg-muted"> · you’re watching together</span>
          </motion.div>
        )}
      </AnimatePresence>
      <span className="sr-only" aria-live="polite">
        {room.status === "preparing" ? room.step : arrival ? `${arrival} joined` : ""}
      </span>
    </div>
  );
}

/** Someone landing in your party is the rare moment that earns a sound and a little ceremony. */
function useJoinMoments(online: Member[]) {
  const seen = useRef<Set<string> | null>(null);
  const [arrival, setArrival] = useState<string | null>(null);
  useEffect(() => {
    const ids = new Set(online.filter((m) => !m.isMe).map((m) => m._id as string));
    if (seen.current === null) {
      seen.current = ids;
      return;
    }
    for (const m of online) {
      if (!m.isMe && !seen.current.has(m._id)) {
        setArrival(m.name);
        playJoin();
      }
    }
    seen.current = ids;
  }, [online]);
  useEffect(() => {
    if (!arrival) return;
    const t = setTimeout(() => setArrival(null), 4000);
    return () => clearTimeout(t);
  }, [arrival]);
  return arrival;
}

/**
 * Things other people do that you might not be looking at (lining something up, leaving) get a short
 * toast, unless the Party panel is open and already shows them. Switching titles needs none: the
 * whole screen changes.
 */
function useEventToasts(room: RoomData, panelOpen: boolean) {
  const { token, me } = useAuthed();
  const messages = useQuery(api.messages.list, { token, roomId: room._id });
  const profiles = useQuery(api.profiles.list);
  const since = useRef(Date.now());
  const shown = useRef(new Set<string>());
  useEffect(() => {
    for (const m of messages ?? []) {
      if (m.kind !== "event" || m.profileId === me._id || m.createdAt < since.current || shown.current.has(m._id)) continue;
      shown.current.add(m._id);
      if (panelOpen || !/^(lined up|left|went back)/.test(m.body)) continue;
      const name = profiles?.find((p) => p._id === m.profileId)?.name ?? "Someone";
      toast(`${name} ${m.body}`);
    }
  }, [messages, profiles, me._id, panelOpen]);
}
