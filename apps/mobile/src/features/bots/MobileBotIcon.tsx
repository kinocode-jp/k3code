import {
  botDefaultIcon,
  type BotId,
  type EnvironmentId,
  type ProjectBotBodyColor,
  type ProjectHexColor,
  type ProjectIconColor,
  type ProjectId,
} from "@t3tools/contracts";
import {
  BOT_BODY_PALETTES,
  BOT_CHARACTER_PALETTES,
  BOT_CHARACTERS,
  BOT_EYE_BLACK,
  BOT_EYE_WHITE,
  BOT_MUSHROOM_SHADE,
  getBotCharacter,
} from "@t3tools/shared/botCharacters";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import { useProjects } from "../../state/entities";
import { MobileBotCharacterSvg } from "./MobileBotCharacterSvg";

export const MOBILE_BOT_COLOR_HEX: Record<ProjectIconColor, string> = Object.fromEntries(
  Object.entries(BOT_CHARACTER_PALETTES).map(([color, palette]) => [color, palette.body]),
) as Record<ProjectIconColor, string>;

export const MOBILE_BOT_BODY_COLOR_HEX: Record<ProjectIconColor, string> = Object.fromEntries(
  Object.entries(BOT_BODY_PALETTES).map(([color, shade]) => [color, shade.cap]),
) as Record<ProjectIconColor, string>;

export const MOBILE_BOT_DEFAULT_BODY_HEX = BOT_MUSHROOM_SHADE.cap;
export const MOBILE_BOT_EYE_WHITE_HEX = BOT_EYE_WHITE;
export const MOBILE_BOT_EYE_BLACK_HEX = BOT_EYE_BLACK;

export function MobileBotPresetGlyph(props: {
  readonly name: string;
  readonly color: ProjectIconColor;
  readonly eyeColor?: ProjectHexColor | null | undefined;
  readonly bodyColor?: ProjectBotBodyColor | null | undefined;
  readonly size: number;
}) {
  const character = getBotCharacter(props.name) ?? BOT_CHARACTERS[0]!;
  return (
    <MobileBotCharacterSvg
      character={character}
      color={props.color}
      eyeColor={props.eyeColor}
      bodyColor={props.bodyColor}
      size={props.size}
    />
  );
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
          eyeColor={project.projectIcon.eyeColor}
          bodyColor={project.projectIcon.bodyColor}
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
