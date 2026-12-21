import { BOT_MUSHROOM_OUTLINE_PATHS } from "@t3tools/shared/botCharacters";
import type { SVGProps } from "react";

import { cn } from "~/lib/utils";

/** Monochrome mushroom outline icon used wherever the generic Bot icon appears in Web UI. */
export function BotGlyphIcon({ className, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn("size-4 shrink-0", className)}
      {...props}
    >
      <path d={BOT_MUSHROOM_OUTLINE_PATHS.stem} />
      <path d={BOT_MUSHROOM_OUTLINE_PATHS.cap} />
      <circle
        cx={BOT_MUSHROOM_OUTLINE_PATHS.eyeCx}
        cy={BOT_MUSHROOM_OUTLINE_PATHS.eyeCy}
        r={BOT_MUSHROOM_OUTLINE_PATHS.eyeR}
        fill="currentColor"
        stroke="none"
      />
    </svg>
  );
}
