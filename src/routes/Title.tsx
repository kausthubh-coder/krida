import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { useAction, useMutation } from "convex/react";
import { toast } from "sonner";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import {
  CheckCircleIcon,
  CheckIcon,
  FilmStripIcon,
  MonitorPlayIcon,
  PlayIcon,
  StarIcon,
  UsersThreeIcon,
} from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import { useAuthed } from "../lib/session";
import { art, episodeTitle, getMeta, useAsync, type Meta, type Video } from "../lib/cinemeta";
import { useAnimeFill } from "../lib/animeFill";
import { episodeLabel, timeLeft } from "../lib/format";
import { errorMessage, mediaFor, playTarget, usePlay, useSuggest, useWarmOnHover, useWarmSources, useWatchAfter, type Media, type ProgressItem } from "../lib/play";
import { useParty } from "../lib/party";
import { parseRating, publicScores } from "../lib/scores";
import { useOpenStartParty } from "../components/partyEntry";
import { AfterThisButton, SuggestIcon, usePartyRoom } from "../components/partyActions";
import { ONLINE_MS, useNow } from "../party/shared";
import { playAdd } from "../lib/sound";
import { Art, PosterCard, TitleArt } from "../components/artwork";
import { itemMeta, scoreSource } from "../components/scores";
import type { ArtLookup } from "../lib/artFallback";
import { Rail } from "../components/rail";
import { Avatar, Button, buttonClass, cx, EmptyState, IconButton, Segmented } from "../components/ui";
import { SourcesSheet } from "../components/sources";
import { RateButton } from "../components/taste";
import { RefractCopy } from "../components/refractCopy";
import { CardActions } from "../components/actions";
import { ListButton, toolbarItem } from "../components/watchStatus";
import { RatingsStrip } from "../components/ratings";
import { TrailerDialog } from "../components/trailer";
import { trailerIds } from "../lib/trailers";

export function Title() {
  const { type, id } = useParams<{ type: "movie" | "series"; id: string }>();
  const valid = (type === "movie" || type === "series") && !!id;
  const meta = useAsync(valid ? `meta:${type}:${id}` : null, () => getMeta(type!, id!));
  const filled = useAnimeFill(meta.data);

  if (!valid) return <EmptyState className="pt-32" title="That link doesn’t point to a title" />;
  if (meta.error)
    return meta.error.message === "Not found" ? (
      <EmptyState
        className="min-h-[70dvh] pt-24"
        title="We couldn’t find this title"
        description="The catalog has nothing at this link. Search for it by name instead."
        action={<Link to="/search" className={buttonClass()}>Search</Link>}
      />
    ) : (
      <EmptyState
        className="min-h-[70dvh] pt-24"
        title="Couldn’t load this title"
        description="The catalog didn’t answer. Check your connection and try again."
        action={<Button onClick={() => location.reload()}>Try again</Button>}
      />
    );
  if (!meta.data || !filled.meta) return <TitleSkeleton />;
  return <TitleView key={meta.data.id} meta={filled.meta} filling={filled.pending} />;
}

/** The hero's shape while Cinemeta answers, so the page doesn't jump when it does. */
function TitleSkeleton() {
  return (
    <main className="pb-16" aria-busy>
      <section className="flex min-h-[78dvh] items-end">
        <div className="flex w-full max-w-3xl flex-col gap-4 px-4 pt-32 pb-8 md:px-12">
          <div className="skeleton h-24 w-80 max-w-[80%] rounded-card md:h-32" />
          <div className="flex flex-col gap-3">
            <div className="skeleton h-5 w-72 max-w-full rounded-full" />
            <div className="skeleton h-5 w-56 max-w-full rounded-full" />
          </div>
          <div className="flex max-w-[55ch] flex-col gap-2">
            <div className="skeleton h-4 rounded-full" />
            <div className="skeleton h-4 rounded-full" />
            <div className="skeleton h-4 w-2/3 rounded-full" />
          </div>
          <div className="mt-2 flex flex-col gap-3 md:flex-row">
            <div className="skeleton h-12 rounded-full md:w-32" />
            <div className="skeleton h-12 rounded-full md:w-[440px]" />
          </div>
          <span role="status" className="sr-only">Loading title…</span>
        </div>
      </section>
    </main>
  );
}

/**
 * The page's backdrop. New anime that only Kitsu knows gets TMDB's (`useAnimeFill`); when TMDB has none either,
 * the poster fills in, blurred, rather than leaving the page dark.
 */
/** What TMDB is searched for when its artwork isn't linked to the IMDb id. */
const lookupOf = (meta: Meta) => ({ name: meta.name, year: meta.year ?? meta.releaseInfo, type: meta.type });

function Backdrop({ meta, filling }: { meta: Meta; filling: boolean }) {
  const src = meta.background ?? art.backgroundLarge(meta.id);
  if (!src && !filling && meta.id.startsWith("kitsu:") && meta.poster)
    return (
      <Art
        src={meta.poster}
        alt=""
        eager
        className="absolute inset-0 -z-10 bg-page"
        imgClassName="scale-125 blur-3xl brightness-75 saturate-150"
      />
    );
  return (
    <Art
      src={src}
      alt=""
      eager
      lookup={lookupOf(meta)}
      className="absolute inset-0 -z-10 bg-page"
      imgClassName="object-[center_20%]"
    />
  );
}

/** The backdrop with the shade that keeps the hero's words readable. Drawn twice: behind the page and in its glass. */
function Hero({ meta, filling }: { meta: Meta; filling: boolean }) {
  return (
    <>
      <Backdrop meta={meta} filling={filling} />
      <div aria-hidden className="absolute inset-0 -z-10 bg-linear-to-t from-page via-page/60 to-page/10" />
      <div aria-hidden className="absolute inset-0 -z-10 bg-linear-to-r from-page/90 via-page/30 to-transparent" />
    </>
  );
}

function TitleView({ meta, filling }: { meta: Meta; filling: boolean }) {
  const { token } = useAuthed();
  const play = usePlay();
  const progress = useQuery(api.progress.forTitle, { token, imdbId: meta.id });
  const [sourcesFor, setSourcesFor] = useState<Media | null>(null);
  const [starting, setStarting] = useState(false);
  const party = useParty();
  const openStartParty = useOpenStartParty();
  const watchAfter = useWatchAfter();
  // What the party has lined up after the current title (shown right away, before the server echoes it).
  const [optimisticNext, setOptimisticNext] = useState<string | null>(null);
  const nextId = optimisticNext ?? party?.next?.media.videoId;
  const lineUp = async (media: Media) => {
    setOptimisticNext(media.videoId);
    playAdd();
    await watchAfter(media);
    setOptimisticNext(null);
  };
  // While the party is picking, this page puts things on its table.
  const room = usePartyRoom();
  const suggest = useSuggest();
  const now = useNow();
  const picking = party?.status === "idle";
  const suggestedIds = new Set(room?.suggestions.map((s) => s.media.videoId));

  const simkl = useQuery(api.simkl.forTitle, { token, id: meta.id });
  const infoId = meta.id.startsWith("tt") ? meta.id : meta.imdb_id?.startsWith("tt") ? meta.imdb_id : undefined;
  const info = useTitleInfo(meta.type, infoId);
  const trailers = useMemo(() => trailerIds(meta, info?.trailer), [meta, info?.trailer]);
  const [trailerOpen, setTrailerOpen] = useState(false);
  const hero = useRef<HTMLElement>(null);
  const target = useMemo(() => playTarget(meta, progress, simkl?.next), [meta, progress, simkl?.next]);
  const watchedElsewhere = useMemo(() => new Set(simkl?.watched ?? []), [simkl?.watched]);
  const targetMedia = mediaFor(meta, target.video);
  const startAt = target.row && !target.row.finished ? target.row.position : 0;
  // Once Play knows which episode it means.
  useWarmSources(progress !== undefined && simkl !== undefined ? targetMedia : undefined);
  const warmPlay = useWarmOnHover(targetMedia);

  const year = meta.releaseInfo ?? meta.year;
  const item = { id: meta.id, type: meta.type, name: meta.name, poster: meta.poster, year };
  // Kitsu's addon fills imdbRating with Kitsu's own score; only Cinemeta's is IMDb's.
  const kitsu = meta.id.startsWith("kitsu:");
  const scores = publicScores(info?.ratings, {
    imdb: kitsu ? undefined : parseRating(meta.imdbRating),
    kitsu: kitsu ? parseRating(meta.imdbRating) : undefined,
    anime: kitsu || !!info?.ratings.mal,
  });

  const baseLabel =
    meta.type === "movie"
      ? target.row
        ? "Resume"
        : "Play"
      : target.row
        ? `Resume ${episodeLabel(target.video?.season, target.video?.episode)}`
        : target.video
          ? `Play ${episodeLabel(target.video.season, target.video.episode)}`
          : "Play S1 E1";
  const playLabel = party ? `${baseLabel} in party` : baseLabel;
  const partyNames = party?.members.filter((m) => !m.isMe).map((m) => m.name) ?? [];
  // With someone here to agree with, suggesting is the main thing; alone, playing is.
  const pickingWith = picking
    ? (room?.members ?? party.members).filter((m) => !m.isMe && now - m.lastSeenAt < ONLINE_MS).map((m) => m.name)
    : [];
  const which = meta.type === "series" && target.video ? ` ${episodeLabel(target.video.season, target.video.episode)}` : "";
  const suggested = suggestedIds.has(targetMedia.videoId);
  const partyLine = !party
    ? null
    : !picking
      ? partyNames.length
        ? `You’re in a party with ${partyNames.join(" and ")}. Play puts this on for everyone.`
        : "You’re in a party. Play puts this on there."
      : pickingWith.length
        ? `Picking with ${pickingWith.join(" and ")}. Suggest puts it on the table, and it starts when you’re ${pickingWith.length > 1 ? "all" : "both"} in.`
        : "You’re in a party. Suggest this for when they get here, or play it now.";
  const playButton = (primary = true, label = playLabel, before?: () => void) => (
    <Button
      variant={primary ? "primary" : "glass"}
      size="lg"
      loading={starting}
      icon={<PlayIcon weight="fill" />}
      {...warmPlay}
      onClick={async () => {
        before?.();
        setStarting(true);
        await play(targetMedia, { startAt });
        setStarting(false);
      }}
      className="min-w-0"
    >
      <span className="truncate">{label}</span>
    </Button>
  );
  const suggestButton = (primary: boolean) => (
    <Button
      variant={primary ? "primary" : "glass"}
      size="lg"
      icon={<SuggestIcon done={suggested} />}
      aria-disabled={suggested || undefined}
      onClick={suggested ? undefined : () => void suggest(targetMedia)}
      className="min-w-0"
    >
      <span className="truncate">{suggested ? `Suggested${which}` : `Suggest${which}`}</span>
    </Button>
  );

  return (
    <main className="pb-16">
      {/* The artwork runs on under the docked Party panel, so its glass has a picture behind it. */}
      <section ref={hero} className="relative isolate -mr-(--dock-width) flex min-h-[78dvh] items-end overflow-hidden pr-(--dock-width)">
        <Hero meta={meta} filling={filling} />

        <div className="flex w-full max-w-3xl flex-col gap-4 px-4 pt-32 pb-8 md:px-12">
          <TitleArt imdbId={meta.id} name={meta.name} logo={meta.logo} size="page" />
          <div className="flex flex-col gap-3">
            <Facts meta={meta} certification={info?.certification ?? undefined} />
            <RatingsStrip scores={scores} loading={!!infoId && info === undefined} />
          </div>
          {meta.description && <Description text={meta.description} />}
          {target.row && (
            <div className="flex max-w-sm items-center gap-3">
              <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/15">
                <div
                  className="h-full rounded-full bg-accent"
                  style={{ width: `${(target.row.position / target.row.duration) * 100}%` }}
                />
              </div>
              <span className="shrink-0 text-caption text-fg-muted tabular-nums">
                {timeLeft(target.row.position, target.row.duration)}
              </span>
            </div>
          )}
          {party && (
            <p className="mt-2 flex items-center gap-2 text-body text-fg-muted">
              <span className="flex -space-x-1.5">
                {party.members.slice(0, 3).map((m) => (
                  <Avatar key={m._id} name={m.name} hue={m.hue} size={20} ring />
                ))}
              </span>
              {partyLine}
            </p>
          )}
          {/*
            One solid action leads (Play, or Suggest while picking with someone). Everything else is one capsule of
            glass beside it: the trailer, where you stand with the title, your rating, watching together, and
            sources. Phones give Play its own row and keep only the status's words in the capsule.
          */}
          <div className="mt-2 flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center">
            <div className="flex gap-3 *:flex-1 md:*:flex-none">
              {picking && pickingWith.length ? (
                <>
                  {suggestButton(true)}
                  {playButton(false, target.row ? "Resume now" : "Play now")}
                </>
              ) : picking ? (
                <>
                  {playButton()}
                  {suggestButton(false)}
                </>
              ) : (
                playButton()
              )}
            </div>
            <div role="group" aria-label={`${meta.name} actions`} className="glass refract flex h-12 items-center gap-1 self-stretch rounded-full p-1 md:self-auto">
              <RefractCopy stage={hero}>
                <Hero meta={meta} filling={filling} />
              </RefractCopy>
              {trailers.length > 0 && (
                <button type="button" onClick={() => setTrailerOpen(true)} className={cx(toolbarItem, "pl-3.5 max-sm:w-10 max-sm:px-0")}>
                  <MonitorPlayIcon aria-hidden className="shrink-0 text-[20px]" />
                  <span className="max-sm:sr-only">Trailer</span>
                </button>
              )}
              <ListButton item={item} variant="toolbar" className="max-md:flex-1" />
              <RateButton item={item} variant="toolbar" />
              {picking ? null : party ? (
                <AfterThisButton
                  size="md"
                  lined={nextId === targetMedia.videoId}
                  onLineUp={() => void lineUp(targetMedia)}
                  className={toolbarIcon}
                />
              ) : (
                <IconButton label="Watch together" className={toolbarIcon} onClick={() => openStartParty(targetMedia, startAt)}>
                  <UsersThreeIcon />
                </IconButton>
              )}
              <IconButton
                label={target.video ? `Choose a source for ${episodeLabel(target.video.season, target.video.episode)}` : "Choose a source"}
                className={toolbarIcon}
                onClick={() => setSourcesFor(targetMedia)}
              >
                <FilmStripIcon />
              </IconButton>
            </div>
          </div>
          <Credits meta={meta} />
        </div>
      </section>

      {meta.type === "series" && (
        <Episodes
          meta={meta}
          progress={progress}
          initialSeason={target.video?.season}
          onPlay={(video, row) => play(mediaFor(meta, video), { startAt: row && !row.finished ? row.position : 0 })}
          partyMode={!party ? undefined : picking ? "picking" : "watching"}
          nextId={nextId ?? undefined}
          suggestedIds={suggestedIds}
          watchedElsewhere={watchedElsewhere}
          rewatchingSince={simkl?.rewatchingSince ?? undefined}
          onQueue={(video) => void lineUp(mediaFor(meta, video))}
          onSuggest={(video) => void suggest(mediaFor(meta, video))}
        />
      )}

      <MoreLikeThis meta={meta} />

      <SourcesSheet
        media={sourcesFor}
        onClose={() => setSourcesFor(null)}
        onPick={(index, key) => {
          const media = sourcesFor!;
          setSourcesFor(null);
          const row = progress?.find((p) => p.videoId === media.videoId);
          void play(media, { sourceIndex: index, sourceKey: key, startAt: row && !row.finished ? row.position : 0 });
        }}
      />

      <TrailerDialog
        open={trailerOpen}
        onClose={() => setTrailerOpen(false)}
        name={meta.name}
        ids={trailers}
        backdrop={meta.background ?? art.background(meta.id)}
        action={
          <>
            {playButton(true, playLabel, () => setTrailerOpen(false))}
            {partyNames.length > 0 && (
              <p className="text-center text-body text-fg-faint md:text-left">
                Just for you. {partyNames.join(" and ")} won’t see it.
              </p>
            )}
          </>
        }
      />
    </main>
  );
}

/** An icon button in the title's toolbar: its hit area reaches the capsule's top and bottom. */
const toolbarIcon = "relative after:absolute after:inset-x-0 after:-inset-y-1";

/** "166 min" as "2 h 46 min", the way the rest of Krida writes durations. */
function runtimeLabel(runtime?: string) {
  const minutes = Number(/^(\d+)\s*min$/i.exec(runtime?.trim() ?? "")?.[1]);
  if (!minutes) return runtime;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? (m ? `${h} h ${m} min` : `${h} h`) : `${m} min`;
}

/** Year, length, genres, then the certification once MDBList has it (last, so nothing before it moves). */
function Facts({ meta, certification }: { meta: Meta; certification?: string }) {
  // Kitsu writes year ranges with a hyphen; Cinemeta with an en dash.
  const year = (meta.releaseInfo ?? meta.year)?.replace(/^(\d{4})-(?=\d{4}$|$)/, "$1–");
  const episodes = (meta.videos ?? []).filter((v) => v.season > 0);
  const seasons = new Set(episodes.map((v) => v.season)).size;
  const length =
    meta.type === "movie"
      ? runtimeLabel(meta.runtime)
      : seasons > 1
        ? `${seasons} seasons`
        : episodes.length
          ? `${episodes.length.toLocaleString("en-US")} ${episodes.length === 1 ? "episode" : "episodes"}`
          : undefined;
  const genres = (meta.genres ?? meta.genre ?? []).slice(0, 3).join(", ");
  const facts = [year, length, genres].filter(Boolean);
  if (!facts.length && !certification) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body text-fg-muted">
      {facts.map((f, i) => (
        <span key={i} className="flex items-center gap-2">
          {i > 0 && <span aria-hidden className="size-1 rounded-full bg-fg-faint" />}
          <span className={cx(i < 2 && "tabular-nums")}>{f}</span>
        </span>
      ))}
      {certification && (
        <span className="ml-1 rounded-[4px] px-1.5 text-caption font-medium text-fg-muted ring-1 ring-fg-faint ring-inset">
          {certification}
        </span>
      )}
    </p>
  );
}

/** Who made it and who's in it: quiet, under the buttons, for the curious. */
function Credits({ meta }: { meta: Meta }) {
  const directors = meta.director?.slice(0, 2) ?? [];
  const cast = meta.cast?.slice(0, 5) ?? [];
  if (!directors.length && !cast.length) return null;
  return (
    // A step further from the buttons than they are from each other: it's reading, not doing.
    <dl className="mt-2 grid max-w-[55ch] grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-body">
      {directors.length > 0 && (
        <>
          <dt className="text-fg-faint">{directors.length > 1 ? "Directors" : "Director"}</dt>
          <dd className="truncate text-fg-muted">{directors.join(", ")}</dd>
        </>
      )}
      {cast.length > 0 && (
        <>
          <dt className="text-fg-faint">Cast</dt>
          <dd className="line-clamp-2 text-fg-muted">{cast.join(", ")}</dd>
        </>
      )}
    </dl>
  );
}

function Episodes({
  meta,
  progress,
  initialSeason,
  onPlay,
  onQueue,
  onSuggest,
  partyMode,
  nextId,
  suggestedIds,
  watchedElsewhere,
  rewatchingSince,
}: {
  meta: Meta;
  progress: ProgressItem[] | undefined;
  initialSeason?: number;
  onPlay: (video: Video, row?: ProgressItem) => void;
  onQueue: (video: Video) => void;
  onSuggest: (video: Video) => void;
  partyMode?: "picking" | "watching";
  nextId?: string;
  suggestedIds: Set<string>;
  watchedElsewhere: Set<string>;
  // While rewatching, only plays and marks since it began count.
  rewatchingSince?: number;
}) {
  const { token } = useAuthed();
  const mark = useMarkEpisodes(meta, rewatchingSince);
  // The same subscription as the Rate button, so episode scores appear the moment they're saved.
  const ratings = useQuery(api.ratings.details, { token, id: meta.id });
  const episodeScores = useMemo(
    () => new Map((ratings?.parts ?? []).filter((p) => p.episode !== undefined && p.rating !== null).map((p) => [`${p.season}:${p.episode}`, p.rating!])),
    [ratings?.parts],
  );
  const seasons = useMemo(() => {
    const set = new Set((meta.videos ?? []).map((v) => v.season));
    const list = [...set].sort((a, b) => a - b);
    // Specials last: most people want season 1 first.
    return [...list.filter((s) => s > 0), ...list.filter((s) => s === 0)];
  }, [meta.videos]);
  const [season, setSeason] = useState(initialSeason ?? seasons[0] ?? 1);
  useEffect(() => {
    if (initialSeason !== undefined) setSeason(initialSeason);
  }, [initialSeason]);

  const byVideo = useMemo(() => new Map((progress ?? []).map((p) => [p.videoId, p])), [progress]);
  const inSeason = (meta.videos ?? []).filter((v) => v.season === season);
  // Long-running anime can have a thousand episodes in one season: show them fifty at a time.
  const PAGE = 50;
  const ranges = Math.ceil(inSeason.length / PAGE);
  const latest = progress?.find((p) => inSeason.some((v) => v.id === p.videoId));
  const [range, setRange] = useState(() =>
    latest ? Math.floor(Math.max(0, inSeason.findIndex((v) => v.id === latest.videoId)) / PAGE) : 0,
  );
  useEffect(() => {
    if (range >= ranges) setRange(0);
  }, [season, range, ranges]);
  const episodes = ranges > 1 ? inSeason.slice(range * PAGE, range * PAGE + PAGE) : inSeason;
  const seenOn = (v: Video): "here" | "simkl" | undefined => {
    const row = byVideo.get(v.id);
    if (rewatchingSince !== undefined) return row?.finished && row.updatedAt >= rewatchingSince ? "here" : undefined;
    return row?.finished ? "here" : !row && watchedElsewhere.has(`${v.season}:${v.episode}`) ? "simkl" : undefined;
  };
  const watched = (v: Video) => seenOn(v) !== undefined;
  const watchedCount = inSeason.filter(watched).length;
  const unseen = inSeason.filter((v) => !watched(v) && !isUpcoming(v));
  const toggle = (v: Video) => {
    const seen = !watched(v);
    void mark([v], seen);
    // Ticking an episode partway through a season usually means everything before it too.
    const before = seen && v.season > 0 ? unseen.filter((e) => e.episode < v.episode) : [];
    if (before.length)
      toast(`${episodeLabel(v.season, v.episode)} marked watched`, {
        action: {
          label: before.length === 1 ? `Mark E${before[0].episode} too` : `Mark E${before[0].episode}–E${before.at(-1)!.episode} too`,
          onClick: () => void mark(before, true),
        },
      });
  };

  if (seasons.length === 0)
    return <EmptyState title="No episodes listed yet" description="The catalog has no episode list for this show." />;

  return (
    <section aria-labelledby="episodes-heading" className="flex flex-col gap-4 px-4 md:px-12">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
        <div className="flex shrink-0 items-baseline gap-3">
          <h2 id="episodes-heading" className="text-title font-semibold">Episodes</h2>
          {watchedCount > 0 && (
            <p className="text-caption text-fg-muted tabular-nums">
              {watchedCount === inSeason.length ? "All watched" : `${watchedCount} of ${inSeason.length} watched`}
              {rewatchingSince !== undefined && " this time"}
            </p>
          )}
        </div>
        {seasons.length > 1 && (
          <div className="-mx-4 min-w-0 px-4 sm:mx-0 sm:px-0">
            <Segmented
              label="Seasons"
              value={String(season)}
              onChange={(s) => setSeason(Number(s))}
              options={seasons.map((s) => ({ value: String(s), label: s === 0 ? "Specials" : `Season ${s}` }))}
            />
          </div>
        )}
        {unseen.length > 1 && (
          <Button variant="ghost" className="-ml-3.5 self-start sm:ml-auto sm:self-center" icon={<CheckIcon weight="bold" />}
            onClick={() => void mark(unseen, true)}>
            Mark {season === 0 ? "specials" : "season"} watched
          </Button>
        )}
      </div>
      {ranges > 1 && (
        <Segmented
          label="Episode ranges"
          value={String(range)}
          onChange={(r) => setRange(Number(r))}
          options={Array.from({ length: ranges }, (_, i) => ({
            value: String(i),
            label: `${inSeason[i * PAGE]?.episode}–${inSeason[Math.min(inSeason.length, (i + 1) * PAGE) - 1]?.episode}`,
          }))}
        />
      )}
      {/* Rows are padded for their hover; the list steps out by as much, so thumbnails line up with the page.
          More columns on wide screens, so a synopsis stays a readable length. */}
      <ol className="-mx-2 grid gap-x-6 gap-y-2 lg:grid-cols-2 min-[120rem]:grid-cols-3 min-[180rem]:grid-cols-4">
        {episodes.map((v) => (
          <EpisodeRow
            key={v.id}
            video={v}
            row={byVideo.get(v.id)}
            media={mediaFor(meta, v)}
            fallbackArt={art.background(meta.id) ?? meta.background}
            lookup={lookupOf(meta)}
            onPlay={() => onPlay(v, byVideo.get(v.id))}
            onQueue={() => onQueue(v)}
            onSuggest={() => onSuggest(v)}
            partyMode={partyMode}
            lined={nextId === v.id}
            suggested={suggestedIds.has(v.id)}
            seen={seenOn(v)}
            onToggleSeen={() => toggle(v)}
            score={episodeScores.get(`${v.season}:${v.episode}`)}
          />
        ))}
      </ol>
    </section>
  );
}

/** Marks episodes watched or not. Shown at once; the server orders the plays and tells Simkl. */
function useMarkEpisodes(meta: Meta, rewatchingSince?: number) {
  const { token } = useAuthed();
  const markEpisodes = useMutation(api.progress.mark).withOptimisticUpdate((store, { episodes, watched }) => {
    const ids = new Set(episodes.map((m) => m.videoId));
    const rows = store.getQuery(api.progress.forTitle, { token, imdbId: meta.id });
    if (rows !== undefined) {
      const kept = rows.filter((r) => !ids.has(r.videoId));
      // Added last, so Play doesn't jump to an old episode before the server places it.
      const added = watched ? episodes.map((m) => {
        const row = rows.find((r) => r.videoId === m.videoId);
        return { videoId: m.videoId, season: m.season, episode: m.episode, position: row?.position ?? 0,
          duration: row?.duration ?? 0, finished: true, updatedAt: Math.max(Date.now(), rewatchingSince ?? 0) };
      }) : [];
      store.setQuery(api.progress.forTitle, { token, imdbId: meta.id }, [...kept, ...added]);
    }
    const simkl = store.getQuery(api.simkl.forTitle, { token, id: meta.id });
    if (simkl && !watched && rewatchingSince === undefined) {
      const keys = new Set(episodes.map((m) => `${m.season}:${m.episode}`));
      store.setQuery(api.simkl.forTitle, { token, id: meta.id }, { ...simkl, watched: simkl.watched.filter((k) => !keys.has(k)) });
    }
  });
  return async (videos: Video[], watched: boolean) => {
    try {
      await markEpisodes({ token, episodes: videos.map((v) => mediaFor(meta, v)), watched });
    } catch (error) {
      toast.error(errorMessage(error, "Couldn’t save that. Try again."));
    }
  };
}

const isUpcoming = (v: Video) => !!v.released && new Date(v.released).getTime() > Date.now();

function EpisodeRow({
  video,
  row,
  media,
  fallbackArt,
  lookup,
  onPlay,
  onQueue,
  onSuggest,
  partyMode,
  lined,
  suggested,
  seen,
  onToggleSeen,
  score,
}: {
  video: Video;
  row?: ProgressItem;
  media: Media;
  fallbackArt?: string;
  lookup: ArtLookup;
  onPlay: () => void;
  onQueue: () => void;
  onSuggest: () => void;
  partyMode?: "picking" | "watching";
  lined: boolean;
  suggested: boolean;
  seen?: "here" | "simkl";
  onToggleSeen: () => void;
  score?: number;
}) {
  const upcoming = isUpcoming(video);
  const released = video.released
    ? new Date(video.released).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
    : undefined;
  const overview = video.overview ?? video.description;
  const warmPlay = useWarmOnHover(upcoming ? undefined : media);
  return (
    <li className="group flex items-start gap-4 rounded-card p-2 hover:bg-white/4">
      <button
        {...warmPlay}
        onClick={onPlay}
        disabled={upcoming}
        className="press-soft relative w-32 shrink-0 rounded-[8px] sm:w-48"
        aria-label={`Play ${episodeLabel(video.season, video.episode)}, ${episodeTitle(video)}`}
      >
        <Art
          // An episode yet to air keeps its label rather than repeating the show's backdrop down the list.
          src={video.thumbnail ?? (upcoming ? undefined : fallbackArt)}
          alt=""
          fallbackTitle={episodeLabel(video.season, video.episode)}
          lookup={lookup}
          className="aspect-video w-full rounded-[8px] img-outline"
        />
        {!upcoming && (
          <span className="absolute inset-0 grid place-items-center rounded-[8px] bg-black/30 opacity-0 group-hover:opacity-100">
            <span className="grid size-10 place-items-center rounded-full bg-black/60 text-white shadow-[inset_0_0_0_1px_oklch(1_0_0/0.12)]">
              <PlayIcon weight="fill" />
            </span>
          </span>
        )}
        {row && !row.finished && (
          <span className="absolute inset-x-2 bottom-2 h-1 overflow-hidden rounded-full bg-black/50">
            <span
              className="block h-full rounded-full bg-accent"
              style={{ width: `${(row.position / row.duration) * 100}%` }}
            />
          </span>
        )}
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-1 py-1">
        <div className="flex items-start gap-2">
          <p className="min-w-0 flex-1 text-body font-medium text-fg">
            <span className="text-fg-faint tabular-nums">{video.episode}.</span> {episodeTitle(video)}
          </p>
          {score !== undefined && (
            <span className="inline-flex shrink-0 items-center gap-1 text-caption font-medium text-fg tabular-nums" title="Your rating">
              <StarIcon weight="fill" aria-hidden className="text-accent" />
              {score}
              <span className="sr-only"> out of 10, your rating</span>
            </span>
          )}
          {(seen || !upcoming) && (
            <IconButton
              size="sm"
              label={seen
                ? `Mark ${episodeLabel(video.season, video.episode)} unwatched${seen === "simkl" ? " (watched on Simkl)" : ""}`
                : `Mark ${episodeLabel(video.season, video.episode)} watched`}
              aria-pressed={!!seen}
              onClick={onToggleSeen}
              className={cx(
                "relative -my-1.5 -mr-1.5 after:absolute after:-inset-1.5",
                seen ? "text-fg-muted hover:text-fg" : "text-fg-faint hover:text-fg md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100",
              )}
            >
              <CheckCircleIcon weight={seen ? "fill" : "regular"} />
            </IconButton>
          )}
        </div>
        {/* Tall enough for the party buttons only when they're there; otherwise the date sits right under the name. */}
        <div className={cx("flex items-center gap-2", partyMode && !upcoming && "min-h-8")}>
          <p className="min-w-0 flex-1 truncate text-caption text-fg-faint">
            {upcoming ? `Airs ${released}` : released}
            {row && !row.finished && ` · ${timeLeft(row.position, row.duration)}`}
          </p>
          {/* Sources and starting a party live on the page's main buttons; a row only suggests or lines up. */}
          {partyMode && !upcoming && (
            <div
              className={cx(
                "-my-1 -mr-1 flex shrink-0",
                !(partyMode === "picking" ? suggested : lined) &&
                  "md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100",
              )}
            >
              {partyMode === "picking" ? (
                <IconButton
                  size="sm"
                  label={suggested ? "On the table" : `Suggest ${episodeLabel(video.season, video.episode)}`}
                  aria-pressed={suggested}
                  onClick={suggested ? undefined : onSuggest}
                  className={cx("relative after:absolute after:-inset-1.5", suggested && "text-accent")}
                >
                  <SuggestIcon done={suggested} />
                </IconButton>
              ) : (
                <AfterThisButton lined={lined} onLineUp={onQueue} className="relative after:absolute after:-inset-1.5" />
              )}
            </div>
          )}
        </div>
        {overview && <p className="mt-1 line-clamp-2 text-body text-fg-muted">{overview}</p>}
      </div>
    </li>
  );
}

/** The closest titles to this one, scored the same way as your picks. */
function MoreLikeThis({ meta }: { meta: Meta }) {
  const { token } = useAuthed();
  const find = useAction(api.recs.moreLikeThis);
  const [items, setItems] = useState<RecItem[] | null>(() => similarCache.get(meta.id) ?? null);
  useEffect(() => {
    if (similarCache.has(meta.id)) return;
    let alive = true;
    find({ token, type: meta.type, id: meta.id }).then(
      (r) => {
        similarCache.set(meta.id, r);
        if (alive) setItems(r);
      },
      () => alive && setItems([]),
    );
    return () => {
      alive = false;
    };
  }, [meta.id, meta.type, token, find]);
  if (!items || items.length < 4) return null;
  return (
    <div className="mt-12">
      <Rail title="More like this">
        {items.map((item) => (
          <PosterCard
            key={item.id}
            to={`/title/${item.type}/${item.id}`}
            poster={item.poster ?? art.poster(item.id)}
            title={item.name}
            subtitle={itemMeta(item)}
            score={scoreSource(item)}
            actions={<CardActions item={item} />}
          />
        ))}
      </Rail>
    </div>
  );
}

type RecItem = FunctionReturnType<typeof api.recs.moreLikeThis>[number];
type TitleInfo = FunctionReturnType<typeof api.titles.info>;
const infoCache = new Map<string, TitleInfo>();
const similarCache = new Map<string, RecItem[]>();

/**
 * MDBList's ratings, certification and trailer for a title, fetched once per visit. Anime with a Kitsu id
 * asks with the IMDb id the Kitsu addon maps it to. Undefined while loading, null when there's nothing.
 */
function useTitleInfo(type: Meta["type"], imdbId: string | undefined) {
  const { token } = useAuthed();
  const load = useAction(api.titles.info);
  const [info, setInfo] = useState<TitleInfo | undefined>(() => (imdbId ? infoCache.get(imdbId) : null));
  useEffect(() => {
    if (!imdbId || infoCache.has(imdbId)) return;
    let alive = true;
    load({ token, type, id: imdbId }).then(
      (r) => {
        infoCache.set(imdbId, r);
        if (alive) setInfo(r);
      },
      () => alive && setInfo(null),
    );
    return () => {
      alive = false;
    };
  }, [imdbId, type, token, load]);
  return info;
}

/** Long synopses (anime especially) clamp to four lines, with a way to read the rest when they're cut. */
function Description({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const measure = () => setCut(el.scrollHeight > el.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, open]);
  return (
    <div className="flex max-w-[55ch] flex-col items-start gap-1">
      <p ref={ref} className={cx("text-subhead text-fg-muted", !open && "line-clamp-4")}>
        {text}
      </p>
      {(cut || open) && (
        <button
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="relative -ml-1 rounded-full px-1 text-body font-medium text-fg after:absolute after:-inset-x-1 after:-inset-y-3 hover:underline"
        >
          {open ? "Show less" : "Read more"}
        </button>
      )}
    </div>
  );
}
