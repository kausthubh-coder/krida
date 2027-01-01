// Someone's public profile: what they've watched and how they scored it. Anyone with the link can open it. Signed in,
// you also see your own scores beside theirs.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useParams } from "react-router";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { CheckCircleIcon, LinkIcon, LockIcon } from "@phosphor-icons/react";
import { api } from "../../../convex/_generated/api";
import type { PageTitle } from "../../../convex/lib/publicPage";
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
import { Avatar, Button, ButtonLink, EmptyState, Segmented } from "../../ui/ui";
import { Wordmark } from "../../ui/wordmark";
import { CardActions, CardMenu } from "../title";
import { copyProfileLink } from "./link";
import { arrange, summarize, type Kind, type Mine, type Sort } from "./profileStats";

const KINDS: { value: Kind; label: string; one: string; many: string }[] = [
  { value: "movie", label: "Movies", one: "movie", many: "movies" },
  { value: "show", label: "Shows", one: "show", many: "shows" },
  { value: "anime", label: "Anime", one: "anime", many: "anime" },
];
// A nine or a ten is what Krida calls loving a title (convex/lib/ratings.ts).
const LOVED = 9;
const MAX_FAVOURITES = 30;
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
  if (!page?.titles) return <ProfileSkeleton />;
  return <Loaded handle={handle} name={page.name} hue={page.hue} titles={page.titles} own={own} signedIn={signedIn} mine={mine} />;
}

function Loaded({ handle, name, hue, titles, own, signedIn, mine }: {
  handle: string; name: string; hue: number; titles: PageTitle[]; own: boolean; signedIn: boolean; mine?: Mine;
}) {
  const stats = useMemo(() => summarize(titles, mine), [titles, mine]);
  const favourites = useMemo(() => arrange(titles, "all", "score").filter((t) => (t.score ?? 0) >= LOVED).slice(0, MAX_FAVOURITES), [titles]);
  const watching = useMemo(() => titles.filter((t) => t.watching), [titles]);
  const facts = KINDS.filter((k) => stats.counts[k.value]).map((k) => plural(stats.counts[k.value], k.one, k.many));
  const card = (t: PageTitle, eager = false) => <TitleCard key={t.id} title={t} name={name} signedIn={signedIn} mine={mine?.(t.id)} eager={eager} />;
  // Both rows are on screen when the page opens, so their first pictures don't wait to be scrolled to.
  const row = (list: PageTitle[]) => list.map((t, i) => card(t, i < FIRST_SCREEN));

  return (
    <main className="flex flex-col gap-10 pb-16 md:gap-12">
      <header className="flex flex-col gap-8 px-4 pt-20 md:px-12 md:pt-28 lg:flex-row lg:items-end lg:justify-between lg:gap-16 short:pt-16">
        <div className="flex min-w-0 items-center gap-4 md:gap-6">
          <Avatar name={name} hue={hue} size={88} />
          <div className="flex min-w-0 flex-col gap-1.5">
            <h1 className="font-display text-display font-semibold break-words md:text-hero">{name}</h1>
            {facts.length > 0 && <p className="text-body text-fg-muted tabular-nums md:text-subhead">{facts.join("\u00a0· ")}</p>}
            {!own && stats.both > 0 && <p className="text-body text-fg-muted">{comparison(name, stats)}</p>}
            {own && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Button icon={<LinkIcon />} onClick={() => void copyProfileLink(handle)}>Copy link</Button>
                <ButtonLink to="/settings/privacy" variant="ghost">Privacy settings</ButtonLink>
              </div>
            )}
          </div>
        </div>
        {stats.scored > 0 && (
          <div className="w-full shrink-0 lg:w-96">
            <ScoreHistogram hist={stats.hist} height={128} label={`${name}’s scores`} />
            <p className="mt-1 text-center text-caption text-fg-faint tabular-nums">
              {plural(stats.scored, "score", "scores")}, {stats.average} on average
            </p>
          </div>
        )}
      </header>

      {titles.length === 0 ? (
        <EmptyState
          icon={<CheckCircleIcon />}
          title="Nothing watched yet"
          description={own ? "What you finish or score shows up here." : `What ${name} finishes or scores shows up here.`}
        />
      ) : (
        <>
          {favourites.length > 0 && <Rail title="Favourites">{row(favourites)}</Rail>}
          {watching.length > 0 && <Rail title="Watching now">{row(watching)}</Rail>}
          <Everything titles={titles} counts={stats.counts} mine={stats.both > 0 ? mine : undefined} card={card} />
        </>
      )}
    </main>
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

function TitleCard({ title: t, name, signedIn, mine, eager }: { title: PageTitle; name: string; signedIn: boolean; mine?: number; eager: boolean }) {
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
    <main className="flex flex-col gap-12 px-4 pt-20 pb-16 md:px-12 md:pt-28" aria-busy>
      <div className="flex items-center gap-4 md:gap-6">
        <div className="skeleton size-22 shrink-0 rounded-full" />
        <div className="flex flex-1 flex-col gap-3">
          <div className="skeleton h-9 w-56 max-w-full rounded-full md:h-12" />
          <div className="skeleton h-5 w-44 max-w-full rounded-full" />
        </div>
      </div>
      <PosterSkeletons />
      <span role="status" className="sr-only">Loading…</span>
    </main>
  );
}
