// oxlint-disable effecttsgo/node-builtin-import -- the transcript reader calls formats outside Effect, with plain promises
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { isMistralVibe } from "@t3tools/contracts";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import {
  tokenCount,
  totalTokens,
  type ProviderUsageReader,
  type TranscriptUsageFormat,
  type UsageRecord,
} from "@t3tools/provider-core/server/usage";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import type { AcpRegistrySettings } from "../settings.ts";

const UNKNOWN_MODEL = "mistral-vibe";

const VibeScanState = Schema.Struct({
  sessionId: Schema.String,
  model: Schema.mutableKey(Schema.String),
});

const decodeMeta = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ config: Schema.Struct({ model_name: Schema.String }) })),
);

const decodeModelChange = Schema.decodeUnknownOption(
  Schema.Struct({
    type: Schema.Literal("projection_delta"),
    payload: Schema.Struct({
      session_api: Schema.Struct({
        agent_config: Schema.Struct({
          completion: Schema.Struct({ model: Schema.NonEmptyString }),
        }),
      }),
    }),
  }),
);

// The preceding action_result line repeats the same usage without a time, so only this one counts.
const decodeCompletion = Schema.decodeUnknownOption(
  Schema.Struct({
    type: Schema.Literal("core_input"),
    payload: Schema.Struct({
      input: Schema.Struct({
        command: Schema.Struct({
          type: Schema.Literal("completion_succeeded"),
          action_id: Schema.NonEmptyString,
          result: Schema.Struct({
            usage: Schema.Struct({
              input_tokens: Schema.optional(Schema.Unknown),
              cached_input_tokens: Schema.optional(Schema.Unknown),
              cache_write_tokens: Schema.optional(Schema.Unknown),
              output_tokens: Schema.optional(Schema.Unknown),
              reasoning_tokens: Schema.optional(Schema.Unknown),
            }),
          }),
        }),
        determinism: Schema.Struct({ time_unix_ms: Schema.Finite }),
      }),
    }),
  }),
);

function parseRecord(parsed: unknown, state: typeof VibeScanState.Type): readonly UsageRecord[] {
  const change = decodeModelChange(parsed);
  if (Option.isSome(change)) {
    state.model = change.value.payload.session_api.agent_config.completion.model;
    return [];
  }
  const completion = decodeCompletion(parsed);
  if (Option.isNone(completion)) return [];
  const { command, determinism } = completion.value.payload.input;
  const usage = command.result.usage;
  const cachedInputTokens = tokenCount(usage.cached_input_tokens);
  const cacheCreationTokens = tokenCount(usage.cache_write_tokens);
  const outputTokens = tokenCount(usage.output_tokens);
  const totals = {
    // Vibe's input count includes both cache counters.
    uncachedInputTokens: Math.max(
      0,
      tokenCount(usage.input_tokens) - cachedInputTokens - cacheCreationTokens,
    ),
    cachedInputTokens,
    cacheCreationTokens,
    outputTokens,
    reasoningTokens: Math.min(outputTokens, tokenCount(usage.reasoning_tokens)),
  };
  if (totalTokens(totals) === 0) return [];
  return [
    {
      provider: "vibe",
      timestampMs: determinism.time_unix_ms,
      model: state.model,
      sessionId: state.sessionId,
      totals,
      reportedCostUsd: null,
      speed: "standard",
      dedupeKey: `vibe:${command.action_id}`,
    },
  ];
}

export const vibeUsageFormat: TranscriptUsageFormat<typeof VibeScanState.Type> = {
  selectFields: {
    type: true,
    payload: {
      input: {
        command: { type: true, action_id: true, result: { usage: true } },
        determinism: { time_unix_ms: true },
      },
      session_api: { agent_config: { completion: { model: true } } },
    },
  },
  usageMarkers: ['"completion_succeeded"', '"agent_config"'],
  parseLine: (line, state) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return [];
    }
    return parseRecord(parsed, state);
  },
  parseProjected: parseRecord,
  // Vibe starts a new journal file when it checkpoints, and only the first names the model.
  state: {
    initial: async (filePath) => {
      const sessionDir = NodePath.dirname(NodePath.dirname(filePath));
      const meta = decodeMeta(
        await NodeFSP.readFile(NodePath.join(sessionDir, "meta.json"), "utf8").catch(() => ""),
      );
      return {
        sessionId: NodePath.basename(sessionDir),
        model: Option.getOrUndefined(meta)?.config.model_name || UNKNOWN_MODEL,
      };
    },
    schema: VibeScanState,
  },
  sharedSessionsAcrossFiles: true,
};

export type VibeUsageReaderEnv = Path.Path;

export const vibeUsageReader: ProviderUsageReader<AcpRegistrySettings, VibeUsageReaderEnv> = {
  kind: "transcripts",
  provider: "vibe",
  format: vibeUsageFormat,
  covers: (config) => config !== undefined && isMistralVibe(config),
  directories: Effect.fn("vibeUsageReader.directories")(function* ({ environment }) {
    const path = yield* Path.Path;
    const home = yield* HostProcess.HomeDirectory;
    const vibeHome = path.resolve(
      expandHomePath(environment.VIBE_HOME || path.join(home, ".vibe"), home),
    );
    return [{ dir: path.join(vibeHome, "logs", "session", "unified") }];
  }),
};
