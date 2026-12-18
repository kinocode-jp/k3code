import { BOT_MEMORY_PATH, BOT_SOUL_PATH, BotError, type BotId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as BotMemory from "../../../bots/BotMemory.ts";
import * as BotMessagingService from "../../../bots/BotMessagingService.ts";
import * as BotService from "../../../bots/BotService.ts";
import * as BotSkillService from "../../../bots/BotSkillService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { BotToolkit } from "./tools.ts";

const requireCallerBotId = Effect.gen(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const threadId = scope.thread?.threadId;
  if (threadId === undefined) {
    return yield* new BotError({
      message: "This tool can only be called from inside a bot conversation.",
    });
  }
  const bots = yield* BotService.BotService;
  const bot = yield* bots.resolveBotForThread(threadId);
  if (bot === null) {
    return yield* new BotError({
      message: "This conversation does not belong to a bot.",
    });
  }
  return bot.id as BotId;
});

const requireCallerThreadId = Effect.gen(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const threadId = scope.thread?.threadId;
  if (threadId === undefined) {
    return yield* new BotError({
      message: "This tool can only be called from inside a conversation.",
    });
  }
  return threadId;
});

const handlers = {
  t3_bot_memory: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const botId = yield* requireCallerBotId;
      const memory = yield* BotMemory.BotMemory;
      const targetFile = input.file ?? BOT_MEMORY_PATH;

      switch (input.action) {
        case "read": {
          const result = yield* memory.readFile(botId, targetFile);
          return {
            botId,
            action: input.action,
            contents: result.contents,
            exists: result.exists,
            location: result.location,
          };
        }
        case "append": {
          if (targetFile === BOT_SOUL_PATH) {
            return yield* new BotError({
              botId,
              message:
                "SOUL.md cannot be edited directly by the bot. Propose the exact change and reason to your owner in your home thread for approval.",
            });
          }
          if (!input.line?.trim()) {
            return yield* new BotError({ botId, message: "`line` is required for `append`." });
          }
          const result = yield* memory.appendLine(botId, targetFile, input.line);
          return {
            botId,
            action: input.action,
            added: result.added,
            line: result.line,
          };
        }
        case "replace_line": {
          if (targetFile === BOT_SOUL_PATH) {
            return yield* new BotError({
              botId,
              message:
                "SOUL.md cannot be edited directly by the bot. Propose the exact change and reason to your owner in your home thread for approval.",
            });
          }
          if (!input.match?.trim()) {
            return yield* new BotError({
              botId,
              message: "`match` is required for `replace_line`.",
            });
          }
          const result = yield* memory.replaceLine(
            botId,
            targetFile,
            input.match,
            input.replacement ?? null,
          );
          return {
            botId,
            action: input.action,
            replaced: result.replaced,
            matchedLine: result.matchedLine,
          };
        }
        case "list_topics": {
          const topics = yield* memory.listTopics(botId);
          return {
            botId,
            action: input.action,
            topics: [...topics],
          };
        }
        case "read_topic": {
          if (input.topic === undefined) {
            return yield* new BotError({
              botId,
              message: "`topic` is required for `read_topic`.",
            });
          }
          const result = yield* memory.readTopic(botId, input.topic);
          return {
            botId,
            action: input.action,
            exists: result.exists,
            contents: result.contents,
            location: result.location,
          };
        }
        case "write_topic": {
          if (input.topic === undefined || input.contents === undefined) {
            return yield* new BotError({
              botId,
              message: "`topic` and `contents` are required for `write_topic`.",
            });
          }
          const result = yield* memory.writeTopic(botId, input.topic, input.contents);
          return {
            botId,
            action: input.action,
            location: result.location,
          };
        }
        case "search": {
          if (!input.query?.trim()) {
            return yield* new BotError({ botId, message: "`query` is required for `search`." });
          }
          const matches = yield* memory.search(botId, input.query, input.limit);
          return {
            botId,
            action: input.action,
            matches: [...matches],
          };
        }
      }
    }),
  ),
  t3_bot_skill: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const botId = yield* requireCallerBotId;
      const skillService = yield* BotSkillService.BotSkillService;

      switch (input.action) {
        case "list": {
          const result = yield* skillService.listSkills(botId);
          return {
            botId,
            action: input.action,
            skills: [...result.skills],
          };
        }
        case "read": {
          if (input.name === undefined) {
            return yield* new BotError({ botId, message: "`name` is required for `read`." });
          }
          const result = yield* skillService.readSkill({
            botId,
            name: input.name,
            ...(input.scope === undefined ? {} : { scope: input.scope }),
          });
          return {
            botId,
            action: input.action,
            skill: {
              name: result.name,
              scope: result.scope,
              description: result.description,
              contents: result.contents,
              exists: result.exists,
              location: result.location,
            },
          };
        }
        case "save": {
          if (input.name === undefined || input.contents === undefined) {
            return yield* new BotError({
              botId,
              message: "`name` and `contents` are required for `save`.",
            });
          }
          const result = yield* skillService.saveSkill({
            botId,
            name: input.name,
            scope: input.scope ?? "bot",
            contents: input.contents,
          });
          return {
            botId,
            action: input.action,
            skill: {
              name: result.skill.name,
              scope: result.skill.scope,
              description: result.skill.description,
              location: result.skill.location,
              updatedAt: result.skill.updatedAt,
            },
          };
        }
        case "delete": {
          if (input.name === undefined) {
            return yield* new BotError({ botId, message: "`name` is required for `delete`." });
          }
          const result = yield* skillService.deleteSkill({
            botId,
            name: input.name,
            scope: input.scope ?? "bot",
          });
          return {
            botId,
            action: input.action,
            deleted: result.deleted,
          };
        }
        case "promote_to_shared": {
          if (input.name === undefined) {
            return yield* new BotError({
              botId,
              message: "`name` is required for `promote_to_shared`.",
            });
          }
          const result = yield* skillService.promoteSkill({
            botId,
            name: input.name,
          });
          return {
            botId,
            action: input.action,
            skill: {
              name: result.skill.name,
              scope: result.skill.scope,
              description: result.skill.description,
              location: result.skill.location,
              updatedAt: result.skill.updatedAt,
            },
          };
        }
      }
    }),
  ),
  t3_bot_list: McpToolAccess.readsAsCaller(() =>
    Effect.gen(function* () {
      const callerThreadId = yield* requireCallerThreadId;
      const messaging = yield* BotMessagingService.BotMessagingService;
      return yield* messaging.listCollaborators(callerThreadId);
    }),
  ),
  t3_bot_ask: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const callerThreadId = yield* requireCallerThreadId;
      const messaging = yield* BotMessagingService.BotMessagingService;
      return yield* messaging.askBot(callerThreadId, input);
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof BotToolkit.tools>;

export const layer = McpToolAccess.toLayer(BotToolkit, handlers);
