import * as Schema from "effect/Schema";

import { IsoDateTime, ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { OrchestrationV2Actor, OrchestrationV2CreationSource } from "./orchestrationV2.ts";
import { ProviderInteractionMode, RuntimeMode } from "./providerPolicy.ts";

/** A bot is a thread tagged `bot:<botId>` whose home thread carries its purpose. */
export const BOT_TAG_PREFIX = "bot:";

export const BotId = TrimmedNonEmptyString.check(
  Schema.isPattern(/^[A-Za-z0-9_-]{1,40}$/),
).annotate({ description: "The id in the bot's thread tag, without the `bot:` prefix." });
export type BotId = typeof BotId.Type;

export function botTag(botId: BotId): string {
  return `${BOT_TAG_PREFIX}${botId}`;
}

/** The bot id a thread's tags name, or null for a thread that is not a bot's. */
export function botIdOfTags(tags: ReadonlyArray<string> | undefined): BotId | null {
  for (const tag of tags ?? []) {
    if (!tag.startsWith(BOT_TAG_PREFIX)) continue;
    const id = tag.slice(BOT_TAG_PREFIX.length);
    if (/^[A-Za-z0-9_-]{1,40}$/.test(id)) return id as BotId;
  }
  return null;
}

/**
 * Where a bot keeps its long-lived instructions. A bot's memory lives beside it in the same
 * folder, one line per fact, so a bot that moves hosts takes both with it.
 */
export const BOT_SOUL_PATH = "SOUL.md";
export const BOT_MEMORY_PATH = "MEMORY.md";

export const Bot = Schema.Struct({
  id: BotId,
  /** The thread this bot calls home: it opens there and its purpose lives there. */
  homeThreadId: ThreadId,
  projectId: ProjectId,
  name: TrimmedNonEmptyString,
  /** One line about what this bot is for, shown under its name. */
  purpose: Schema.optional(TrimmedNonEmptyString),
  enabled: Schema.Boolean,
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
  createdBy: OrchestrationV2Actor,
  creationSource: OrchestrationV2CreationSource,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type Bot = typeof Bot.Type;

export const BotListInput = Schema.Struct({});
export type BotListInput = typeof BotListInput.Type;

export const BotListResult = Schema.Struct({
  bots: Schema.Array(Bot),
});
export type BotListResult = typeof BotListResult.Type;

export const BotUpsertInput = Schema.Struct({
  id: BotId,
  /** The thread this bot calls home. A save that omits it keeps the stored home. */
  homeThreadId: Schema.optional(ThreadId),
  /** Omitted: keep the stored name, or use the home thread's title. */
  name: Schema.optional(TrimmedNonEmptyString),
  /** Omitted: keep the stored purpose. */
  purpose: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  enabled: Schema.Boolean,
  modelSelection: Schema.optional(ModelSelection),
});
export type BotUpsertInput = typeof BotUpsertInput.Type;

export const BotUpsertResult = Schema.Struct({
  bot: Bot,
});
export type BotUpsertResult = typeof BotUpsertResult.Type;

export const BotDeleteInput = Schema.Struct({
  id: BotId,
});
export type BotDeleteInput = typeof BotDeleteInput.Type;

export const BotDeleteResult = Schema.Struct({
  deleted: Schema.Boolean,
});
export type BotDeleteResult = typeof BotDeleteResult.Type;

/** A bot's file kept in its workspace, read and written through the project's file API. */
export const BOT_FILE_PATHS = [BOT_SOUL_PATH, BOT_MEMORY_PATH] as const;
export type BotFilePath = (typeof BOT_FILE_PATHS)[number];

export function isBotTag(tag: string): boolean {
  return tag.startsWith(BOT_TAG_PREFIX) && tag.length > BOT_TAG_PREFIX.length;
}

export const BotTag = TrimmedNonEmptyString.check(Schema.makeFilter(isBotTag));

/** Subscribes a client to the list, so a change made elsewhere reaches every surface. */
export const BotListChanged = Schema.Struct({
  bots: Schema.Array(Bot),
});
export type BotListChanged = typeof BotListChanged.Type;

export class BotError extends Schema.TaggedError<BotError>()("BotError", {
  message: Schema.String,
  botId: Schema.optional(BotId),
  cause: Schema.optional(Schema.Defect()),
}) {}
