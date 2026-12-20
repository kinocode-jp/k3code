import { GUEST_RENDER_ROUTE, GUEST_SHARE_PARAM } from "@t3tools/contracts";
import {
  type HtmlRenderReference,
  HTML_RENDER_COLUMN_WIDTH,
  HTML_RENDER_CONTAIN_SCROLL_FRAGMENT,
  htmlRenderFrameHeight,
  htmlRenderHeightFollower,
  htmlRenderResult,
  htmlRenderThemeFragment,
  htmlRenderThemeMessage,
  readHtmlRenderContentHeight,
  readHtmlRenderLinkRequest,
} from "@t3tools/shared/htmlRender";
import { T } from "gt-react";
import { use, useEffect, useLayoutEffect, useRef, useState } from "react";

import { useHtmlRenderTheme } from "~/hooks/useHtmlRenderTheme";
import { observeResize } from "~/lib/observeResize";
import { Button } from "../ui/button";
import { type GuestTransport, GuestTransportContext } from "./guestTransport";

const renderPath = (shareId: string, itemId: string) =>
  `${GUEST_RENDER_ROUTE}?${GUEST_SHARE_PARAM}=${encodeURIComponent(shareId)}&item=${encodeURIComponent(itemId)}`;

interface GuestHtmlRenderProps {
  readonly itemId: string;
  readonly reference: HtmlRenderReference;
  readonly shareId: string;
}

/**
 * K3 Relay のリンクでは描画しない。`blob:` の文書はゲストのページの CSP（`script-src 'self'`）を
 * 受け継ぐので、中のスクリプトが動かない。鍵を持つページの CSP は緩めず、ソースを見せる。
 */
export function GuestHtmlRender(props: GuestHtmlRenderProps) {
  const transport = use(GuestTransportContext);
  return transport.rendersHtml ? (
    <GuestHtmlFrame {...props} />
  ) : (
    <GuestHtmlSource {...props} transport={transport} />
  );
}

const UNSAFE_FILE_NAME_CHARACTERS = /[\\/:*?"<>|\p{Cc}]/gu;

function GuestHtmlSource({
  itemId,
  reference,
  shareId,
  transport,
}: GuestHtmlRenderProps & { readonly transport: GuestTransport }) {
  const [source, setSource] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the render's HTML through the guest transport and drops a read that finished after cleanup
  useEffect(() => {
    let live = true;
    void transport
      .fetch(renderPath(shareId, itemId))
      .then((response) => {
        if (!response.ok) throw new Error(`The render request failed with ${response.status}.`);
        return response.text();
      })
      .then(
        (text) => {
          if (live) setSource(text);
        },
        () => {
          if (live) setFailed(true);
        },
      );
    return () => {
      live = false;
    };
  }, [itemId, shareId, transport]);
  const fileName = `${reference.title.replace(UNSAFE_FILE_NAME_CHARACTERS, "_").trim() || "render"}.html`;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground text-xs">
          <T>
            HTML previews are not available through this link. You can read the source or save it.
          </T>
        </p>
        <Button
          size="xs"
          variant="outline"
          onClick={() => transport.openAsset(renderPath(shareId, itemId), fileName)}
        >
          <T>Save as file</T>
        </Button>
      </div>
      {failed ? (
        <p role="alert" className="text-destructive text-xs">
          <T>Could not load the HTML source.</T>
        </p>
      ) : (
        <pre
          aria-label={reference.title}
          className="max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted p-2 font-mono text-xs"
        >
          {source ?? "…"}
        </pre>
      )}
    </div>
  );
}

/**
 * A visual the agent published, as the guest sees it. The server sends it with a sandbox CSP and
 * the frame is sandboxed too, so the page runs scripts in an opaque origin. It can size itself
 * and ask to open a web link; it cannot reach the guest's session.
 */
function GuestHtmlFrame({ itemId, reference, shareId }: GuestHtmlRenderProps) {
  const theme = useHtmlRenderTheme();
  const boxRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [width, setWidth] = useState(HTML_RENDER_COLUMN_WIDTH);
  const [contentHeight, setContentHeight] = useState<number>();
  // The theme rides in the fragment for the first paint; later changes are posted. The page sits
  // inline among the shared messages, so its scrollIntoView calls are contained.
  const [src] = useState(
    () =>
      `${renderPath(shareId, itemId)}${htmlRenderThemeFragment(theme)}${HTML_RENDER_CONTAIN_SCROLL_FRAGMENT}`,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the frame box and follows its width with a ResizeObserver before paint
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    setWidth(box.clientWidth);
    return observeResize(box, ([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- posts theme changes to the iframe's window
  useEffect(() => {
    frameRef.current?.contentWindow?.postMessage(htmlRenderThemeMessage(theme), "*");
  }, [theme]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window message listener for the iframe's height reports and link requests
  useEffect(() => {
    const followHeight = htmlRenderHeightFollower();
    const onMessage = (event: MessageEvent) => {
      const frame = frameRef.current;
      if (frame === null || event.source !== frame.contentWindow) return;
      const height = readHtmlRenderContentHeight(event.data);
      if (height !== undefined) {
        setContentHeight(followHeight(height, event.timeStamp));
        return;
      }
      // Only while the reader is using this frame, so a page cannot open links on its own.
      const link = readHtmlRenderLinkRequest(event.data);
      if (
        link === undefined ||
        document.activeElement !== frame ||
        navigator.userActivation?.isActive === false
      ) {
        return;
      }
      window.open(link.url, "_blank", "noopener,noreferrer");
      frame.contentWindow?.postMessage(htmlRenderResult(link.id), "*");
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  return (
    <div
      ref={boxRef}
      style={{
        height: htmlRenderFrameHeight(reference, width, contentHeight),
      }}
    >
      <iframe
        ref={frameRef}
        src={src}
        title={reference.title}
        sandbox="allow-scripts allow-forms allow-popups allow-downloads"
        className="block size-full rounded-lg border border-border"
      />
    </div>
  );
}
