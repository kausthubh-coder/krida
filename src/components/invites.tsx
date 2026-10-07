import { useEffect, useRef } from "react";
import { useMutation, useQuery } from "convex/react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { useAuthed } from "../lib/session";
import { playInvite } from "../lib/sound";
import { episodeLabel } from "../lib/format";
import { Avatar, Button } from "./ui";
import { PopcornIcon } from "@phosphor-icons/react";
import { Art } from "./artwork";

/**
 * Invites come from somewhere else, so they are one of the few things that earn a toast. It stays
 * until answered or expired (10 minutes), and a quiet chime plays if sounds are on.
 */
export function InviteListener() {
  const { token } = useAuthed();
  const invites = useQuery(api.invites.mine, { token });
  const respond = useMutation(api.invites.respond);
  const navigate = useNavigate();
  const shown = useRef(new Set<string>());

  useEffect(() => {
    if (!invites) return;
    const live = new Set(invites.map((i) => i._id as string));
    // Dismiss toasts for invites that were answered elsewhere or expired.
    for (const id of shown.current) {
      if (!live.has(id)) {
        toast.dismiss(id);
        shown.current.delete(id);
      }
    }
    for (const invite of invites) {
      if (shown.current.has(invite._id)) continue;
      shown.current.add(invite._id);
      playInvite();
      const media = invite.media;
      const what = !media
        ? "Nothing picked yet, choose together"
        : media.episodeTitle
          ? `${media.name} · ${episodeLabel(media.season, media.episode)}`
          : media.name;
      const join = async (inviteId: Id<"invites">, roomId: Id<"rooms">) => {
        toast.dismiss(inviteId);
        await respond({ token, inviteId, accept: true }).catch(() => {});
        navigate(`/watch/${roomId}`);
      };
      toast.custom(
        () => (
          <div className="flex w-[min(380px,calc(100vw-32px))] gap-3 rounded-card bg-overlay p-3 shadow-overlay">
            {media ? (
              <Art
                src={media.poster}
                alt=""
                fallbackTitle={media.name}
                className="aspect-2/3 w-14 shrink-0 rounded-[8px] img-outline"
              />
            ) : (
              <span className="grid aspect-2/3 w-14 shrink-0 place-items-center rounded-[8px] bg-white/6 text-[24px] text-accent">
                <PopcornIcon weight="fill" />
              </span>
            )}
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex items-center gap-2">
                <Avatar name={invite.from.name} hue={invite.from.hue} size={20} />
                <p className="truncate text-body font-medium text-fg">{invite.from.name} invited you to a party</p>
              </div>
              <p className="truncate text-body text-fg-muted" title={what}>
                {what}
              </p>
              <div className="mt-2 flex gap-2">
                <Button variant="primary" className="h-8 px-3" onClick={() => join(invite._id, invite.roomId)}>
                  Join
                </Button>
                <Button
                  variant="ghost"
                  className="h-8 px-3"
                  onClick={() => {
                    toast.dismiss(invite._id);
                    void respond({ token, inviteId: invite._id, accept: false });
                  }}
                >
                  Not now
                </Button>
              </div>
            </div>
          </div>
        ),
        // Stays until answered, or until the invite expires (it can't be accepted after that).
        { id: invite._id, duration: Math.max(1000, invite.expiresAt - Date.now()) },
      );
    }
  }, [invites, navigate, respond, token]);

  return null;
}
