import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../../convex/_generated/api";
import { useAuthed } from "../../data/session";
import { Avatar, cx } from "../../ui/ui";

type Friend = FunctionReturnType<typeof api.ratings.friends>[number];

/** One profile's score for the whole title, as a line of text: the avatar is decoration. */
export function FriendScore({ friend, className }: { friend: Friend; className?: string }) {
  return <p className={cx("flex items-center gap-2", className)}>
    <Avatar name={friend.name} hue={friend.hue} size={20} />
    <span className="min-w-0">{friend.rating === null ? `${friend.name} hasn’t rated it yet` : `${friend.name} rated it ${friend.rating}/10`}</span>
  </p>;
}

/** The title page shows only the scores there are: an empty line for each title nobody else scored would be noise. */
export function FriendScores({ id }: { id: string }) {
  const { token } = useAuthed();
  const friends = useQuery(api.ratings.friends, { token, id });
  return friends?.filter((f) => f.rating !== null).map((f) => <FriendScore key={f._id} friend={f} className="text-body text-fg-muted" />);
}
