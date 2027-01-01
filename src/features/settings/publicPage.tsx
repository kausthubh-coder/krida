// Settings → Privacy: the page anyone with the link can open.
import { useMutation } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { useAuthed } from "../../data/session";
import { Button, ButtonLink } from "../../ui/ui";
import { toast } from "../../ui/toast";
import { errorMessage } from "../play";
import { copyProfileLink, profileLink } from "../profile";
import { inputClass } from "../../ui/field";
import { Switch } from "./settingsParts";

export function PublicPage() {
  const { token, me } = useAuthed();
  const setPublic = useMutation(api.publicProfiles.setPublic).withOptimisticUpdate((store, { on }) => {
    const now = store.getQuery(api.profiles.me, { token });
    // The first time, the server picks the link; until it answers the switch is on with no link under it.
    if (now) store.setQuery(api.profiles.me, { token }, { ...now, handle: on ? (now.handle ?? "") : undefined });
  });
  return (
    <div className="flex flex-col gap-3">
      <Switch
        label="Public profile"
        hint="Anyone with the link can see what you’ve watched and how you scored it. What you play in private mode stays off it."
        checked={me.handle !== undefined}
        onChange={(on) => void setPublic({ token, on }).catch((e) => toast.error(errorMessage(e, "Couldn’t change your public profile. Try again.")))}
      />
      {me.handle && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            aria-label="Link to your public profile"
            readOnly
            value={profileLink(me.handle)}
            onFocus={(e) => e.target.select()}
            className={`${inputClass} min-w-0 flex-1 basis-64`}
          />
          <Button onClick={() => void copyProfileLink(me.handle!)}>Copy link</Button>
          <ButtonLink to={`/u/${me.handle}`} variant="ghost">View profile</ButtonLink>
        </div>
      )}
    </div>
  );
}
