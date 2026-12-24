import { useMemo, useState } from "react";
import type { Doc } from "../../../convex/_generated/dataModel";
import { useAsks } from "../../data/asks";
import { useDoneWith } from "../../data/mine";
import { useAuthed } from "../../data/session";
import { useReadyTiming } from "../../data/telemetry";
import { askRows } from "./asks";
import { orderRows } from "./homeRows";
import { useHome, type HomeData } from "./useHome";
import { useContinueWatching, useMyList } from "../../data/rows";
import { MakeItYours, StarterSheet } from "../title";
import { Rail } from "../../ui/rail";
import { Hero, HeroSkeleton, WelcomeHero } from "./hero";
import { buildSlides } from "./slides";
import { ContinueCard, FriendRail, HomeRail, MyListRail, RowsSkeleton } from "./rails";

export type ProgressRow = Doc<"progress">;

export type HomeRow = HomeData["rows"][number];

export type RowItem = HomeRow["items"][number];

export type Seed = NonNullable<HomeRow["seed"]>;

export type Person = NonNullable<HomeRow["people"]>[number];

export function Home() {
  const { token, me } = useAuthed();
  const home = useHome(token);
  const dismissKey = `krida.makeItYours.${me._id}`;
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(dismissKey) === "1");
  const [rating, setRating] = useState(false);
  // Like the rows (useHome), these open with what Home last showed while the live results load.
  const continueRows = useContinueWatching();
  const myList = useMyList();
  const slides = useMemo(() => buildSlides(continueRows, home), [continueRows, home]);
  // Home doesn't wait for the asks: until they're here, "For you and…" shows its picks as they are.
  const asks = useAsks();
  const done = useDoneWith(useMemo(() => (asks ?? []).flatMap((a) => a.titles.map((t) => t.id)), [asks]));
  useReadyTiming("home", !!home && slides !== undefined);

  const rows = useMemo(() => {
    if (!home) return [];
    const all: { key: string; node: React.ReactNode }[] = [];
    if (continueRows?.length)
      all.push({
        key: "continue",
        node: (
          <Rail title="Continue watching" itemWidth="w-(--wide-w)">
            {continueRows.map((row) => (
              <ContinueCard key={row._id} row={row} />
            ))}
          </Rail>
        ),
      });
    if (myList?.length)
      all.push({
        key: "mylist",
        node: <MyListRail items={myList} />,
      });
    for (const row of asks ? askRows(home.rows, asks, me, (id) => done.has(id)) : home.rows) all.push({ key: row.key, node: <HomeRail row={row} /> });
    for (const row of home.friends) all.push({ key: row.key, node: <FriendRail title={row.title} items={row.items} /> });
    return orderRows(all, home.order, home.hidden);
  }, [home, continueRows, myList, asks, done, me]);

  return (
    <main className="flex flex-col gap-8 pb-16 md:gap-10">
      {slides === undefined ? <HeroSkeleton /> : slides.length ? <Hero slides={slides} /> : <WelcomeHero />}

      {home?.coldStart && !dismissed && (
        <MakeItYours
          onRate={() => setRating(true)}
          onDismiss={() => {
            localStorage.setItem(dismissKey, "1");
            setDismissed(true);
          }}
        />
      )}
      <StarterSheet open={rating} onClose={() => setRating(false)} />

      {home === undefined ? (
        <RowsSkeleton />
      ) : (
        rows.map((r) => (
          <div key={r.key} className="rise-in">
            {r.node}
          </div>
        ))
      )}
      {home?.empty && (
        <p className="px-4 text-body text-fg-faint md:px-12">Couldn’t reach the catalogs just now. Their rows come back on their own.</p>
      )}
    </main>
  );
}
