import { useGT } from "gt-react";
import { DownloadIcon, ExternalLinkIcon } from "lucide-react";
import { useState } from "react";

import { resolveExternalWebLinkHost } from "../chat/externalLinkContextMenu";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { downloadMedia, resolveProtocolRelativeMediaUrl } from "./mediaContent";

export function OpenMediaLink(props: {
  readonly originalUrl?: string | undefined;
  readonly src?: string | null | undefined;
  readonly fileName?: string | undefined;
  readonly className?: string | undefined;
}) {
  const gt = useGT();
  const [saving, setSaving] = useState(false);
  const originalUrl =
    resolveExternalWebLinkHost(props.originalUrl) !== null ? props.originalUrl : undefined;
  const source = originalUrl ?? props.src;
  if (!source) return null;
  const url = resolveProtocolRelativeMediaUrl(source);
  if (!URL.canParse(url)) return null;
  const { protocol, origin, pathname } = new URL(url);
  if (origin === window.location.origin && pathname.startsWith("/__k3_media__/")) {
    return (
      <Button
        size="sm"
        variant="secondary"
        className={props.className}
        disabled={saving}
        onClick={async () => {
          setSaving(true);
          try {
            await downloadMedia(url, props.fileName || "video");
          } catch {
            toastManager.add({ type: "error", title: gt`The media action failed.` });
          } finally {
            setSaving(false);
          }
        }}
      >
        <DownloadIcon />
        {gt`Download video`}
      </Button>
    );
  }
  if (protocol !== "http:" && protocol !== "https:" && protocol !== "blob:") return null;
  const isBlob = protocol === "blob:";
  return (
    <Button
      size="sm"
      variant="secondary"
      className={props.className}
      render={
        <a
          href={url}
          target={isBlob ? undefined : "_blank"}
          download={isBlob ? props.fileName || true : undefined}
          rel="noopener noreferrer"
        />
      }
    >
      {isBlob ? <DownloadIcon /> : <ExternalLinkIcon />}
      {originalUrl ? gt`Open original` : isBlob ? gt`Download video` : gt`Open in browser`}
    </Button>
  );
}
