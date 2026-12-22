import { useId, useState } from "react";
import {
  K3_AGENT_ICON_URL,
  resolveOfficialAcpRegistryIconUrl,
  officialAcpRegistryIconUrlForAgentId,
} from "@t3tools/contracts";

import { cn } from "../../lib/utils";
import { ACPRegistryIcon } from "../Icons";

export { officialAcpRegistryIconUrlForAgentId, resolveOfficialAcpRegistryIconUrl };

// 公式の CDN は CORS ヘッダーを返さないので fetch() は必ず失敗し、コンソールにエラーを残すだけだった。
// 許可済みの URL を <img> で直接読み、キャッシュはブラウザーに任せる。

export function AcpRegistryAgentIcon({
  icon,
  className,
  fallbackClassName,
}: {
  readonly icon: string | null;
  readonly className?: string;
  readonly fallbackClassName?: string;
}) {
  const colorFilterId = useId();
  const source = resolveOfficialAcpRegistryIconUrl(icon);
  const [image, setImage] = useState<{
    readonly source: string;
    readonly status: "loaded" | "failed";
  } | null>(null);
  const status = source !== null && image?.source === source ? image.status : "loading";

  return (
    <span
      aria-hidden
      className={cn(
        "relative flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground",
        className,
      )}
    >
      {/* Recolor alpha because external images cannot inherit currentColor; local SVG filters work despite
       * CDN mask CORS restrictions. */}
      <svg aria-hidden className="pointer-events-none absolute size-0" focusable="false">
        <defs>
          <filter id={colorFilterId} colorInterpolationFilters="sRGB">
            <feFlood floodColor="currentColor" />
            <feComposite in2="SourceAlpha" operator="in" />
          </filter>
        </defs>
      </svg>
      {status !== "loaded" ? (
        <ACPRegistryIcon
          className={cn("size-4", fallbackClassName)}
          data-slot="acp-icon-fallback"
        />
      ) : null}
      {source !== null && status !== "failed" ? (
        <img
          alt=""
          className={cn(
            "size-full object-contain",
            status !== "loaded" && "invisible absolute inset-0",
          )}
          // キノコ君は色つきのまま出す。ほかの公式アイコンは文字色に合わせる。
          style={source === K3_AGENT_ICON_URL ? undefined : { filter: `url(#${colorFilterId})` }}
          decoding="async"
          referrerPolicy="no-referrer"
          src={source}
          onError={() => setImage({ source, status: "failed" })}
          onLoad={() => setImage({ source, status: "loaded" })}
        />
      ) : null}
    </span>
  );
}
