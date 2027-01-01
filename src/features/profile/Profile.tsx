// Someone's public profile: what they've watched and how they scored it. Anyone with the link can open it. Signed in,
// you also see your own scores beside theirs.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { CheckCircleIcon, LockIcon, PencilSimpleIcon, ShareIcon } from "@phosphor-icons/react";
import { api } from "../../../convex/_generated/api";
import type { PageTitle } from "../../../convex/lib/publicPage";
import type { Credits, Showcase } from "../../../convex/lib/showcase";
import { art } from "../../data/cinemeta";
import { useMyScores } from "../../data/mine";
import { useSession } from "../../data/session";
import { useReadyTiming } from "../../data/telemetry";
import { Art } from "../../ui/artwork";
import { plural } from "../../ui/format";
import { PillSelect } from "../../ui/pillSelect";
import { PosterCard } from "../../ui/posterCard";
import { Growing, POSTER_GRID, PosterSkeletons, ScoreBadge } from "../../ui/posterGrid";
import { Rail } from "../../ui/rail";
import { ScoreHistogram } from "../../ui/scoreHistogram";
import { factsOf } from "../../ui/titleFacts";
import { Button, ButtonLink, cx, EmptyState, Segmented } from "../../ui/ui";
import { Wordmark } from "../../ui/wordmark";
import { CardActions, CardMenu } from "../title";
import { Editor } from "./Editor";
import { Hero } from "./Hero";
import { arrange, summarize, type Kind, type Mine, type Sort } from "./profileStats";
import { ShareSheet } from "./ShareSheet";

const KINDS: { value: Kind; label: string; one: string; many: string }[] = [
  { value: "movie", label: "Movies", one: "movie", many: "movies" },
  { value: "show", label: "Shows", one: "show", many: "shows" },
  { value: "anime", label: "Anime", one: "anime", many: "anime" },
];
/** Posters a row shows before it scrolls, on the widest screens. */
const FIRST_SCREEN = 8;

/** Opened by someone signed in, inside Krida. */
export function ProfilePage() {
  const { handle = "" } = useParams<{ handle: string }>();
  const { me } = useSession();
  const scores = useMyScores();
  const own = me?.handle === handle;
  return <ProfileView handle={handle} own={own} signedIn mine={own ? undefined : scores} />;
}

/** Opened by anyone else: the page alone, with the way in to Krida above it. */
export function VisitorPage() {
  const { handle = "" } = useParams<{ handle: string }>();
  return (
    <>
      <header className="absolute inset-x-0 top-(--inset-top) z-10 flex h-16 items-center justify-between px-4 md:h-20 md:px-12">
        <Wordmark className="text-title" />
        <ButtonLink to="/">Sign in</ButtonLink>
      </header>
      <ProfileView handle={handle} />
    </>
  );
}

function ProfileView({ handle, own = false, signedIn = false, mine }: { handle: string; own?: boolean; signedIn?: boolean; mine?: Mine }) {
  const { token } = useSession();
  const page = useQuery(api.publicProfiles.page, { handle });
  useReadyTiming("profile", !!page?.titles, handle);
  // The server builds a new copy when something changed since the last one; the query then brings it in.
  const visit = useMutation(api.publicProfiles.visit);
  useEffect(() => {
    void visit({ handle, token: token ?? undefined }).catch(() => {});
  }, [visit, handle, token]);

  if (page === null)
    return (
      <main>
        <EmptyState
          className="min-h-[70dvh] pt-24"
          icon={<LockIcon />}
          title="This profile isn’t public"
          description="The link may be wrong, or its owner turned the page off."
          action={<ButtonLink to="/">{signedIn ? "Go home" : "Sign in to Krida"}</ButtonLink>}
        />
      </main>
    );
  if (!page?.titles || !page.showcase) return <ProfileSkeleton />;
  return <Loaded handle={handle} name={page.name} hue={page.hue} titles={page.titles} picks={page.showcase} credits={page.credits} own={own} signedIn={signedIn} mine={mine} />;
}

function Loaded({ handle, name, hue, titles, picks, credits, own, signedIn, mine }: {
  handle: string; name: string; hue: number; titles: PageTitle[]; picks: Showcase; credits?: Credits; own: boolean; signedIn: boolean; mine?: Mine;
}) {
  const [open, setOpen] = useState<"share" | "edit">();
  const stats = useMemo(() => summarize(titles, mine), [titles, mine]);
  const byId = useMemo(() => new Map(titles.map((t) => [t.id, t])), [titles]);
  const pick = (ids: string[]) => ids.flatMap((id) => byId.get(id) ?? []);
  const top = pick(picks.top);
  const misses = pick(picks.misses);
  const watching = useMemo(() => titles.filter((t) => t.watching), [titles]);
  const facts = KINDS.filter((k) => stats.counts[k.value]).map((k) => plural(stats.counts[k.value], k.one, k.many)).join("\u00a0· ");
  const lead = top[0] ?? titles[0];
  const card = (t: PageTitle, more: Partial<CardProps> = {}) => <TitleCard key={t.id} title={t} name={name} signedIn={signedIn} mine={mine?.(t.id)} {...more} />;

  return (
    <main className="flex flex-col gap-12 pb-16 md:gap-16">
      <Hero name={name} hue={hue} bio={picks.bio} facts={facts} lead={lead} credits={credits}
        comparison={!own && stats.both > 0 ? comparison(name, stats) : undefined}
        actions={titles.length > 0 && (
          <>
            <Button variant="primary" icon={<ShareIcon />} onClick={() => setOpen("share")}>Share</Button>
            {own && <Button variant="glass" icon={<PencilSimpleIcon />} onClick={() => setOpen("edit")}>Edit page</Button>}
          </>
        )}
        top={top.length > 0 && <TopFour titles={top} signedIn={signedIn} />}
      />

      {titles.length === 0 ? (
        <EmptyState
          icon={<CheckCircleIcon />}
          title="Nothing watched yet"
          description={own ? "What you finish or score shows up here." : `What ${name} finishes or scores shows up here.`}
        />
      ) : (
        <>
          {picks.recommends.length > 0 && (
            <Rail title={`${name} recommends`}>
              {picks.recommends.flatMap(({ id, note }, i) => {
                const t = byId.get(id);
                return t ? [card(t, { note, eager: i < FIRST_SCREEN })] : [];
              })}
            </Rail>
          )}
          {misses.length > 0 && <Rail title={`Not for ${name}`}>{misses.map((t) => card(t, { muted: true }))}</Rail>}
          {watching.length > 0 && <Rail title="Watching now">{watching.map((t) => card(t))}</Rail>}
          {stats.scored > 0 && <Scores name={name} stats={stats} />}
          <Everything titles={titles} counts={stats.counts} mine={stats.both > 0 ? mine : undefined} card={card} />
        </>
      )}
      {open === "share" && <ShareSheet handle={handle} card={{ name, bio: picks.bio, facts: facts.replaceAll("\u00a0", " "), top, lead }} onClose={() => setOpen(undefined)} />}
      {open === "edit" && <Editor titles={titles} now={picks} onClose={() => setOpen(undefined)} />}
    </main>
  );
}

function TopFour({ titles, signedIn }: { titles: PageTitle[]; signedIn: boolean }) {
  return (
    <section aria-labelledby="top-four" className="flex flex-col gap-2.5">
      <h2 id="top-four" className="text-body font-semibold">{titles.length === 4 ? "Top four" : "Favourites"}</h2>
      <ul className="grid grid-cols-4 gap-2 md:flex md:gap-3.5">
        {titles.map((t) => {
          const poster = <Art src={t.poster ?? art.poster(t.id)} titleId={t.id} alt={signedIn ? "" : t.name} fallbackTitle={t.name} eager className="aspect-2/3 w-full rounded-[10px] img-outline md:rounded-card" />;
          return (
            <li key={t.id} className="min-w-0 md:w-34.5">
              {signedIn ? <Link to={`/title/${t.type}/${t.id}`} aria-label={t.name} title={t.name} className="press block rounded-card outline-offset-4">{poster}</Link> : poster}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Scores({ name, stats }: { name: string; stats: ReturnType<typeof summarize> }) {
  return (
    <section aria-labelledby="scores" className="flex flex-col gap-6 px-4 md:flex-row md:items-end md:gap-16 md:px-12">
      <div className="shrink-0">
        <h2 id="scores" className="text-[1.0625rem] leading-6 font-semibold tracking-[-0.01em] md:text-title">How {name} scores</h2>
        <p className="mt-3 font-display text-hero font-semibold tabular-nums">{stats.average}</p>
        <p className="text-body text-fg-muted">on average, from {plural(stats.scored, "score", "scores")}</p>
      </div>
      <div className="w-full md:max-w-xl"><ScoreHistogram hist={stats.hist} height={128} label={`${name}’s scores`} /></div>
    </section>
  );
}

function comparison(name: string, { both, agree, comparable }: ReturnType<typeof summarize>) {
  if (!comparable) return `You and ${name} have both scored ${plural(both, "title", "titles")}.`;
  return `You and ${name} agree on ${agree} of the ${both} titles you’ve both scored.`;
}

function Everything({ titles, counts, mine, card }: {
  titles: PageTitle[]; counts: Record<Kind, number>; mine?: Mine; card: (t: PageTitle) => ReactNode;
}) {
  const [kind, setKind] = useState<Kind | "all">("all");
  const [sort, setSort] = useState<Sort>("recent");
  const shown = useMemo(() => arrange(titles, kind, sort, mine), [titles, kind, sort, mine]);
  const kinds = KINDS.filter((k) => counts[k.value]);
  const sorts: { value: Sort; label: string }[] = [
    { value: "recent", label: "Most recent" },
    { value: "score", label: "Highest score" },
    ...(mine ? [{ value: "apart" as const, label: "Where you differ" }] : []),
  ];
  return (
    <section aria-labelledby="everything" className="flex flex-col gap-5 px-4 md:px-12">
      <h2 id="everything" className="text-[1.0625rem] leading-6 font-semibold tracking-[-0.01em] md:text-title">All titles</h2>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {kinds.length > 1 && (
          <Segmented
            label="Show"
            className="min-w-0"
            value={kind}
            onChange={setKind}
            options={[{ value: "all", label: "All", count: titles.length }, ...kinds.map((k) => ({ value: k.value, label: k.label, count: counts[k.value] }))]}
          />
        )}
        <PillSelect label="Sort by" value={sort} options={sorts} onChange={setSort} />
      </div>
      {shown.length ? (
        // Keyed by the choice, so a new order starts from its top.
        <Growing key={`${kind}-${sort}`} id={`profile-${kind}-${sort}`} items={shown} className={POSTER_GRID}
          render={(t) => <li key={t.id} className="min-w-0">{card(t)}</li>} />
      ) : (
        <EmptyState title="Nothing to compare here" description="You haven’t both scored any of these yet." action={<Button onClick={() => setSort("recent")}>Show all of them</Button>} />
      )}
    </section>
  );
}

type CardProps = {
  title: PageTitle; name: string; signedIn: boolean; mine?: number; eager?: boolean;
  /** Why they recommend it, in their words. */
  note?: string;
  /** Without its colours until it's pointed at: a title they didn't like. */
  muted?: boolean;
};

function TitleCard({ note, muted, ...card }: CardProps) {
  return (
    <div className={cx("flex min-w-0 flex-col gap-1.5", muted && "[&_img]:opacity-60 [&_img]:grayscale hover:[&_img]:opacity-100 hover:[&_img]:grayscale-0")}>
      <Card {...card} />
      {note && <p className="text-body text-pretty break-words text-fg-muted">“{note}”</p>}
    </div>
  );
}

function Card({ title: t, name, signedIn, mine, eager }: Omit<CardProps, "note" | "muted">) {
  const poster = t.poster ?? art.poster(t.id);
  const badge = t.score !== undefined && <ScoreBadge score={t.score} whose={`${name}’s score`} />;
  const facts = factsOf(t);
  if (!signedIn)
    // Titles open inside Krida, so for a visitor a poster isn't a link.
    return (
      <div className="flex min-w-0 flex-col gap-2">
        <div className="relative">
          <Art src={poster} titleId={t.id} alt="" fallbackTitle={t.name} eager={eager} className="aspect-2/3 w-full rounded-card img-outline" />
          {badge && <div className="absolute top-2 left-2">{badge}</div>}
        </div>
        <div className="min-w-0">
          <p className="truncate text-body font-medium text-fg" title={t.name}>{t.name}</p>
          <p className="truncate text-caption text-fg-faint">{facts}</p>
        </div>
      </div>
    );
  const to = `/title/${t.type}/${t.id}`;
  const item = { id: t.id, type: t.type, name: t.name, poster: t.poster, year: t.year };
  return (
    <CardMenu item={item} to={to}>
      <PosterCard to={to} poster={poster} title={t.name} subtitle={mine === undefined ? facts : `You gave it ${mine}`} badge={badge}
        actions={<CardActions item={item} />} />
    </CardMenu>
  );
}

/** The page's shape while it loads, or while its first copy is being built. */
function ProfileSkeleton() {
  return (
    <main className="flex flex-col gap-12 pb-16 md:gap-16" aria-busy>
      <div className="-mt-(--inset-top) flex min-h-[88dvh] flex-col justify-end gap-4 px-4 pb-6 md:px-12 md:pb-12">
        <div className="skeleton h-16 w-72 max-w-full rounded-card md:h-28 md:w-[32rem]" />
        <div className="skeleton h-5 w-56 max-w-full rounded-full" />
        <div className="skeleton mt-2 h-10 w-28 rounded-full" />
      </div>
      <div className="px-4 md:px-12"><PosterSkeletons /></div>
      <span role="status" className="sr-only">Loading…</span>
    </main>
  );
}
