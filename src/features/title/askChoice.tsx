import { HandPointingIcon } from "@phosphor-icons/react";
import { useAsks, useSetAsk } from "../../data/asks";
import { Button } from "../../ui/ui";
import { useOpenStartParty } from "../party";
import { useTitleTarget } from "../play";
import type { StatusItem } from "./watchStatus";

/**
 * What to do about watching a title with a friend another night, by name: ask, take it back, or turn theirs down.
 * Null with nobody to ask. With several friends, asking opens the sheet that picks between them.
 */
export function useAskChoice(item: StatusItem): { label: string; onSelect: () => Promise<void> } | null {
  const asks = useAsks();
  const setAsk = useSetAsk();
  const openStartParty = useOpenStartParty();
  const target = useTitleTarget();
  if (!asks?.length) return null;
  const friends = asks.map(({ friend, titles }) => {
    const title = titles.find((t) => t.id === item.id);
    return { ...friend, me: title?.me ?? null, them: title?.them ?? false };
  });
  const asked = friends.filter((f) => f.me === "in");
  if (asked.length) return { label: "Take back the ask", onSelect: () => setAsk(item, asked, "clear", "menu") };
  const waiting = friends.filter((f) => f.them && f.me === null);
  if (waiting.length) return { label: "Not now", onSelect: () => setAsk(item, waiting, "no", "menu") };
  if (friends.length === 1) return { label: `Ask ${friends[0].name} to watch this`, onSelect: () => setAsk(item, friends, "in", "menu") };
  return {
    label: "Ask a friend to watch this",
    onSelect: async () => {
      const { media, startAt } = await target(item.type, item.id);
      openStartParty(media, startAt);
    },
  };
}

/** The same choice in a long press's peek, touch's card menu. */
export function AskChoice({ item }: { item: StatusItem }) {
  const choice = useAskChoice(item);
  return choice && <Button icon={<HandPointingIcon />} onClick={() => void choice.onSelect()}>{choice.label}</Button>;
}
