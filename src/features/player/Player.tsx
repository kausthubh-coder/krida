import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation } from "convex/react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowClockwiseIcon, ArrowLeftIcon, FilmStripIcon, PlayIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { api } from "../../../convex/_generated/api";
import { useAuthed } from "../../data/session";
import { canFullscreen, isPhone, toggleFullscreen as toggleAppFullscreen, useFullscreen } from "../../ui/fullscreen";
import { Button, cx, IconButton, Spinner } from "../../ui/ui";
import type { Media } from "../play";
import { ReactionLayer, SITE, type Member, type RoomData, type UpNext } from "../party";
import { AUTO_SKIPS, joinNames, MIN_AUTO_SKIP, useAutomatic, type SkipPart } from "./automatic";
import { fade } from "./chrome";
import { useFramePreview } from "./framePreview";
import { FilmEnded, NextCards, StillWatching } from "./endCards";
import { useAutoHide, usePlayerKeys, type PlayerMenu } from "./keys";
import { useFloatingChat, useRoomNotes } from "./notes";
import { CenterControls, LevelSlider } from "./phone";
import { ChatOverlay, LevelMeter, SeekRipple, SkipStack, StatusPills } from "./overlays";
import { useRoomSync, type Playback } from "./playbackSync";
import { PlayerControls } from "./PlayerControls";
import { landing, type Part } from "./skips";
import { useAutoSkip, useBufferingHold } from "./together";
import { useUpNextFlow } from "./upNext";
import { usePresence, useSaveProgress } from "./useProgress";
import { useSubtitles } from "./useSubtitles";
import { brightnessFilter, canSetVolume, useMediaSession, useTouchGestures } from "./touch";
import { useAutoRotate } from "./turn";
import { useAutoStart, useHlsStream, useVideoState } from "./useVideo";

/**
 * The player. Each part of what it does is a hook in this folder (the stream and the element, presence and
 * progress, subtitles, automatic playback, Up next, notes and chat, the keyboard, holding for buffering, auto-skip),
 * called in this order; what it shows is the components in overlays.tsx, endCards.tsx and PlayerControls.tsx.
 */
export function Player({
  room,
  online,
  panelOpen,
  partyButton,
  episodesOpen,
  onEpisodes,
  upNext,
  stoppedNext,
  onExit,
  onSources,
  onOpenParty,
}: {
  room: RoomData;
  online: Member[];
  panelOpen: boolean;
  /** The Party button, drawn for the controls' capsule. */
  partyButton: ReactNode;
  /** The show's episodes are open beside the picture. */
  episodesOpen: boolean;
  onEpisodes: () => void;
  upNext: UpNext;
  /** What would have played if nobody had stopped autoplay, for "Play it anyway". */
  stoppedNext?: Media;
  onExit: () => void;
  onSources: () => void;
  onOpenParty: () => void;
}) {
  const { token, me } = useAuthed();
  const stream = room.stream!;
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const heartbeat = useMutation(api.rooms.heartbeat);
  const saveProgress = useMutation(api.progress.save);
  const advance = useMutation(api.rooms.advance);
  const requestSwitch = useMutation(api.rooms.requestSwitch);
  const setStopAfter = useMutation(api.rooms.setStopAfter);
  const watchCreditsFor = useMutation(api.rooms.watchCredits);
  const stopParty = useMutation(api.rooms.stop);
  const leave = useMutation(api.rooms.leave);
  const sendMessage = useMutation(api.messages.send);
  const warmNext = useMutation(api.rooms.warm);
  const m = room.media!;
  const isSeries = m.type === "series";
  const nextUp = upNext.kind === "next" || upNext.kind === "episode" ? upNext : undefined;

  // ----- audio track: the profile's language when the file has it
  const preferredAudio = useMemo(() => {
    const i = stream.audios.findIndex((a) => a.language === me.prefs.audioLang);
    return i === -1 ? 0 : i;
  }, [stream.audios, me.prefs.audioLang]);
  const [audio, setAudio] = useState(preferredAudio);
  const src = `${SITE}/hls/playlist.m3u8?s=${stream._id}&a=${audio}&t=${token}`;
  // The timeline's preview has no sound, so it keeps the first track and its frames through an audio switch.
  const preview = useFramePreview(`${SITE}/hls/playlist.m3u8?s=${stream._id}&a=0&t=${token}`, stream.size, video);

  const fullscreen = useFullscreen();
  // A phone gets the controls over the picture, as YouTube and Nuvio do (phone.tsx).
  const [phone] = useState(isPhone);
  const [blocked, setBlocked] = useState(false);
  const [fatal, setFatal] = useState<string | null>(null);
  const [menu, setMenu] = useState<PlayerMenu>(null);

  const sync = useRoomSync({
    video,
    playback: room.playback as Playback,
    roomId: room._id,
    token,
    enabled: !!video && !fatal,
    onAutoplayBlocked: useCallback(() => setBlocked(true), []),
  });

  // ----- the stream, the element's state, and starting once ready
  useHlsStream(video, src, sync, setFatal);
  const { paused, time, setTime, duration, waiting, canPlay, volume, setVolume, muted, ended } = useVideoState(video, stream.duration ?? 0, setBlocked);
  useAutoStart(video, room, online, me, sync, setBlocked);

  // ----- presence and progress
  // Buffering means "can't play here yet", whether or not we're paused, so a party that paused to
  // wait for us can tell when we've caught up.
  const roomRunning = room.playback.playing || room.playback.action === "wait";
  const buffering = waiting && (roomRunning || !paused);
  usePresence(heartbeat, video, buffering, token, room._id);
  const save = useSaveProgress(saveProgress, video, m, stream.duration, paused, token);

  // ----- controls
  const togglePlay = useCallback(() => {
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => setBlocked(true));
      sync.send("play", true, video.currentTime);
    } else {
      video.pause();
      sync.send("pause", false, video.currentTime);
    }
  }, [video, sync]);

  const seekTo = useCallback(
    (t: number, action: "seek" | "skip" = "seek") => {
      if (!video) return;
      const target = Math.max(0, Math.min(t, (duration || Infinity) - 1));
      video.currentTime = target;
      setTime(target);
      sync.send(action, !video.paused, target);
    },
    [video, duration, sync, setTime],
  );

  // ----- skippable parts (IntroDB, or the file's own chapters): intro, recap, credits.
  // A skip is a seek, so in a party it moves everyone.
  const within = (seg?: { start: number; end: number }) => !!seg && time >= seg.start && time < seg.end - 1;
  const inIntro = within(stream.intro);
  const inRecap = within(stream.recap);
  const inOutro = within(stream.outro);
  const skip: { label: string; to: number; part: SkipPart | "outro" } | null = inIntro
    ? { label: "Skip intro", to: stream.intro!.end, part: "intro" }
    : inRecap
      ? { label: "Skip recap", to: stream.recap!.end, part: "recap" }
      : // With something up next or a stop, the credits get their own card.
        inOutro && !nextUp && upNext.kind !== "stopped"
        ? { label: "Skip credits", to: stream.outro!.end, part: "outro" }
        : null;

  // The whole app goes full screen, so the Party panel and toasts stay on screen and it lasts after you leave.
  // A phone turns sideways with it. iPhones only let the video itself go full screen, and turn it themselves.
  const toggleFullscreen = useCallback(() => {
    if (canFullscreen()) toggleAppFullscreen({ landscape: true });
    else (video as HTMLVideoElement & { webkitEnterFullscreen?: () => void })?.webkitEnterFullscreen?.();
  }, [video]);

  const subtitles = useSubtitles(video, room, me);

  // ----- automatic playback: your own switches, or in a party everyone's
  const automatic = useAutomatic(online, me, token);
  const { others, mine, allOn, autoNextOn } = automatic;
  // The parts that would skip themselves right now. "Watch it" keeps one playing for the rest of the title.
  const declined = useRef(new Set<SkipPart>());
  const autoParts: Part<SkipPart>[] = AUTO_SKIPS.flatMap(({ part, setting }) => {
    const seg = stream[part];
    return seg && seg.end - seg.start >= MIN_AUTO_SKIP && !declined.current.has(part) && allOn(setting)
      ? [{ part, start: seg.start, end: seg.end }]
      : [];
  });
  // Pressing Skip recap also passes an intro it lands in, when intros skip themselves.
  const skipIntro = useCallback(() => {
    if (skip) seekTo(landing(autoParts, skip.to));
  }, [skip, seekTo, autoParts]);

  const next = useUpNextFlow({
    room, upNext, time, duration, ended, autoNextOn, save, token,
    mutations: { requestSwitch, advance, warmNext, watchCreditsFor },
  });

  const note = useRoomNotes(room, me);
  const { overlayOn, floating } = useFloatingChat(room, me, token);

  const loading = (waiting && !paused) || (!video?.readyState && !fatal);
  const { active, wake, rest } = useAutoHide();
  const visible = active || paused || menu !== null || blocked || !!fatal;
  const touch = useTouchGestures({
    video, visible, seekTo, volume, setVolume, fullscreen, toggleFullscreen,
    onTap: (wasVisible) => {
      if (menu) setMenu(null);
      else if (wasVisible) rest();
      else wake();
    },
  });
  useAutoRotate(!paused);
  // A finger on the picture leaves the controls to its tap: a double tap or a drag adjusts without bringing them up.
  const wakeFor = (e: React.PointerEvent) => {
    if (e.pointerType === "mouse" || e.target !== video) wake();
  };

  usePlayerKeys({
    video, menu, setMenu, wake, togglePlay, seekTo, setVolume, toggleFullscreen,
    toggleSubtitles: () =>
      subtitles.setSubPick(subtitles.subId ? null : (subtitles.subs?.find((s) => s.lang === (me.prefs.subLang ?? "eng"))?.id ?? null)),
    skip: skip ? skipIntro : null,
    playNext: nextUp ? next.playNext : null,
    episodes: isSeries ? onEpisodes : null,
    reactions: room.kind === "party",
  });

  useMediaSession({ media: m, video, togglePlay, seekTo, playNext: nextUp ? next.playNext : null });

  const othersBuffering = online.filter((x) => !x.isMe && x.buffering);
  const { holdFor, iLead, waitingForOthers } = useBufferingHold({ video, room, online, me, buffering, sync, setBlocked });
  const skipped = useAutoSkip({ video, room, time, iLead, waitingForOthers, autoParts, declined, seekTo });

  // In a party, say why a skip didn't happen on its own: you'd have skipped, someone else keeps it.
  const skipSetting = skip && skip.part !== "outro" ? AUTO_SKIPS.find((x) => x.part === skip.part)!.setting : null;
  const keepers = skipSetting && mine(skipSetting) ? others.filter((x) => !x.auto[skipSetting]) : [];
  const keepersNote =
    keepers.length > 0 && skip
      ? `${joinNames(keepers.map((x) => x.name))} ${keepers.length === 1 ? "keeps" : "keep"} ${skip.part}s on`
      : null;

  const reduceMotion = useReducedMotion();
  const marks = useMemo(
    () => [stream.recap, stream.intro, stream.outro].filter((x): x is NonNullable<typeof x> => !!x),
    [stream.recap, stream.intro, stream.outro],
  );
  const nextIsEpisode = !!nextUp && nextUp.media.type === "series" && nextUp.media.imdbId === m.imdbId;
  const closeMenu = useCallback(() => setMenu(null), []);
  const doneForTonight = () => {
    if (video && !video.paused) {
      video.pause();
      sync.send("pause", false, video.currentTime);
    }
    onExit();
  };

  return (
    <div
      // Over the picture the glass is clearer than elsewhere, but still dims what's behind it by about a third
      // (Apple's figure for clear glass over bright media), so it reads over the brightest frame.
      className={cx("relative h-full w-full select-none [--glass-tint:oklch(0.18_0.006_60/0.36)]", !visible && "cursor-none")}
      onPointerMove={wakeFor}
      onPointerDown={wakeFor}
    >
      <video
        ref={setVideo}
        playsInline
        preload="auto"
        // The picture takes every touch itself: a swipe on it is full screen, never a scroll or a zoom.
        className="absolute inset-0 h-full w-full touch-none bg-black object-contain"
        style={{ filter: brightnessFilter(touch.brightness) }}
        {...touch.handlers}
        // Touch has its own taps (useTouchGestures); these are the mouse's.
        onClick={() => {
          if (touch.touching()) return;
          if (menu) setMenu(null);
          else if (!visible) wake();
          else togglePlay();
        }}
        onDoubleClick={() => !touch.touching() && toggleFullscreen()}
      />
      <SeekRipple seek={touch.seek} />
      {!phone && <LevelMeter level={touch.level} />}

      {/* Subtitles ride above the controls when they're showing. */}
      {subtitles.cueHtml && (
        <div
          className={cx(
            "pointer-events-none absolute inset-x-0 bottom-12 flex justify-center px-6 text-center transition-transform duration-200 ease-snappy",
            visible && (phone ? "-translate-y-10" : "-translate-y-36"),
          )}
        >
          <p className="subtitle-cue max-w-[42ch] text-white" dangerouslySetInnerHTML={{ __html: subtitles.cueHtml }} />
        </div>
      )}

      {loading && !phone ? (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <Spinner className="size-10 border-[3px] text-white/80" />
        </div>
      ) : null}

      {/* Scrims keep controls readable on bright frames: the bottom one reaches up behind the title. */}
      <div
        aria-hidden
        className={cx(
          "pointer-events-none absolute inset-0 bg-[linear-gradient(to_bottom,oklch(0_0_0/0.45),transparent_20%,transparent_55%,oklch(0_0_0/0.75))] transition-opacity duration-200",
          visible ? "opacity-100" : "opacity-0",
        )}
      />

      {/* Top bar: above the "Start watching" and error screens, so Back still answers there. Party is in the controls. */}
      <div
        className={cx(
          // Clear of a notch and the status bar; the picture itself runs under them.
          "pointer-events-none absolute top-(--safe-top) right-(--safe-right) left-(--safe-left) z-10 flex items-center gap-3 p-4 transition-[padding] duration-200 wide:p-6",
          panelOpen && "wide:pr-[408px]",
        )}
      >
        <IconButton label="Back" tone="glass" onClick={onExit} className={cx("pointer-events-auto", fade(visible))}>
          <ArrowLeftIcon />
        </IconButton>
        <span className="flex-1" />
        {/* A phone's title and buttons fill the rest of this row (PlayerControls). */}
        {!phone && othersBuffering.length > 0 && (
          <span
            className={cx("hidden items-center gap-2 rounded-full glass px-3 py-1.5 text-caption text-fg-muted sm:flex", fade(visible))}
          >
            <Spinner className="size-3" /> {othersBuffering.map((o) => o.name).join(", ")} is buffering
          </span>
        )}
      </div>

      {/* Paused: one glass play button in the middle of the picture. Not while there's nothing to play yet, at the
          end (its cards decide what's next), or while the party waits for someone: pressing it there would start
          everyone. Pausing is frequent, so it's quick and doesn't bounce. */}
      <AnimatePresence>
        {!phone && paused && canPlay && !ended && !waitingForOthers && !blocked && !fatal && (
          <motion.button
            key="paused"
            // A big target for a pointer; keyboards and screen readers have Play in the controls.
            aria-hidden
            tabIndex={-1}
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1, transition: { type: "spring", duration: 0.15, bounce: 0 } }}
            exit={{ opacity: 0, scale: 0.95, transition: { duration: 0.1, ease: "easeIn" } }}
            onClick={togglePlay}
            className={cx(
              "glass absolute top-1/2 left-1/2 grid size-24 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full text-[40px] text-fg",
              panelOpen && "wide:left-[calc((100%-384px)/2)]",
            )}
          >
            {/* Phosphor's triangle sits right of its box's centre already; this brings its weight to the middle. */}
            <PlayIcon weight="fill" className="-translate-x-0.5" />
          </motion.button>
        )}
      </AnimatePresence>

      {phone && (
        <>
          <CenterControls
            visible={visible}
            panelOpen={panelOpen}
            shown={!blocked && !fatal && !ended}
            loading={loading}
            paused={paused}
            onPlay={togglePlay}
            onSeek={(by) => seekTo((video?.currentTime ?? 0) + by)}
          />
          {!panelOpen && (
            <>
              <LevelSlider
                kind="brightness"
                value={touch.brightness}
                shown={visible || touch.level?.kind === "brightness"}
                onChange={(v) => touch.slide("brightness", v)}
                onRelease={touch.letGo}
              />
              {canSetVolume() && (
                <LevelSlider
                  kind="volume"
                  value={muted ? 0 : volume}
                  shown={visible || touch.level?.kind === "volume"}
                  onChange={(v) => touch.slide("volume", v)}
                  onRelease={touch.letGo}
                />
              )}
            </>
          )}
        </>
      )}

      {/* Center: autoplay needs a tap, or the stream failed */}
      {blocked && !fatal && (
        <div className="absolute inset-0 grid place-items-center bg-black/40">
          <Button
            variant="primary"
            size="lg"
            icon={<PlayIcon weight="fill" />}
            onClick={() => {
              setBlocked(false);
              sync.apply(room.playback as Playback);
              if (video?.paused) togglePlay();
            }}
          >
            {room.playback.playing ? "Join playback" : "Start watching"}
          </Button>
        </div>
      )}
      {fatal && (
        <div className="absolute inset-0 grid place-items-center bg-black/70 px-6">
          <div className="flex max-w-md flex-col items-center gap-4 text-center">
            <p className="flex items-center gap-2 text-subhead font-medium">
              <WarningCircleIcon className="text-danger" size={20} /> {fatal}
            </p>
            <div className="flex flex-wrap justify-center gap-3">
              <Button variant="primary" icon={<ArrowClockwiseIcon weight="bold" />} onClick={() => location.reload()}>
                Reload
              </Button>
              <Button icon={<FilmStripIcon />} onClick={onSources}>
                Choose another source
              </Button>
            </div>
          </div>
        </div>
      )}

      <StatusPills panelOpen={panelOpen} waitingForOthers={waitingForOthers} holdFor={holdFor} note={note} />

      <SkipStack
        visible={visible}
        phone={phone}
        panelOpen={panelOpen}
        menuOpen={!!menu}
        receipt={skipped.receipt}
        held={skipped.held}
        onHold={skipped.setHeldSeq}
        onFocusHold={skipped.setFocusedSeq}
        onReceiptDone={skipped.dismissReceipt}
        watchSkipped={skipped.watchSkipped}
        skip={skip}
        keepersNote={keepersNote}
        onSkip={skipIntro}
        reduceMotion={reduceMotion}
      />

      <StillWatching
        show={next.stillWatching}
        room={room}
        nextUp={nextUp}
        nextIsEpisode={nextIsEpisode}
        onPlay={(media) => next.moveOn(media)}
        onDone={doneForTonight}
      />

      <NextCards
        room={room}
        upNext={upNext}
        nextUp={nextUp}
        panelOpen={panelOpen}
        showUpNext={next.showUpNext}
        hidden={!!skip}
        atCredits={next.atCredits}
        ended={ended}
        countdown={next.countdown}
        counting={next.counting}
        autoNextOn={autoNextOn}
        reduceMotion={reduceMotion}
        stoppedNext={stoppedNext}
        onPlayNow={() => (next.atCredits && nextUp ? next.moveOn(nextUp.media) : next.playNext())}
        onWatchCredits={next.watchCredits}
        onStopHere={() => void setStopAfter({ token, roomId: room._id, on: true, videoId: m.videoId })}
        onPlayAnyway={(media) => void requestSwitch({ token, roomId: room._id, media })}
        onBackToPicking={() => void stopParty({ token, roomId: room._id })}
      />

      <FilmEnded
        show={ended && upNext.kind === "none" && room.kind === "party"}
        room={room}
        panelOpen={panelOpen}
        onBackToPicking={() => void stopParty({ token, roomId: room._id })}
        onLeave={async () => {
          await leave({ token, roomId: room._id, announce: true });
          onExit();
        }}
      />

      {overlayOn && !panelOpen && floating.length > 0 && (
        <ChatOverlay room={room} floating={floating} visible={visible} onOpenParty={onOpenParty} />
      )}

      <PlayerControls
        room={room}
        phone={phone}
        video={video}
        visible={visible}
        panelOpen={panelOpen}
        paused={paused}
        duration={duration}
        marks={marks}
        preview={preview}
        volume={volume}
        muted={muted}
        fullscreen={fullscreen}
        menu={menu}
        setMenu={setMenu}
        closeMenu={closeMenu}
        nextUp={nextUp}
        episodesOpen={episodesOpen}
        partyButton={partyButton}
        audio={audio}
        setAudio={setAudio}
        subtitles={subtitles}
        automatic={automatic}
        togglePlay={togglePlay}
        seekTo={seekTo}
        setVolume={setVolume}
        toggleFullscreen={toggleFullscreen}
        playNext={next.playNext}
        onEpisodes={onEpisodes}
        onSources={onSources}
        onReact={(emoji) => void sendMessage({ token, roomId: room._id, kind: "reaction", body: emoji })}
      />
      <ReactionLayer room={room} className={cx("right-8 bottom-40 h-64 w-24", panelOpen && "wide:right-[408px]")} />
    </div>
  );
}
