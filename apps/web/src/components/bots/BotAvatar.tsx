import {
  botDefaultIcon,
  type Bot,
  type EnvironmentId,
  type ProjectBotBodyColor,
  type ProjectHexColor,
  type ProjectIconColor,
  type ProjectIconOverride,
} from "@t3tools/contracts";
import {
  BOT_MUSHROOM_PATHS,
  getBotCharacter,
  resolveBotMushroomColors,
  type BotCharacterSpec,
} from "@t3tools/shared/botCharacters";
import { createElement } from "react";

import { lucideIconByName } from "~/lib/lucideIconByName";
import { cn } from "~/lib/utils";
import { projectIconColorClassName } from "~/projectIconColors";
import { useProjects } from "~/state/entities";
import { ProjectFavicon } from "../ProjectFavicon";
import { ProjectMonogram } from "../ProjectMonogram";
import { BotGlyphIcon } from "./BotGlyphIcon";

export function BotCharacterSvg(props: {
  readonly character: BotCharacterSpec;
  readonly color: ProjectIconColor;
  readonly eyeColor?: ProjectHexColor | null | undefined;
  readonly bodyColor?: ProjectBotBodyColor | null | undefined;
  readonly className?: string | undefined;
}) {
  const colors = resolveBotMushroomColors(props.color, props.bodyColor, props.eyeColor);
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={cn("size-4 shrink-0", props.className)}
    >
      <path d={BOT_MUSHROOM_PATHS.stem} fill={colors.stem} />
      <path d={BOT_MUSHROOM_PATHS.cap} fill={colors.cap} />
      <circle
        cx="16"
        cy="13.6"
        r="4"
        fill={colors.eye}
        stroke={colors.eyeStroke ?? undefined}
        strokeWidth={colors.eyeStroke ? "1.25" : undefined}
      />
    </svg>
  );
}

export function BotPresetGlyph(props: {
  readonly name: string;
  readonly color?: ProjectIconColor | undefined;
  readonly eyeColor?: ProjectHexColor | null | undefined;
  readonly bodyColor?: ProjectBotBodyColor | null | undefined;
  readonly className?: string | undefined;
}) {
  const character = getBotCharacter(props.name);
  if (character !== null) {
    return (
      <BotCharacterSvg
        character={character}
        color={props.color ?? character.defaultColor}
        eyeColor={props.eyeColor}
        bodyColor={props.bodyColor}
        className={props.className}
      />
    );
  }
  const Icon = lucideIconByName(props.name) ?? BotGlyphIcon;
  return createElement(Icon, {
    className: cn(
      props.color ? projectIconColorClassName(props.color) : undefined,
      props.className,
    ),
    "aria-hidden": true,
  });
}

export type BotDraftIcon =
  | { readonly kind: "override"; readonly icon: ProjectIconOverride }
  | {
      readonly kind: "upload";
      readonly filename: string;
      readonly contentBase64: string;
      readonly previewUrl: string;
    };

export function BotDraftAvatarPreview(props: {
  readonly draft: BotDraftIcon | null;
  readonly fallbackBotId?: string | undefined;
  readonly className?: string;
}) {
  const { draft } = props;
  if (draft?.kind === "upload") {
    return (
      <img
        src={draft.previewUrl}
        alt=""
        aria-hidden
        className={cn("rounded-sm object-cover", props.className)}
      />
    );
  }
  if (draft?.kind === "override") {
    const icon = draft.icon;
    if (icon.kind === "emoji") {
      return (
        <span
          aria-hidden
          className={cn("inline-flex items-center justify-center leading-none", props.className)}
        >
          {icon.emoji}
        </span>
      );
    }
    if (icon.kind === "monogram") {
      return <ProjectMonogram text={icon.text} color={icon.color} className={props.className} />;
    }
    return (
      <BotPresetGlyph
        name={icon.name}
        color={icon.color}
        eyeColor={icon.eyeColor}
        bodyColor={icon.bodyColor}
        className={props.className}
      />
    );
  }
  const preset = botDefaultIcon(props.fallbackBotId ?? "bot");
  return <BotPresetGlyph name={preset.name} color={preset.color} className={props.className} />;
}

/**
 * A bot's face is its custom character/icon or uploaded image when configured, and otherwise
 * a deterministic original bot mascot character derived from the bot's id.
 */
export function BotAvatar(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly className?: string;
}) {
  const project = useProjects().find(
    (candidate) =>
      candidate.environmentId === props.environmentId && candidate.id === props.bot.projectId,
  );
  if (project?.projectIcon?.kind === "lucide") {
    const character = getBotCharacter(project.projectIcon.name);
    if (character !== null) {
      return (
        <BotCharacterSvg
          character={character}
          color={project.projectIcon.color}
          eyeColor={project.projectIcon.eyeColor}
          bodyColor={project.projectIcon.bodyColor}
          className={props.className}
        />
      );
    }
  }
  if (project !== undefined && (project.projectIcon != null || project.faviconPath != null)) {
    return (
      <ProjectFavicon project={project} className={props.className} fallbackIcon={BotGlyphIcon} />
    );
  }
  const preset = botDefaultIcon(props.bot.id);
  return <BotPresetGlyph name={preset.name} color={preset.color} className={props.className} />;
}
