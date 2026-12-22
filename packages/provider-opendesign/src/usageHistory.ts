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
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import type { OpenDesignSettings } from "./settings.ts";

/** OpenDesign's own agent. The others keep their own history, which their readers count. */
const AMR_AGENT_ID = "amr";

const Counts = Schema.Struct({
  input: Schema.Number,
  output: Schema.Number,
  reasoning: Schema.Number,
  cacheRead: Schema.Number,
  cacheWrite: Schema.Number,
});
type Counts = typeof Counts.Type;
const NO_COUNTS: Counts = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 };

const combine = (a: Counts, b: Counts, by: (a: number, b: number) => number): Counts => ({
  input: by(a.input, b.input),
  output: by(a.output, b.output),
  reasoning: by(a.reasoning, b.reasoning),
  cacheRead: by(a.cacheRead, b.cacheRead),
  cacheWrite: by(a.cacheWrite, b.cacheWrite),
});

const OpenDesignScanState = Schema.Struct({
  runId: Schema.mutableKey(Schema.String),
  /** Empty unless this run belongs to AMR. */
  model: Schema.mutableKey(Schema.String),
  counted: Schema.mutableKey(Counts),
});

const decodeStart = Schema.decodeUnknownOption(
  Schema.Struct({
    event: Schema.Literal("start"),
    data: Schema.Struct({
      runId: Schema.NonEmptyString,
      agentId: Schema.String,
      model: Schema.optional(Schema.NullOr(Schema.String)),
    }),
  }),
);

const decodeModel = Schema.decodeUnknownOption(
  Schema.Struct({
    event: Schema.Literal("agent"),
    data: Schema.Struct({
      type: Schema.Literal("status"),
      label: Schema.Literals(["model", "model_fallback"]),
      model: Schema.NonEmptyString,
    }),
  }),
);

const decodeUsage = Schema.decodeUnknownOption(
  Schema.Struct({
    id: Schema.Union([Schema.Number, Schema.String]),
    event: Schema.Literal("agent"),
    timestamp: Schema.Finite,
    data: Schema.Union([
      Schema.Struct({
        type: Schema.Literal("diagnostic"),
        name: Schema.Literal("model_step_lifecycle"),
        phase: Schema.Literal("end"),
        endedAtMs: Schema.optional(Schema.Finite),
        usage: Schema.Struct({
          inputTokens: Schema.optional(Schema.Unknown),
          outputTokens: Schema.optional(Schema.Unknown),
          reasoningTokens: Schema.optional(Schema.Unknown),
          cacheReadTokens: Schema.optional(Schema.Unknown),
          cacheWriteTokens: Schema.optional(Schema.Unknown),
        }),
      }),
      Schema.Struct({
        type: Schema.Literal("usage"),
        usage: Schema.Struct({
          input_tokens: Schema.optional(Schema.Unknown),
          output_tokens: Schema.optional(Schema.Unknown),
          thought_tokens: Schema.optional(Schema.Unknown),
          cached_read_tokens: Schema.optional(Schema.Unknown),
          cached_write_tokens: Schema.optional(Schema.Unknown),
        }),
      }),
    ]),
  }),
);

function parseRecord(
  parsed: unknown,
  state: typeof OpenDesignScanState.Type,
): readonly UsageRecord[] {
  const start = decodeStart(parsed);
  if (Option.isSome(start)) {
    const { runId, agentId, model } = start.value.data;
    state.runId = runId;
    state.model = agentId === AMR_AGENT_ID ? model?.trim() || AMR_AGENT_ID : "";
    return [];
  }
  if (state.model === "") return [];
  const served = decodeModel(parsed);
  if (Option.isSome(served)) {
    state.model = served.value.data.model;
    return [];
  }
  const decoded = decodeUsage(parsed);
  if (Option.isNone(decoded)) return [];
  const { id, timestamp, data } = decoded.value;
  let counts: Counts;
  let timestampMs = timestamp;
  if (data.type === "diagnostic") {
    counts = {
      input: tokenCount(data.usage.inputTokens),
      output: tokenCount(data.usage.outputTokens),
      reasoning: tokenCount(data.usage.reasoningTokens),
      cacheRead: tokenCount(data.usage.cacheReadTokens),
      cacheWrite: tokenCount(data.usage.cacheWriteTokens),
    };
    timestampMs = data.endedAtMs ?? timestamp;
    state.counted = combine(state.counted, counts, (a, b) => a + b);
  } else {
    // The run's total closes it. Steps can miss some requests, so count only what they left out.
    const total: Counts = {
      input: tokenCount(data.usage.input_tokens),
      output: tokenCount(data.usage.output_tokens),
      reasoning: tokenCount(data.usage.thought_tokens),
      cacheRead: tokenCount(data.usage.cached_read_tokens),
      cacheWrite: tokenCount(data.usage.cached_write_tokens),
    };
    counts = combine(total, state.counted, (a, b) => Math.max(0, a - b));
    state.counted = combine(total, state.counted, Math.max);
  }
  const totals = {
    uncachedInputTokens: counts.input,
    cachedInputTokens: counts.cacheRead,
    cacheCreationTokens: counts.cacheWrite,
    // OpenDesign counts reasoning apart from output.
    outputTokens: counts.output + counts.reasoning,
    reasoningTokens: counts.reasoning,
  };
  if (totalTokens(totals) === 0) return [];
  return [
    {
      provider: "opendesign",
      timestampMs,
      model: state.model,
      sessionId: state.runId,
      totals,
      reportedCostUsd: null,
      speed: "standard",
      dedupeKey: `opendesign:${state.runId}:${id}`,
    },
  ];
}

export const openDesignUsageFormat: TranscriptUsageFormat<typeof OpenDesignScanState.Type> = {
  selectFields: {
    id: true,
    event: true,
    timestamp: true,
    data: {
      runId: true,
      agentId: true,
      model: true,
      type: true,
      label: true,
      name: true,
      phase: true,
      endedAtMs: true,
      usage: true,
    },
  },
  usageMarkers: ['"start"', '"usage"', '"label":"model'],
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
  state: {
    initial: () => ({ runId: "", model: "", counted: NO_COUNTS }),
    schema: OpenDesignScanState,
  },
};

export type OpenDesignUsageReaderEnv = FileSystem.FileSystem | Path.Path;

export const openDesignUsageReader: ProviderUsageReader<
  OpenDesignSettings,
  OpenDesignUsageReaderEnv
> = {
  kind: "transcripts",
  provider: "opendesign",
  format: openDesignUsageFormat,
  directories: Effect.fn("openDesignUsageReader.directories")(function* ({ environment }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const home = yield* HostProcess.HomeDirectory;
    const platform = yield* HostProcess.Platform;
    const configured = environment.OD_DATA_DIR?.trim();
    const appData =
      platform === "win32"
        ? environment.APPDATA || path.join(home, "AppData", "Roaming")
        : platform === "darwin"
          ? path.join(home, "Library", "Application Support")
          : environment.XDG_CONFIG_HOME || path.join(home, ".config");
    const root = configured
      ? path.resolve(expandHomePath(configured, home))
      : path.join(appData, "Open Design");
    // The desktop app keeps one data folder per release channel; a standalone daemon has just one.
    const namespaces = path.join(root, "namespaces");
    const names = yield* fs.readDirectory(namespaces).pipe(Effect.orElseSucceed(() => []));
    // Folders without runs stay listed, so usage already saved from a cleared one still counts.
    return [
      ...(configured ? [path.join(root, "runs")] : []),
      ...names.toSorted().map((name) => path.join(namespaces, name, "data", "runs")),
    ].map((dir) => ({ dir, fileName: "events.jsonl" }));
  }),
};
