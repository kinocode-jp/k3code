import {
  type ProjectBotBodyColor,
  type ProjectHexColor,
  type ProjectIconColor,
} from "@t3tools/contracts";
import {
  BOT_MUSHROOM_PATHS,
  resolveBotMushroomColors,
  type BotCharacterSpec,
} from "@t3tools/shared/botCharacters";
import Svg, { Circle, Path } from "react-native-svg";

export function MobileBotCharacterSvg(props: {
  readonly character: BotCharacterSpec;
  readonly color: ProjectIconColor;
  readonly eyeColor?: ProjectHexColor | null | undefined;
  readonly bodyColor?: ProjectBotBodyColor | null | undefined;
  readonly size: number;
}) {
  const colors = resolveBotMushroomColors(props.color, props.bodyColor, props.eyeColor);
  return (
    <Svg width={props.size} height={props.size} viewBox="0 0 32 32" fill="none">
      <Path d={BOT_MUSHROOM_PATHS.stem} fill={colors.stem} />
      <Path d={BOT_MUSHROOM_PATHS.cap} fill={colors.cap} />
      <Circle
        cx={16}
        cy={13.6}
        r={4}
        fill={colors.eye}
        stroke={colors.eyeStroke ?? undefined}
        strokeWidth={colors.eyeStroke ? 1.25 : undefined}
      />
    </Svg>
  );
}
