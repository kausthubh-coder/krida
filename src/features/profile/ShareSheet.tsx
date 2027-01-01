import { useEffect, useState } from "react";
import { DownloadSimpleIcon, LinkIcon, ShareIcon } from "@phosphor-icons/react";
import { useMedia } from "../../ui/media";
import { Sheet } from "../../ui/sheet";
import { toast } from "../../ui/toast";
import { Button } from "../../ui/ui";
import { copyProfileLink, profileLink } from "./link";
import { drawShareImage } from "./shareImage";

/** The picture of a profile and its link, to send on. The picture is drawn first, since a phone only opens its share menu on a fresh tap. */
export function ShareSheet({ handle, card, onClose }: {
  handle: string; card: Omit<Parameters<typeof drawShareImage>[0], "link">; onClose: () => void;
}) {
  const [image, setImage] = useState<{ file: File; url: string } | "failed">();
  useEffect(() => {
    let url: string | undefined;
    let live = true;
    drawShareImage({ ...card, link: profileLink(handle) }).then((blob) => {
      if (!live) return;
      url = URL.createObjectURL(blob);
      setImage({ file: new File([blob], `${handle}-krida.jpg`, { type: blob.type }), url });
    }, () => live && setImage("failed"));
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
    // Drawn once, from the page as it was when this opened.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const ready = image && image !== "failed" ? image : undefined;
  const files = ready && { files: [ready.file], url: profileLink(handle) };
  // A phone has its share menu to send a picture from; a computer keeps the file.
  const touch = useMedia("(pointer: coarse)");
  const sendable = touch && !!files && !!navigator.canShare?.(files);

  return (
    <Sheet open onClose={onClose} variant="center" title="Share profile">
      <div className="flex flex-col gap-4">
        {image !== "failed" && (
          <div className="mx-auto aspect-4/5 w-full max-w-72 overflow-hidden rounded-card img-outline">
            {ready ? <img src={ready.url} alt={`${card.name}’s profile as a picture`} className="size-full" /> : (
              <div className="skeleton size-full"><span role="status" className="sr-only">Drawing the picture…</span></div>
            )}
          </div>
        )}
        {image === "failed" && <p role="alert" className="text-body text-fg-muted">Couldn’t draw the picture. The link still works.</p>}
        <div className="grid grid-cols-2 gap-2">
          <Button icon={<LinkIcon />} onClick={() => void copyProfileLink(handle)}>Copy link</Button>
          {sendable && files ? (
            <Button variant="primary" icon={<ShareIcon />}
              // Closing the phone's menu without choosing rejects too; there's nothing to say about that.
              onClick={() => void navigator.share(files).catch((e: Error) => e.name !== "AbortError" && toast.error("Couldn’t share the picture."))}>
              Share picture
            </Button>
          ) : (
            <Button variant="primary" icon={<DownloadSimpleIcon />} disabled={!ready}
              onClick={() => { const a = document.createElement("a"); a.href = ready!.url; a.download = ready!.file.name; a.click(); }}>
              Save picture
            </Button>
          )}
        </div>
      </div>
    </Sheet>
  );
}
