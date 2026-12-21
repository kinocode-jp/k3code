import { BOT_MUSHROOM_OUTLINE_PATHS } from "@t3tools/shared/botCharacters";
import type { Icon, IconProps } from "@tabler/icons-react-native/types";
import { forwardRef } from "react";
import Svg, { Circle, Path } from "react-native-svg";

/** Monochrome mushroom outline icon used wherever the generic Bot symbol appears on Mobile. */
export const BotMushroomSymbol: Icon = forwardRef<Svg, IconProps>(function BotMushroomSymbol(
  { color = "currentColor", size = 24, strokeWidth = 2, style, testID, accessibilityLabel },
  ref,
) {
  const numericSize = typeof size === "number" ? size : Number(size) || 24;
  return (
    <Svg
      ref={ref}
      width={numericSize}
      height={numericSize}
      viewBox="0 0 24 24"
      fill="none"
      style={style}
      testID={testID}
      accessibilityLabel={accessibilityLabel}
    >
      <Path
        d={BOT_MUSHROOM_OUTLINE_PATHS.stem}
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d={BOT_MUSHROOM_OUTLINE_PATHS.cap}
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Circle
        cx={BOT_MUSHROOM_OUTLINE_PATHS.eyeCx}
        cy={BOT_MUSHROOM_OUTLINE_PATHS.eyeCy}
        r={BOT_MUSHROOM_OUTLINE_PATHS.eyeR}
        fill={color}
      />
    </Svg>
  );
});
