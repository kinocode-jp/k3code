import type { Bot, ProjectId } from "@t3tools/contracts";

/**
 * A task runs as a bot when it lives in the bot's project. Picking a bot moves the task there and
 * takes the bot's model and permissions; it works in the bot's folder, like the bot's look around.
 */
export function scheduledTaskBotFields(
  bot: Pick<Bot, "projectId" | "modelSelection" | "runtimeMode" | "interactionMode">,
) {
  return {
    projectId: bot.projectId,
    workspaceMode: "root" as const,
    modelSelection: bot.modelSelection,
    runtimeMode: bot.runtimeMode,
    interactionMode: bot.interactionMode,
  };
}

/** The bot a task runs as, from the project it lives in. */
export function scheduledTaskBotOf<T extends Pick<Bot, "projectId">>(
  bots: ReadonlyArray<T>,
  projectId: ProjectId | string,
): T | null {
  return bots.find((bot) => bot.projectId === projectId) ?? null;
}
