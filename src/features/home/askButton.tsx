// What a "For you and…" card offers besides opening its title: ask, say you're in, or watch it now that you both are.
import { useState } from "react";
import { HandPointingIcon, PlayIcon } from "@phosphor-icons/react";
import { useSetAsk } from "../../data/asks";
import { track } from "../../data/telemetry";
import { HoverFilm } from "../../ui/film";
import { toast } from "../../ui/toast";
import { cx, IconButton, Spinner } from "../../ui/ui";
import { useParty } from "../party";
import { useStartParty, useSuggest, useTitleTarget } from "../play";
import type { AskState } from "./asks";
import type { Person, RowItem } from "./Home";

// 36px on the card, 44px under a finger.
const SIZE = "relative h-9! after:absolute after:-inset-1";

export function AskButton({ item, friend, state }: { item: RowItem; friend: Person; state: AskState }) {
  const setAsk = useSetAsk();
  if (state === "waitingForThem") return null;
  if (state === "both") return <WatchTogether item={item} friend={friend} />;
  const them = state === "waitingForYou";
  const press = () => void setAsk(item, [{ ...friend, them }], "in", "row");
  return them ? (
    <button
      type="button"
      aria-label={`I’m in for ${item.name}`}
      onClick={press}
      className={cx("press fill-scrim inline-flex shrink-0 items-center rounded-full bg-black/60 px-3.5 text-body font-semibold text-fg hover:bg-black/75", SIZE)}
    >
      <HoverFilm shownOnTouch />
      I’m in
    </button>
  ) : (
    <IconButton label={`Ask ${friend.name} to watch ${item.name}`} tone="scrim" shownOnTouch size="sm" onClick={press} className={cx("w-9!", SIZE)}>
      <HandPointingIcon weight="fill" />
    </IconButton>
  );
}

/** Play, for the two of you: a party with the friend invited, or on the table of the party you're picking in. */
function WatchTogether({ item, friend }: { item: RowItem; friend: Person }) {
  const party = useParty();
  const start = useStartParty();
  const suggest = useSuggest();
  const target = useTitleTarget();
  const [busy, setBusy] = useState(false);
  // A party that's watching something isn't interrupted from here.
  if (party && party.status !== "idle") return null;
  const watch = async () => {
    setBusy(true);
    try {
      const { media, startAt } = await target(item.type, item.id);
      if (party) await suggest(media);
      else if (!(await start([friend._id], media, startAt))) return;
      track("ask_started");
    } catch {
      toast.error("Couldn't load that title. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <IconButton
      label={`Watch ${item.name} with ${friend.name}`}
      size="sm"
      disabled={busy}
      onClick={() => void watch()}
      className={cx("w-9! fill-primary bg-accent text-on-accent hover:bg-accent-hover!", SIZE)}
    >
      {busy ? <Spinner /> : <PlayIcon weight="fill" className="translate-x-px" />}
    </IconButton>
  );
}
