import { useContext } from "react";
import { HandPointingIcon } from "@phosphor-icons/react";
import { useRate, useRating } from "../../data/mine";
import { CardPlace } from "../../ui/longPress";
import { Button } from "../../ui/ui";
import { useAskChoice } from "./askChoice";
import { RateMenu } from "./taste";
import { ListButton, StatusButton, type StatusItem } from "./watchStatus";
import { CardSuggest } from "../party";

export function CardActions({ item, undo }: { item: StatusItem; undo?: boolean }) {
  const rating = useRating(item.id);
  const rate = useRate();
  // In a long press's peek there's room to name each one, the way the title page does.
  const peek = useContext(CardPlace) === "peek";
  const onChange = (change: Parameters<typeof rate>[1]) => rate({ id: item.id, type: item.type, name: item.name, poster: item.poster }, change);
  if (peek)
    return <>
      <ListButton item={item} variant="secondary" />
      <RateMenu variant="secondary" item={item} value={rating ?? null} loading={rating === undefined} onChange={onChange} />
      <CardSuggest item={item} />
      <AskChoice item={item} />
    </>;
  return <>
    <CardSuggest item={item} />
    <StatusButton item={item} size="sm" undo={undo} />
    <RateMenu size="sm" align="end" item={item} value={rating ?? null} loading={rating === undefined} onChange={onChange} />
  </>;
}

/** The same choice in a long press's peek, touch's card menu. */
function AskChoice({ item }: { item: StatusItem }) {
  const choice = useAskChoice(item);
  return choice && <Button icon={<HandPointingIcon />} onClick={() => void choice.onSelect()}>{choice.label}</Button>;
}
