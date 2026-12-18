import {
  BotError,
  type BotId,
  CommandId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  MAX_BOT_ASK_HOPS,
  MessageId,
  type RuntimeMode,
  ThreadId,
  botIdOfTags,
  botTag,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SecureRandom from "effect/crypto/SecureRandom";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { BotService } from "./BotService.ts";
import { BotSkillService } from "./BotSkillService.ts";

const HOP_TAG_PREFIX = "bot-hop:";
const CHAIN_TAG_PREFIX = "bot-chain:";
const DEFAULT_ASK_TIMEOUT_MS = 60_000;
const MAX_ASK_TIMEOUT_MS = 120_000;
const MAX_REPLY_CHARS = 16_000;

const RUNTIME_MODE_RANK: Record<RuntimeMode, number> = {
  "approval-required": 0,
  "auto-accept-edits": 1,
  auto: 2,
  "full-access": 3,
};

function capRuntimeMode(caller: RuntimeMode, target: RuntimeMode): RuntimeMode {
  return RUNTIME_MODE_RANK[caller] <= RUNTIME_MODE_RANK[target] ? caller : target;
}

function parseHopCount(tags: ReadonlyArray<string> | undefined): number {
  for (const tag of tags ?? []) {
    if (!tag.startsWith(HOP_TAG_PREFIX)) continue;
    const parsed = Number.parseInt(tag.slice(HOP_TAG_PREFIX.length), 10);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return 0;
}

function parseVisitedChain(tags: ReadonlyArray<string> | undefined): ReadonlyArray<string> {
  for (const tag of tags ?? []) {
    if (!tag.startsWith(CHAIN_TAG_PREFIX)) continue;
    const raw = tag.slice(CHAIN_TAG_PREFIX.length).trim();
    if (!raw) return [];
    return raw
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
  }
  return [];
}

export interface BotCollaboratorSummary {
  readonly id: BotId;
  readonly name: string;
  readonly purpose?: string | undefined;
  readonly skills: ReadonlyArray<string>;
}

export interface BotAskInput {
  readonly targetBotId: BotId;
  readonly message: string;
  readonly threadId?: ThreadId | undefined;
  readonly title?: string | undefined;
  readonly wait?: boolean | undefined;
  readonly timeoutMs?: number | undefined;
}

export interface BotAskResult {
  readonly targetBotId: BotId;
  readonly targetBotName: string;
  readonly threadId: ThreadId;
  readonly runId: string;
  readonly status: string;
  readonly timedOut: boolean;
  readonly reply: string | null;
}

/**
 * Coordinates safe bot-to-bot discovery and requests with hop limits, loop detection,
 * per-bot collaboration allowlists, and runtime-mode permission capping.
 */
export class BotMessagingService extends Context.Service<
  BotMessagingService,
  {
    readonly listCollaborators: (callerThreadId: ThreadId) => Effect.Effect<
      {
        readonly callerBotId: BotId | null;
        readonly bots: ReadonlyArray<BotCollaboratorSummary>;
      },
      BotError
    >;
    readonly askBot: (
      callerThreadId: ThreadId,
      input: BotAskInput,
    ) => Effect.Effect<BotAskResult, BotError>;
  }
>()("t3/bots/BotMessagingService") {}

const make = Effect.gen(function* () {
  const bots = yield* BotService;
  const skills = yield* BotSkillService;
  const threadManagement = yield* ThreadManagementService.ThreadManagementService;
  const random = yield* SecureRandom.SecureRandom;

  const canCallerContact = (
    callerBotId: BotId | null,
    target: {
      readonly id: BotId;
      readonly enabled: boolean;
      readonly collaborationPolicy: "off" | "allowlist" | "all";
      readonly allowedCallerBotIds: ReadonlyArray<BotId>;
    },
  ): boolean => {
    if (!target.enabled) return false;
    if (callerBotId !== null && callerBotId === target.id) return false;
    if (target.collaborationPolicy === "off") return false;
    if (target.collaborationPolicy === "allowlist") {
      return callerBotId !== null && target.allowedCallerBotIds.includes(callerBotId);
    }
    return true;
  };

  const listCollaborators: BotMessagingService["Service"]["listCollaborators"] = Effect.fn(
    "BotMessagingService.listCollaborators",
  )(function* (callerThreadId) {
    const callerBot = yield* bots.resolveBotForThread(callerThreadId);
    const { bots: allBots } = yield* bots.list();
    const eligible = allBots.filter((candidate) =>
      canCallerContact(callerBot?.id ?? null, candidate),
    );
    const summaries: BotCollaboratorSummary[] = [];
    for (const candidate of eligible) {
      const skillList = yield* skills
        .listSkills(candidate.id)
        .pipe(Effect.orElseSucceed(() => ({ skills: [] })));
      summaries.push({
        id: candidate.id,
        name: candidate.name,
        ...(candidate.purpose === undefined ? {} : { purpose: candidate.purpose }),
        skills: skillList.skills.map((entry) => entry.name),
      });
    }
    return {
      callerBotId: callerBot?.id ?? null,
      bots: summaries,
    };
  });

  const askBot: BotMessagingService["Service"]["askBot"] = Effect.fn("BotMessagingService.askBot")(
    function* (callerThreadId, input) {
      const callerShell = yield* threadManagement.getThreadShell(callerThreadId).pipe(
        Effect.mapError(
          (cause) =>
            new BotError({
              message: "Could not read the calling thread.",
              cause,
            }),
        ),
      );
      if (callerShell === null || callerShell.deletedAt !== null) {
        return yield* new BotError({ message: "Calling thread no longer exists." });
      }

      const callerBot = yield* bots.resolveBotForThread(callerThreadId);
      const targetBot = yield* bots.getById(input.targetBotId);
      if (targetBot === null || !targetBot.enabled) {
        return yield* new BotError({
          message: "Target bot is unavailable.",
          botId: input.targetBotId,
        });
      }
      if (callerBot !== null && callerBot.id === targetBot.id) {
        return yield* new BotError({
          message: "A bot cannot call itself through t3_bot_ask.",
          botId: targetBot.id,
        });
      }
      if (!canCallerContact(callerBot?.id ?? null, targetBot)) {
        return yield* new BotError({
          message: `Bot "${targetBot.name}" does not accept requests from this caller.`,
          botId: targetBot.id,
        });
      }

      const currentHop = parseHopCount(callerShell.tags);
      const nextHop = currentHop + 1;
      if (nextHop > MAX_BOT_ASK_HOPS) {
        return yield* new BotError({
          message: `Bot collaboration hop limit (${MAX_BOT_ASK_HOPS}) reached; stopping to prevent a loop.`,
          botId: targetBot.id,
        });
      }
      const visited = parseVisitedChain(callerShell.tags);
      if (visited.includes(targetBot.id)) {
        return yield* new BotError({
          message: `Bot "${targetBot.name}" is already in the active call chain; stopping to prevent a cycle.`,
          botId: targetBot.id,
        });
      }

      const nextChain = [
        ...new Set([...visited, ...(callerBot ? [callerBot.id] : []), targetBot.id]),
      ];

      const effectiveRuntimeMode = capRuntimeMode(callerShell.runtimeMode, targetBot.runtimeMode);

      let targetThreadId: ThreadId;
      if (input.threadId !== undefined) {
        const existing = yield* threadManagement.getThreadShell(input.threadId).pipe(
          Effect.mapError(
            (cause) =>
              new BotError({
                message: "Could not read target bot thread.",
                botId: targetBot.id,
                cause,
              }),
          ),
        );
        const belongsToTarget =
          existing !== null &&
          existing.deletedAt === null &&
          (existing.projectId === targetBot.projectId ||
            botIdOfTags(existing.tags) === targetBot.id);
        if (!belongsToTarget) {
          return yield* new BotError({
            message: "That thread does not belong to the target bot.",
            botId: targetBot.id,
          });
        }
        targetThreadId = input.threadId;
      } else {
        targetThreadId = ThreadId.make(yield* random.uuidV4());
        const threadTitle =
          input.title?.trim() ||
          (callerBot ? `From ${callerBot.name}` : `Request for ${targetBot.name}`);
        yield* threadManagement
          .dispatch({
            type: "thread.create",
            commandId: CommandId.make(yield* random.uuidV4()),
            threadId: targetThreadId,
            projectId: targetBot.projectId,
            title: threadTitle.slice(0, 120),
            modelSelection: targetBot.modelSelection,
            runtimeMode: effectiveRuntimeMode,
            interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
            branch: null,
            worktreePath: null,
            createdBy: "agent",
            creationSource: "mcp",
          })
          .pipe(
            Effect.mapError(
              (cause) =>
                new BotError({
                  message: "Could not create a conversation for the target bot.",
                  botId: targetBot.id,
                  cause,
                }),
            ),
          );
        const tagsToSet = [
          botTag(targetBot.id),
          `${HOP_TAG_PREFIX}${nextHop}`,
          `${CHAIN_TAG_PREFIX}${nextChain.join(",")}`,
        ];
        for (const tag of tagsToSet) {
          yield* threadManagement
            .dispatch({
              type: "thread.tag.set",
              commandId: CommandId.make(yield* random.uuidV4()),
              threadId: targetThreadId,
              tag,
              tagged: true,
            })
            .pipe(Effect.ignore);
        }
      }

      const senderLabel = callerBot
        ? `[From bot: ${callerBot.name} (${callerBot.id})]`
        : `[From thread: ${callerShell.title || callerThreadId}]`;
      const fullMessage = `${senderLabel}\n\n${input.message.trim()}`;

      const sent = yield* threadManagement
        .sendToThread({
          projectId: targetBot.projectId,
          commandId: CommandId.make(yield* random.uuidV4()),
          threadId: targetThreadId,
          messageId: MessageId.make(yield* random.uuidV4()),
          senderThreadId: callerThreadId,
          text: fullMessage,
          attachments: [],
          mode: "auto",
          createdBy: "agent",
          creationSource: "mcp",
        })
        .pipe(
          Effect.mapError(
            (cause) =>
              new BotError({
                message: "Could not deliver the request to the target bot.",
                botId: targetBot.id,
                cause,
              }),
          ),
        );

      const shouldWait = input.wait !== false;
      if (!shouldWait) {
        return {
          targetBotId: targetBot.id,
          targetBotName: targetBot.name,
          threadId: targetThreadId,
          runId: sent.run.id,
          status: sent.run.status,
          timedOut: false,
          reply: null,
        };
      }

      const timeoutMs = Math.max(
        1_000,
        Math.min(MAX_ASK_TIMEOUT_MS, input.timeoutMs ?? DEFAULT_ASK_TIMEOUT_MS),
      );
      const waited = yield* threadManagement
        .waitForThread({
          projectId: targetBot.projectId,
          threadId: targetThreadId,
          runId: sent.run.id,
          timeoutMs,
          untilDelegatedWorkSettled: true,
        })
        .pipe(
          Effect.mapError(
            (cause) =>
              new BotError({
                message: "Could not wait for the target bot's reply.",
                botId: targetBot.id,
                cause,
              }),
          ),
        );

      const finalRun = waited.resultRun ?? waited.run;
      const records = yield* threadManagement
        .getThreadRecords(targetThreadId, ["messages"], { messageRoles: ["assistant"] })
        .pipe(Effect.orElseSucceed(() => ({ messages: [] })));
      const matchingReply =
        (finalRun
          ? [...records.messages]
              .reverse()
              .find((msg) => msg.runId === finalRun.id && msg.text.trim())
          : undefined) ?? [...records.messages].reverse().find((msg) => msg.text.trim().length > 0);
      const rawReply = matchingReply?.text ?? null;
      const reply =
        rawReply !== null && rawReply.length > MAX_REPLY_CHARS
          ? `${rawReply.slice(0, MAX_REPLY_CHARS)}\n…(truncated)`
          : rawReply;

      return {
        targetBotId: targetBot.id,
        targetBotName: targetBot.name,
        threadId: targetThreadId,
        runId: finalRun?.id ?? sent.run.id,
        status: finalRun?.status ?? sent.run.status,
        timedOut: waited.timedOut,
        reply,
      };
    },
  );

  return BotMessagingService.of({
    listCollaborators,
    askBot,
  });
});

export const layer = Layer.effect(BotMessagingService, make);
