import {
  BOT_MEMORY_PATH,
  BOT_SOUL_PATH,
  BOT_USER_PATH,
  BotError,
  BotId,
  BotSkillName,
  BotSkillScope,
  BotTopicName,
  OrchestratorMcpFailure,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as BotMemory from "../../../bots/BotMemory.ts";
import * as BotMessagingService from "../../../bots/BotMessagingService.ts";
import * as BotService from "../../../bots/BotService.ts";
import * as BotSkillService from "../../../bots/BotSkillService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";

const BotToolFailure = Schema.Union([BotError, OrchestratorMcpFailure]);

const BotMemoryTool = Tool.make("t3_bot_memory", {
  description:
    "Read, search, or atomically update this bot's shared memory (`MEMORY.md`, `USER.md`, or `memory/<topic>.md`). Serialized per bot so parallel conversations never overwrite each other. `SOUL.md` is read-only here; propose soul edits to your owner in your home thread.",
  parameters: Schema.Struct({
    action: Schema.Literals([
      "read",
      "append",
      "replace_line",
      "list_topics",
      "read_topic",
      "write_topic",
      "search",
    ]),
    file: Schema.optional(Schema.Literals([BOT_MEMORY_PATH, BOT_USER_PATH, BOT_SOUL_PATH])),
    line: Schema.optional(Schema.String.check(Schema.isMaxLength(2_000))),
    match: Schema.optional(Schema.String.check(Schema.isMaxLength(500))),
    replacement: Schema.optional(Schema.NullOr(Schema.String.check(Schema.isMaxLength(2_000)))),
    topic: Schema.optional(BotTopicName),
    contents: Schema.optional(Schema.String.check(Schema.isMaxLength(64_000))),
    query: Schema.optional(Schema.String.check(Schema.isMaxLength(500))),
    limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))),
  }),
  success: Schema.Struct({
    botId: BotId,
    action: Schema.String,
    contents: Schema.optional(Schema.String),
    exists: Schema.optional(Schema.Boolean),
    added: Schema.optional(Schema.Boolean),
    line: Schema.optional(Schema.String),
    replaced: Schema.optional(Schema.Boolean),
    matchedLine: Schema.optional(Schema.NullOr(Schema.String)),
    topics: Schema.optional(Schema.Array(Schema.String)),
    location: Schema.optional(Schema.String),
    matches: Schema.optional(
      Schema.Array(
        Schema.Struct({
          file: Schema.String,
          lineNumber: Schema.Int,
          line: Schema.String,
        }),
      ),
    ),
  }),
  failure: BotToolFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    BotService.BotService,
    BotMemory.BotMemory,
  ],
})
  .annotate(Tool.Title, "Read or update bot memory")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const BotSkillTool = Tool.make("t3_bot_skill", {
  description:
    "Manage this bot's procedural Markdown skills (`SKILL.md`) and shared bot skills. Use `save` after mastering a recurring multi-step workflow or discovering a pitfall, and `promote_to_shared` to publish a bot skill to all subscribed bots.",
  parameters: Schema.Struct({
    action: Schema.Literals(["list", "read", "save", "delete", "promote_to_shared"]),
    name: Schema.optional(BotSkillName),
    scope: Schema.optional(BotSkillScope),
    contents: Schema.optional(Schema.String.check(Schema.isMaxLength(64_000))),
  }),
  success: Schema.Struct({
    botId: BotId,
    action: Schema.String,
    skills: Schema.optional(
      Schema.Array(
        Schema.Struct({
          name: BotSkillName,
          scope: BotSkillScope,
          description: Schema.String,
          location: Schema.String,
          updatedAt: Schema.String,
        }),
      ),
    ),
    skill: Schema.optional(
      Schema.Struct({
        name: BotSkillName,
        scope: BotSkillScope,
        description: Schema.String,
        contents: Schema.optional(Schema.String),
        exists: Schema.optional(Schema.Boolean),
        location: Schema.String,
        updatedAt: Schema.optional(Schema.String),
      }),
    ),
    deleted: Schema.optional(Schema.Boolean),
  }),
  failure: BotToolFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    BotService.BotService,
    BotSkillService.BotSkillService,
  ],
})
  .annotate(Tool.Title, "Manage bot skills")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const BotListTool = Tool.make("t3_bot_list", {
  description:
    "List other bots on this host that accept collaboration requests from this conversation, including each bot's purpose and skill names.",
  parameters: Schema.Struct({}),
  success: Schema.Struct({
    callerBotId: Schema.NullOr(BotId),
    bots: Schema.Array(
      Schema.Struct({
        id: BotId,
        name: Schema.String,
        purpose: Schema.optional(Schema.String),
        skills: Schema.Array(Schema.String),
      }),
    ),
  }),
  failure: BotToolFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    BotMessagingService.BotMessagingService,
  ],
})
  .annotate(Tool.Title, "List collaborating bots")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const BotAskTool = Tool.make("t3_bot_ask", {
  description:
    "Ask another bot on this host for help, analysis, or domain work. Creates a dedicated conversation under that bot (or continues `threadId`), enforces hop/cycle limits and permission caps, and optionally waits for its reply.",
  parameters: Schema.Struct({
    targetBotId: BotId,
    message: TrimmedNonEmptyString.check(Schema.isMaxLength(20_000)),
    threadId: Schema.optional(ThreadId),
    title: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(120))),
    wait: Schema.optional(Schema.Boolean),
    timeoutMs: Schema.optional(
      Schema.Int.check(Schema.isBetween({ minimum: 1_000, maximum: 120_000 })),
    ),
  }),
  success: Schema.Struct({
    targetBotId: BotId,
    targetBotName: Schema.String,
    threadId: ThreadId,
    runId: Schema.String,
    status: Schema.String,
    timedOut: Schema.Boolean,
    reply: Schema.NullOr(Schema.String),
  }),
  failure: BotToolFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    BotMessagingService.BotMessagingService,
  ],
})
  .annotate(Tool.Title, "Ask another bot")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const BotToolkit = Toolkit.make(BotMemoryTool, BotSkillTool, BotListTool, BotAskTool);
