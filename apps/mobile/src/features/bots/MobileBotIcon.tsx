import {
  botDefaultIcon,
  type BotId,
  type EnvironmentId,
  type ProjectIconColor,
  type ProjectId,
} from "@t3tools/contracts";
import {
  BOT_CHARACTER_PALETTES,
  BOT_CHARACTERS,
  getBotCharacter,
  type BotCharacterSpec,
} from "@t3tools/shared/botCharacters";
import Svg, { Circle, Path, Rect } from "react-native-svg";

import { ProjectFavicon } from "../../components/ProjectFavicon";
import { useProjects } from "../../state/entities";

export const MOBILE_BOT_COLOR_HEX: Record<ProjectIconColor, string> = Object.fromEntries(
  Object.entries(BOT_CHARACTER_PALETTES).map(([color, palette]) => [color, palette.body]),
) as Record<ProjectIconColor, string>;

function botShapeKey(shape: BotCharacterSpec["shapes"][number]): string {
  if (shape.kind === "rect") {
    return `r:${shape.x}:${shape.y}:${shape.width}:${shape.height}:${shape.tone}`;
  }
  if (shape.kind === "circle") {
    return `c:${shape.cx}:${shape.cy}:${shape.r}:${shape.tone}`;
  }
  return `p:${shape.d}:${shape.tone}`;
}

export function MobileBotCharacterSvg(props: {
  readonly character: BotCharacterSpec;
  readonly color: ProjectIconColor;
  readonly size: number;
}) {
  const palette = BOT_CHARACTER_PALETTES[props.color];
  return (
    <Svg width={props.size} height={props.size} viewBox="0 0 32 32" fill="none">
      {props.character.shapes.map((shape) => {
        const key = botShapeKey(shape);
        const fill = palette[shape.tone];
        if (shape.kind === "rect") {
          return (
            <Rect
              key={key}
              x={shape.x}
              y={shape.y}
              width={shape.width}
              height={shape.height}
              rx={shape.rx}
              fill={fill}
            />
          );
        }
        if (shape.kind === "circle") {
          return <Circle key={key} cx={shape.cx} cy={shape.cy} r={shape.r} fill={fill} />;
        }
        return shape.strokeOnly ? (
          <Path
            key={key}
            d={shape.d}
            stroke={fill}
            strokeWidth={shape.strokeWidth ?? 2}
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
        ) : (
          <Path key={key} d={shape.d} fill={fill} />
        );
      })}
    </Svg>
  );
}

export function MobileBotPresetGlyph(props: {
  readonly name: string;
  readonly color: ProjectIconColor;
  readonly size: number;
}) {
  const character = getBotCharacter(props.name) ?? BOT_CHARACTERS[0]!;
  return <MobileBotCharacterSvg character={character} color={props.color} size={props.size} />;
}

export function MobileBotIcon(props: {
  readonly botId: BotId;
  readonly size: number;
  readonly environmentId?: EnvironmentId | null;
  readonly projectId?: ProjectId | null;
  readonly botName?: string;
}) {
  const projects = useProjects();
  const project =
    props.environmentId != null && props.projectId != null
      ? (projects.find(
          (candidate) =>
            candidate.environmentId === props.environmentId && candidate.id === props.projectId,
        ) ?? null)
      : null;

  if (project !== null && project.projectIcon?.kind === "lucide") {
    const character = getBotCharacter(project.projectIcon.name);
    if (character !== null) {
      return (
        <MobileBotCharacterSvg
          character={character}
          color={project.projectIcon.color}
          size={props.size}
        />
      );
    }
  }

  if (
    project !== null &&
    props.environmentId != null &&
    (project.projectIcon != null || project.faviconPath != null)
  ) {
    return (
      <ProjectFavicon
        environmentId={props.environmentId}
        projectTitle={props.botName ?? project.title}
        workspaceRoot={project.workspaceRoot}
        faviconPath={project.faviconPath}
        projectIcon={project.projectIcon}
        size={props.size}
      />
    );
  }

  const preset = botDefaultIcon(props.botId);
  return <MobileBotPresetGlyph name={preset.name} color={preset.color} size={props.size} />;
}
