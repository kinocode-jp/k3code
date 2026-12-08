import * as Schema from "effect/Schema";

import { IsoDateTime, ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { BrowserProfileId, INCOGNITO_BROWSER_PROFILE_ID } from "./browserProfile.ts";
import { ModelSelection } from "./modelSelection.ts";
import { OrchestrationV2Actor, OrchestrationV2CreationSource } from "./orchestrationV2.ts";
import { ProjectAddedFolders } from "./project.ts";
import { ProviderInteractionMode, RuntimeMode } from "./providerPolicy.ts";

/**
 * A bot is a project of its own: its home folder is the project's workspace, and its threads are
 * the ones tagged `bot:<botId>`.
 */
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
 * Whether a thread belongs to a bot, by its home project or its `bot:<id>` tag.
 * When `botEnvironmentIds` is given, tag-only matches are limited to those environments so a
 * linked environment whose bots are not rendered separately keeps its threads visible.
 */
export function isBotThread(
  thread: {
    readonly environmentId: string;
    readonly projectId: string;
    readonly source?: { readonly tags?: ReadonlyArray<string> | undefined } | undefined;
  },
  botProjectKeys?: ReadonlySet<string>,
  botEnvironmentIds?: ReadonlySet<string>,
): boolean {
  if (
    botProjectKeys !== undefined &&
    botProjectKeys.has(`${thread.environmentId}:${thread.projectId}`)
  ) {
    return true;
  }
  if (botEnvironmentIds !== undefined && !botEnvironmentIds.has(thread.environmentId)) {
    return false;
  }
  return botIdOfTags(thread.source?.tags) !== null;
}

/** Deterministic palette index for a bot id, shared across web and mobile so each bot keeps one icon. */
export function botAvatarIndex(botId: string, count: number): number {
  if (count <= 1) return 0;
  let hash = 2166136261;
  for (let index = 0; index < botId.length; index += 1) {
    hash ^= botId.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % count;
}

/**
 * Where a bot keeps its long-lived instructions. A bot's memory lives beside it in the same
 * folder on the server, one line per fact.
 */
/**
 * A bot's look around is an ordinary scheduled task, one per bot. Every client finds it by this
 * id, so a switch on one device reads as on from the others.
 */
export function botLookAroundTaskId(botId: BotId): string {
  return `bot-look-around-${botId}`;
}

/** Often enough to catch a stuck morning, rarely enough not to spend a subscription on it. */
export const BOT_LOOK_AROUND_EVERY_MS = 4 * 60 * 60 * 1000;

export const BOT_SOUL_PATH = "SOUL.md";
export const BOT_MEMORY_PATH = "MEMORY.md";

/** Only persistent profiles can be pinned to a bot; incognito drops cookies when the tab closes. */
export const BotBrowserProfileId = BrowserProfileId.check(
  Schema.makeFilter(
    (value) =>
      value !== INCOGNITO_BROWSER_PROFILE_ID ||
      "Cannot pin the incognito browser profile to a bot.",
  ),
);
export type BotBrowserProfileId = typeof BotBrowserProfileId.Type;

export const Bot = Schema.Struct({
  id: BotId,
  /** The thread this bot calls home: it opens there and its purpose lives there. */
  homeThreadId: ThreadId,
  /** The bot's own project, whose workspace is its home folder. */
  projectId: ProjectId,
  name: TrimmedNonEmptyString,
  /** One line about what this bot is for, shown under its name. */
  purpose: Schema.optional(TrimmedNonEmptyString),
  enabled: Schema.Boolean,
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
  /** Optional persistent server-browser profile pinned to this bot (e.g. one SNS account per bot). */
  browserProfileId: Schema.optional(BotBrowserProfileId),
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

export const BotCreateInput = Schema.Struct({
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
  /** One line about what the bot is for. It opens the bot's SOUL.md. */
  purpose: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(300))),
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  /** The bot's first SOUL.md, when it starts from a template instead of its purpose alone. */
  soul: Schema.optional(Schema.String.check(Schema.isMaxLength(20_000))),
  /** Optional persistent browser profile pinned to this bot. */
  browserProfileId: Schema.optional(BotBrowserProfileId),
  /** Folders on the server's machine the bot works in, besides its own home. */
  folders: ProjectAddedFolders,
});
export type BotCreateInput = typeof BotCreateInput.Type;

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
  /** Omitted: keep the stored mode, or use the home thread's. */
  runtimeMode: Schema.optional(RuntimeMode),
  /** Omitted: keep the stored profile. Null clears it so the bot can switch profiles freely. */
  browserProfileId: Schema.optional(Schema.NullOr(BotBrowserProfileId)),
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

/** The files a bot keeps in its own folder on the server, which every conversation of it reads. */
export const BotFilePath = Schema.Literals([BOT_SOUL_PATH, BOT_MEMORY_PATH]);
export type BotFilePath = typeof BotFilePath.Type;

/** The name of a copy of MEMORY.md kept from before a turn. */
export const BotMemoryVersion = TrimmedNonEmptyString.check(
  Schema.isPattern(/^MEMORY-[0-9TZ-]{1,40}\.md$/),
);
export type BotMemoryVersion = typeof BotMemoryVersion.Type;

export const BotFileReadInput = Schema.Struct({
  id: BotId,
  path: BotFilePath,
  /** Reads an earlier copy of MEMORY.md instead of the file itself. */
  version: Schema.optional(BotMemoryVersion),
});
export type BotFileReadInput = typeof BotFileReadInput.Type;

export const BotFileReadResult = Schema.Struct({
  contents: Schema.String,
  /** False for a file the bot has not written yet. */
  exists: Schema.Boolean,
  /** The file's path on the server's machine, so a person can open it there too. */
  location: Schema.String,
  /** Earlier copies of MEMORY.md, newest first. Empty for SOUL.md, which keeps none. */
  versions: Schema.Array(BotMemoryVersion),
});
export type BotFileReadResult = typeof BotFileReadResult.Type;

export const BotFileWriteInput = Schema.Struct({
  id: BotId,
  path: BotFilePath,
  contents: Schema.String,
});
export type BotFileWriteInput = typeof BotFileWriteInput.Type;

export const BotFileWriteResult = Schema.Struct({});
export type BotFileWriteResult = typeof BotFileWriteResult.Type;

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
