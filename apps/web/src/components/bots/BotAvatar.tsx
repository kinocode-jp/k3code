import {
  BirdIcon,
  BotIcon,
  BugIcon,
  CatIcon,
  DogIcon,
  FishIcon,
  GhostIcon,
  PandaIcon,
  RabbitIcon,
  SnailIcon,
  SquirrelIcon,
  TurtleIcon,
} from "lucide-react";
import {
  botAvatarIndex,
  type Bot,
  type EnvironmentId,
  type ProjectIconColor,
} from "@t3tools/contracts";

import { cn } from "~/lib/utils";
import { projectIconColorClassName } from "~/projectIconColors";
import { useProjects } from "~/state/entities";
import { ProjectFavicon } from "../ProjectFavicon";

const BOT_AVATAR_VARIANTS: ReadonlyArray<{
  readonly icon: typeof BotIcon;
  readonly color: ProjectIconColor;
}> = [
  { icon: BotIcon, color: "sky" },
  { icon: CatIcon, color: "violet" },
  { icon: DogIcon, color: "emerald" },
  { icon: BirdIcon, color: "orange" },
  { icon: RabbitIcon, color: "cyan" },
  { icon: SquirrelIcon, color: "rose" },
  { icon: TurtleIcon, color: "indigo" },
  { icon: FishIcon, color: "amber" },
  { icon: GhostIcon, color: "teal" },
  { icon: BugIcon, color: "pink" },
  { icon: SnailIcon, color: "green" },
  { icon: PandaIcon, color: "blue" },
];

/**
 * A bot's face is its project's custom icon when configured, and otherwise a deterministic
 * icon and color derived from the bot's id so neighbouring bots are easy to tell apart.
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
  if (project !== undefined && (project.projectIcon != null || project.faviconPath != null)) {
    return <ProjectFavicon project={project} className={props.className} fallbackIcon={BotIcon} />;
  }
  const variant =
    BOT_AVATAR_VARIANTS[botAvatarIndex(props.bot.id, BOT_AVATAR_VARIANTS.length)] ??
    BOT_AVATAR_VARIANTS[0]!;
  const Icon = variant.icon;
  return (
    <Icon className={cn(projectIconColorClassName(variant.color), props.className)} aria-hidden />
  );
}
