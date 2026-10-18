// The controls along the bottom: the title, the timeline, and two capsules of glass with their menus.
import type { ReactNode } from "react";
import {
  ClockClockwiseIcon,
  ClockCounterClockwiseIcon,
  ClosedCaptioningIcon,
  CornersInIcon,
  CornersOutIcon,
  DotsThreeIcon,
  FastForwardIcon,
  FilmStripIcon,
  ListNumbersIcon,
  PauseIcon,
  PlayIcon,
  SkipForwardIcon,
  SmileyIcon,
  TranslateIcon,
} from "@phosphor-icons/react";
import { TitleArt } from "../../ui/artwork";
import { episodeLabel, languageName } from "../../ui/format";
import { cx, IconButton, Toggle } from "../../ui/ui";
import { mediaLabel, ReactionPicker, type RoomData, type UpNext } from "../party";
import { AUTO_ROWS, type AutoKey } from "./automatic";
import { CAP, CAPSULE, capOpen, fade, FOLDS } from "./chrome";
import { MenuLabel, MenuRow, Popover, SubtitleMenu, Timeline, Volume } from "./controls";
import type { FramePreview } from "./framePreview";
import type { PlayerMenu } from "./keys";
import type { useSubtitles } from "./useSubtitles";

type Next = Extract<UpNext, { kind: "next" | "episode" }>;

export function PlayerControls(props: {
  room: RoomData;
  /** A phone lays the controls out as YouTube does: see the end, and phone.tsx. */
  phone: boolean;
  video: HTMLVideoElement | null;
  visible: boolean;
  panelOpen: boolean;
  paused: boolean;
  duration: number;
  marks: { start: number; end: number }[];
  preview: FramePreview | null;
  volume: number;
  muted: boolean;
  fullscreen: boolean;
  menu: PlayerMenu;
  setMenu: (menu: PlayerMenu) => void;
  closeMenu: () => void;
  nextUp: Next | undefined;
  episodesOpen: boolean;
  partyButton: ReactNode;
  audio: number;
  setAudio: (track: number) => void;
  subtitles: ReturnType<typeof useSubtitles>;
  automatic: { others: unknown[]; mine: (key: AutoKey) => boolean; setMine: (key: AutoKey, on: boolean) => void; whoHasIt: (key: AutoKey) => string };
  togglePlay: () => void;
  seekTo: (t: number) => void;
  setVolume: (volume: number) => void;
  toggleFullscreen: () => void;
  playNext: () => void;
  onEpisodes: () => void;
  onSources: () => void;
  onReact: (emoji: string) => void;
}) {
  const { room, phone, video, visible, panelOpen, paused, duration, marks, preview, volume, muted, fullscreen, menu, setMenu, closeMenu, nextUp, episodesOpen, partyButton, audio, setAudio, subtitles, automatic, togglePlay, seekTo, setVolume, toggleFullscreen, playNext, onEpisodes, onSources, onReact } = props;
  const m = room.media!;
  const stream = room.stream!;
  const isSeries = m.type === "series";
  const manyAudios = stream.audios.length > 1;
  const fold = FOLDS[Number(manyAudios) + Number(isSeries)];
  const { others, mine, setMine, whoHasIt } = automatic;
  const autoRows = (
    <>
      {AUTO_ROWS.map(({ key, label }) => (
        <label key={key} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-control px-3 py-2 hover:bg-white/8">
          <span className="min-w-0 flex-1">
            <span className="block text-body">{label}</span>
            {others.length > 0 && <span className="block truncate text-caption text-fg-muted">{whoHasIt(key)}</span>}
          </span>
          <Toggle checked={mine(key)} onChange={(on) => setMine(key, on)} />
        </label>
      ))}
      {others.length > 0 && (
        <p className="mt-1 border-t border-line px-3 pt-2 pb-1.5 text-caption text-fg-faint">
          In a party, Krida only skips or moves on when everyone has it on.
        </p>
      )}
    </>
  );
  const audioRows = stream.audios.map((a, i) => (
    <MenuRow
      key={i}
      selected={i === audio}
      onClick={() => {
        setAudio(i);
        setMenu(null);
      }}
      hint={[a.codec?.toUpperCase(), a.channels ? `${a.channels === 6 ? "5.1" : a.channels === 8 ? "7.1" : `${a.channels} ch`}` : undefined]
        .filter(Boolean)
        .join(" · ")}
    >
      {/* Track titles that only restate the format ("AC3 / 5.1 Ch / 640 kbps") add nothing to the hint. */}
      {a.title && !/\b(ac-?3|e-?ac-?3|dts|aac|truehd|atmos|flac|opus|stereo|surround|kbps|\d\.\d|ch)\b/i.test(a.title)
        ? `${languageName(a.language)} · ${a.title}`
        : languageName(a.language)}
    </MenuRow>
  ));

  // Menus open beside the capsule, not inside it: glass inside glass can't see the picture.
  const menus = (
    <div className="relative ml-auto">
      <div className={cx(CAPSULE, "pointer-events-auto", fade(visible))}>
        {room.kind === "party" && (
          // Narrow players react from the Party panel, which has the same board.
          <IconButton
            label="React (R)"
            aria-haspopup="dialog"
            aria-expanded={menu === "react"}
            onClick={() => setMenu(menu === "react" ? null : "react")}
            className={cx(capOpen(menu === "react"), "@max-xl:hidden")}
          >
            <SmileyIcon weight={menu === "react" ? "fill" : "regular"} />
          </IconButton>
        )}
        {nextUp && (
          // Narrower, the up-next card offers it.
          <IconButton label={`Play next: ${mediaLabel(nextUp.media)}`} onClick={playNext} className={cx(CAP, "@max-2xl:hidden")}>
            <SkipForwardIcon />
          </IconButton>
        )}
        {isSeries && (
          <IconButton
            label="Episodes (E)"
            aria-pressed={episodesOpen}
            onClick={() => {
              setMenu(null);
              onEpisodes();
            }}
            className={cx(capOpen(episodesOpen), "@max-2xl:hidden")}
          >
            <ListNumbersIcon weight={episodesOpen ? "fill" : "regular"} />
          </IconButton>
        )}
        <IconButton
          label="Automatic (A)"
          aria-haspopup="dialog"
          aria-expanded={menu === "auto"}
          onClick={() => setMenu(menu === "auto" ? null : "auto")}
          className={cx(capOpen(menu === "auto"), "@max-xl:hidden")}
        >
          <FastForwardIcon />
        </IconButton>
        <IconButton
          label="Subtitles (C)"
          aria-haspopup="dialog"
          aria-expanded={menu === "subs"}
          onClick={() => setMenu(menu === "subs" ? null : "subs")}
          className={capOpen(menu === "subs")}
        >
          <ClosedCaptioningIcon weight={subtitles.subId ? "fill" : "regular"} />
        </IconButton>
        {manyAudios && (
          <IconButton
            label="Audio language"
            aria-haspopup="dialog"
            aria-expanded={menu === "audio"}
            onClick={() => setMenu(menu === "audio" ? null : "audio")}
            className={cx(capOpen(menu === "audio"), fold.folded)}
          >
            <TranslateIcon />
          </IconButton>
        )}
        <IconButton label="Change source" onClick={onSources} className={cx(CAP, fold.folded)}>
          <FilmStripIcon />
        </IconButton>
        <IconButton
          label="More"
          aria-haspopup="dialog"
          aria-expanded={menu === "more"}
          onClick={() => setMenu(menu === "more" ? null : "more")}
          className={cx(capOpen(menu === "more"), fold.more)}
        >
          <DotsThreeIcon weight="bold" />
        </IconButton>
        {partyButton}
        <IconButton label={fullscreen ? "Exit full screen (F)" : "Full screen (F)"} onClick={toggleFullscreen} className={CAP}>
          {fullscreen ? <CornersInIcon /> : <CornersOutIcon />}
        </IconButton>
      </div>
      {menu === "react" && (
        <Popover below={phone} title="React" onClose={closeMenu}>
          <ReactionPicker onReact={onReact} />
        </Popover>
      )}
      {menu === "auto" && (
        <Popover below={phone} title="Automatic" onClose={closeMenu}>
          {autoRows}
        </Popover>
      )}
      {menu === "subs" && (
        <Popover below={phone} title="Subtitles" onClose={closeMenu}>
          <SubtitleMenu
            options={subtitles.subs}
            current={subtitles.subId ?? null}
            error={subtitles.subError}
            offset={subtitles.subOffset}
            onOffset={subtitles.setSubOffset}
            onPick={(id) => subtitles.setSubPick(id)}
          />
        </Popover>
      )}
      {menu === "audio" && (
        <Popover below={phone} title="Audio language" onClose={closeMenu}>
          {audioRows}
        </Popover>
      )}
      {menu === "more" && (
        // What the capsule had no room for: its settings, then its actions.
        <Popover below={phone} title="More" showTitle={false} onClose={closeMenu}>
          <div className="@xl:hidden">
            <MenuLabel>Automatic</MenuLabel>
            {autoRows}
          </div>
          {manyAudios && (
            <>
              <MenuLabel>Audio language</MenuLabel>
              {audioRows}
            </>
          )}
          <div className="mt-1 border-t border-line pt-1">
            {isSeries && (
              <button
                onClick={() => {
                  setMenu(null);
                  onEpisodes();
                }}
                className="flex min-h-10 w-full items-center gap-3 rounded-control px-3 py-2 text-left text-body text-fg-muted hover:bg-white/8 hover:text-fg pointer-coarse:min-h-11 @2xl:hidden"
              >
                <ListNumbersIcon className="size-4 shrink-0" />
                Episodes
              </button>
            )}
            <button
              onClick={() => {
                setMenu(null);
                onSources();
              }}
              className="flex min-h-10 w-full items-center gap-3 rounded-control px-3 py-2 text-left text-body text-fg-muted hover:bg-white/8 hover:text-fg pointer-coarse:min-h-11"
            >
              <FilmStripIcon className="size-4 shrink-0" />
              Change source
            </button>
          </div>
        </Popover>
      )}
    </div>
  );

  const timeline = (
    <Timeline
      video={video}
      duration={duration}
      marks={marks}
      preview={preview}
      onSeek={seekTo}
      className={cx("pointer-events-auto [text-shadow:0_1px_2px_oklch(0_0_0/0.6)]", fade(visible))}
    />
  );

  // A phone, as YouTube and Nuvio lay it out: the title and the buttons across the top (Back is the player's, at
  // the left of the same row), play and ±10 over the picture (phone.tsx), and only the timeline along the bottom.
  if (phone)
    return (
      <>
        <div
          className={cx(
            "pointer-events-none absolute top-(--safe-top) right-(--safe-right) left-(--safe-left) flex items-center gap-3 p-4 pl-[72px] @container",
            panelOpen && "wide:pr-[408px]",
          )}
        >
          <div className={cx("min-w-0 flex-1 [text-shadow:0_1px_2px_oklch(0_0_0/0.6)]", fade(visible))}>
            <p className="truncate text-body font-medium">{m.name}</p>
            {m.season !== undefined && (
              <p className="truncate text-caption text-fg-muted">
                {[episodeLabel(m.season, m.episode), m.episodeTitle].filter(Boolean).join(" · ")}
              </p>
            )}
          </div>
          {menus}
        </div>
        <div
          className={cx(
            "pointer-events-none absolute right-(--safe-right) bottom-(--safe-bottom) left-(--safe-left) px-4 pb-2",
            panelOpen && "wide:pr-[408px]",
          )}
        >
          {timeline}
        </div>
      </>
    );

  return (
    // Each piece fades itself (see `fade`); this wrapper only lets taps through to the video.
    <div
      className={cx(
        "pointer-events-none absolute right-(--safe-right) bottom-(--safe-bottom) left-(--safe-left) flex flex-col gap-2 px-3 pb-4 transition-[padding] duration-200 @container sm:px-4 wide:px-6 wide:pb-6",
        panelOpen && "wide:pr-[408px]",
      )}
    >
      {/* Like a cinema: the title's logo and the episode, a thin timeline with the time at each end, then two small
          capsules of glass. The file's details are in Change source, beside "Playing". */}
      <div className={cx("flex min-w-0 flex-col items-start gap-1.5 px-1", fade(visible))}>
        <TitleArt imdbId={m.imdbId} name={m.name} logo={m.logo} size="player" />
        {m.season !== undefined && (
          <p className="max-w-full truncate text-subhead [text-shadow:0_1px_2px_oklch(0_0_0/0.6)]">
            <span className="font-medium">{episodeLabel(m.season, m.episode)}</span>
            {m.episodeTitle && <span className="text-fg-muted"> · {m.episodeTitle}</span>}
          </p>
        )}
      </div>
      {timeline}
      {/*
        What shows depends on the room the controls get (a container query), so they fit beside the Party panel
        too. Every button is 44px and both capsules are 52px tall:
        - under 576px (phones from 360px): Play, ±10 | Subtitles, More, Party, Full screen: 140 + 8 + 184
        - 576 to 672px: adds Volume (+88 while its slider shows), React and Automatic; More keeps Episodes,
          Audio and Source
        - from 672px: Next and Episodes too, at most 272 + 8 + 360. A show with several audio tracks keeps
          Audio and Source in More up to 768px, then shows everything: 272 + 8 + 404
        A phone lays them out on its own, above.
      */}
      <div className="flex items-center gap-2">
        <div className={cx(CAPSULE, "pointer-events-auto", fade(visible))}>
          <IconButton label={paused ? "Play (Space)" : "Pause (Space)"} onClick={togglePlay} className={cx(CAP, "text-[24px]")}>
            {/* Phosphor's triangle sits right of its box's centre already; a pixel back balances it. */}
            {paused ? <PlayIcon weight="fill" className="-translate-x-px" /> : <PauseIcon weight="fill" />}
          </IconButton>
          <IconButton label="Back 10 seconds" onClick={() => seekTo((video?.currentTime ?? 0) - 10)} className={CAP}>
            <ClockCounterClockwiseIcon />
          </IconButton>
          <IconButton label="Forward 10 seconds" onClick={() => seekTo((video?.currentTime ?? 0) + 10)} className={CAP}>
            <ClockClockwiseIcon />
          </IconButton>
          <Volume
            volume={volume}
            muted={muted}
            onVolume={setVolume}
            onMute={() => video && (video.muted = !video.muted)}
            className="hidden @xl:flex"
            buttonClassName={CAP}
          />
        </div>
        {menus}
      </div>
    </div>
  );
}
