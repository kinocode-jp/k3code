import { BotIcon } from "lucide-react";
import type { Bot, EnvironmentId } from "@t3tools/contracts";

import { useProjects } from "~/state/entities";
import { ProjectFavicon } from "../ProjectFavicon";

/**
 * A bot's face is its project's icon, so the picture chosen for the project under Settings is the
 * one the bot wears everywhere, and a bot nobody has dressed still tells itself from its
 * neighbours by its monogram.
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
  if (project === undefined) return <BotIcon className={props.className} aria-hidden />;
  return <ProjectFavicon project={project} className={props.className} fallbackIcon={BotIcon} />;
}
