import { toast } from "../../ui/toast";

export const profileLink = (handle: string) => `${location.origin}/u/${handle}`;

export async function copyProfileLink(handle: string) {
  try {
    await navigator.clipboard.writeText(profileLink(handle));
    toast("Profile link copied.");
  } catch {
    toast.error("Couldn’t copy the link. Select it in Settings → Privacy instead.");
  }
}
