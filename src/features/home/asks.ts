// The "For you and…" rows with both friends' answers laid over the picks.
import type { AskedTitle, Asks, Friend } from "../../data/asks";
import type { HomeRow, RowItem } from "./Home";

/** Where the two of you stand with a title you might watch together another night. */
export type AskState = "both" | "waitingForYou" | "waitingForThem" | "none";
export type AskCard = { item: RowItem; state: AskState };

export function askState({ me, them }: Pick<AskedTitle, "me" | "them">): AskState {
  if (me === "in") return them ? "both" : "waitingForThem";
  return me === null && them ? "waitingForYou" : "none";
}

const ORDER: AskState[] = ["both", "waitingForYou", "waitingForThem"];

/** A row's cards: what you're both in for, then what waits for you, then for them, then the usual picks. */
export function withAsks(items: RowItem[], titles: AskedTitle[], seen: (id: string) => boolean): AskCard[] {
  const picks = new Map(items.map((item) => [item.id, item]));
  const asked = titles.filter((t) => !seen(t.id)).sort((a, b) => b.at - a.at);
  const answered = new Set(titles.map((t) => t.id));
  return [
    ...ORDER.flatMap((state) => asked.filter((t) => askState(t) === state).map(({ id, type, name, poster, year }) =>
      ({ item: picks.get(id) ?? { id, type, name, poster, year, genres: [] }, state }))),
    ...items.filter((item) => !answered.has(item.id)).map((item) => ({ item, state: "none" as const })),
  ];
}

/** Home's rows with each friend's asks in "For you and…". A friend with asks and no picks yet gets a row for them. */
export function askRows(rows: HomeRow[], asks: Asks, me: Friend, seen: (id: string) => boolean): HomeRow[] {
  const isFor = (row: HomeRow, friend: Friend) => row.key.startsWith("together") && row.people?.[1]._id === friend._id;
  const out: HomeRow[] = rows.map((row) => {
    const ask = asks.find((a) => isFor(row, a.friend));
    return ask ? { ...row, cards: withAsks(row.items, ask.titles, seen) } : row;
  });
  for (const { friend, titles } of asks) {
    if (rows.some((row) => isFor(row, friend))) continue;
    const cards = withAsks([], titles, seen);
    out.push({
      // The plain key is the one saved row orders know.
      key: out.some((row) => row.key === "together") ? `together:${friend._id}` : "together",
      title: `For you and ${friend.name}`, style: "poster", people: [me, friend], items: cards.map((c) => c.item), cards,
    });
  }
  return out.filter((row) => row.cards?.length !== 0);
}
