import {
  type ExternalCodeMcpProfile,
  type McpStdioTransport,
  OrchestratorMcpFailure,
  type ServerSettings,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";

import type * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as ServerSettingsService from "../serverSettings.ts";
import { assertProfileAllows, redactSensitiveOutput } from "./ExternalCodeSecurity.ts";
import {
  ExternalMcpStdioClient,
  type ExternalMcpStdioError,
  type ExternalMcpToolDescriptor,
  stdioTransportFingerprint,
  truncateUtf8ToBytes,
} from "./ExternalMcpStdioClient.ts";

const DEFAULT_SEARCH_LIMIT = 20;
const MAX_SEARCH_LIMIT = 50;
const DEFAULT_CALL_TIMEOUT_MS = 30_000;
const MAX_CALL_TIMEOUT_MS = 120_000;
const MAX_CALL_OUTPUT_BYTES = 256 * 1024;

export interface ExternalMcpHubServerInfo {
  readonly name: string;
  readonly command: string;
  readonly status: "idle" | "running" | "error";
  readonly cachedToolCount: number;
  readonly lastError?: string | undefined;
}

export interface ExternalMcpHubListServersResult {
  readonly effectiveProfile: ExternalCodeMcpProfile;
  readonly pauseWrites: boolean;
  readonly servers: ReadonlyArray<ExternalMcpHubServerInfo>;
}

export interface ExternalMcpHubSearchToolsInput {
  readonly query?: string | undefined;
  readonly server?: string | undefined;
  readonly limit?: number | undefined;
  readonly refresh?: boolean | undefined;
}

export interface ExternalMcpHubToolMatch {
  readonly server: string;
  readonly name: string;
  readonly description?: string | undefined;
  readonly inputSchema?: unknown;
}

export interface ExternalMcpHubSearchToolsResult {
  readonly tools: ReadonlyArray<ExternalMcpHubToolMatch>;
  readonly totalMatched: number;
  readonly truncated: boolean;
  readonly errors: ReadonlyArray<{ readonly server: string; readonly error: string }>;
}

export interface ExternalMcpHubCallToolInput {
  readonly server: string;
  readonly tool: string;
  readonly arguments?: Readonly<Record<string, unknown>> | undefined;
  readonly timeoutMs?: number | undefined;
}

export interface ExternalMcpHubCallToolResult {
  readonly server: string;
  readonly tool: string;
  readonly isError: boolean;
  readonly output: string;
  readonly truncated: boolean;
}

interface AllowedStdioServer {
  readonly name: string;
  readonly transport: McpStdioTransport;
  readonly fingerprint: string;
}

interface HubServerState {
  client?: ExternalMcpStdioClient | undefined;
  fingerprint?: string | undefined;
  tools?: ReadonlyArray<ExternalMcpToolDescriptor> | undefined;
  lastError?: string | undefined;
}

function collectAllowedStdioServers(settings: ServerSettings): ReadonlyArray<AllowedStdioServer> {
  if (!settings.externalCodeMcp.mcpHubEnabled) return [];
  const allowed = new Set<string>(settings.externalCodeMcp.allowedMcpServers);
  if (allowed.size === 0) return [];

  const result: Array<AllowedStdioServer> = [];
  for (const [name, config] of Object.entries(settings.mcpServers)) {
    if (!config.enabled) continue;
    if (config.transport.type !== "stdio") continue;
    if (!allowed.has(name)) continue;
    result.push({
      name,
      transport: config.transport,
      fingerprint: stdioTransportFingerprint(config.transport),
    });
  }
  return result.toSorted((a, b) => a.name.localeCompare(b.name));
}

function scoreToolMatch(
  serverName: string,
  tool: ExternalMcpToolDescriptor,
  tokens: ReadonlyArray<string>,
): number {
  if (tokens.length === 0) return 1;
  const serverLower = serverName.toLowerCase();
  const nameLower = tool.name.toLowerCase();
  const descLower = (tool.description ?? "").toLowerCase();

  let score = 0;
  for (const token of tokens) {
    if (nameLower === token) {
      score += 10;
    } else if (nameLower.includes(token)) {
      score += 5;
    } else if (serverLower === token || serverLower.includes(token)) {
      score += 3;
    } else if (descLower.includes(token)) {
      score += 2;
    } else {
      return 0;
    }
  }
  return score;
}

function formatCallOutput(
  content: ReadonlyArray<unknown>,
  structuredContent: unknown,
): { readonly output: string; readonly truncated: boolean } {
  const parts: Array<string> = [];
  for (const block of content) {
    if (typeof block === "object" && block !== null) {
      const record = block as { readonly type?: unknown; readonly text?: unknown };
      if (record.type === "text" && typeof record.text === "string") {
        parts.push(record.text);
        continue;
      }
    }
    try {
      parts.push(JSON.stringify(block));
    } catch {
      parts.push(String(block));
    }
  }
  if (structuredContent !== undefined) {
    try {
      parts.push(JSON.stringify(structuredContent, null, 2));
    } catch {
      parts.push(String(structuredContent));
    }
  }

  const redacted = redactSensitiveOutput(parts.join("\n"));
  if (Buffer.byteLength(redacted, "utf8") <= MAX_CALL_OUTPUT_BYTES) {
    return { output: redacted, truncated: false };
  }
  const truncatedText = `${truncateUtf8ToBytes(redacted, MAX_CALL_OUTPUT_BYTES)}\n...[truncated]`;
  return { output: truncatedText, truncated: true };
}

export class ExternalMcpHubService extends Context.Service<
  ExternalMcpHubService,
  {
    readonly listServers: (
      scope: McpInvocationContext.McpInvocationScope,
    ) => Effect.Effect<ExternalMcpHubListServersResult, OrchestratorMcpFailure>;
    readonly searchTools: (
      scope: McpInvocationContext.McpInvocationScope,
      input: ExternalMcpHubSearchToolsInput,
    ) => Effect.Effect<ExternalMcpHubSearchToolsResult, OrchestratorMcpFailure>;
    readonly callTool: (
      scope: McpInvocationContext.McpInvocationScope,
      input: ExternalMcpHubCallToolInput,
    ) => Effect.Effect<ExternalMcpHubCallToolResult, OrchestratorMcpFailure>;
  }
>()("t3/externalCode/ExternalMcpHubService") {}

const make = Effect.gen(function* () {
  const serverSettings = yield* ServerSettingsService.ServerSettingsService;
  const states = new Map<string, HubServerState>();
  const connectLock = yield* Semaphore.make(1);

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const state of states.values()) {
        state.client?.close();
      }
      states.clear();
    }),
  );

  const loadSettings = serverSettings.getSettings.pipe(
    Effect.mapError(
      (error) =>
        new OrchestratorMcpFailure({
          code: "orchestration_error",
          message: `Failed to read server settings: ${error.message}`,
        }),
    ),
  );

  const pruneDisallowed = (allowed: ReadonlyArray<AllowedStdioServer>): void => {
    const allowedByName = new Map(allowed.map((server) => [server.name, server]));
    for (const [name, state] of states) {
      const current = allowedByName.get(name);
      if (
        current === undefined ||
        (state.fingerprint && state.fingerprint !== current.fingerprint)
      ) {
        state.client?.close();
        states.delete(name);
      }
    }
  };

  const ensureClient = (
    server: AllowedStdioServer,
  ): Effect.Effect<ExternalMcpStdioClient, ExternalMcpStdioError> =>
    connectLock.withPermits(1)(
      Effect.gen(function* () {
        const existing = states.get(server.name);
        if (
          existing?.client !== undefined &&
          existing.client.isAlive &&
          existing.fingerprint === server.fingerprint
        ) {
          return existing.client;
        }
        existing?.client?.close();
        const client = yield* ExternalMcpStdioClient.connect(server.name, server.transport).pipe(
          Effect.tapError((error) =>
            Effect.sync(() => {
              states.set(server.name, {
                fingerprint: server.fingerprint,
                lastError: redactSensitiveOutput(error.message),
              });
            }),
          ),
        );
        states.set(server.name, {
          client,
          fingerprint: server.fingerprint,
          tools: existing?.fingerprint === server.fingerprint ? existing.tools : undefined,
        });
        return client;
      }),
    );

  const assertHubAccess = Effect.fn("ExternalMcpHubService.assertHubAccess")(function* (
    scope: McpInvocationContext.McpInvocationScope,
    required: "read" | "exec",
  ) {
    const settings = yield* loadSettings;
    const access = yield* assertProfileAllows(settings.externalCodeMcp, scope, required);
    if (!settings.externalCodeMcp.mcpHubEnabled) {
      return yield* new OrchestratorMcpFailure({
        code: "capability_denied",
        message:
          "External local stdio MCP Hub is disabled in K3 Code Settings → Tools & automation → MCP → External Code MCP.",
      });
    }
    const allowed = collectAllowedStdioServers(settings);
    pruneDisallowed(allowed);
    return { settings, access, allowed };
  });

  const listServers = Effect.fn("ExternalMcpHubService.listServers")(function* (
    scope: McpInvocationContext.McpInvocationScope,
  ): Effect.fn.Return<ExternalMcpHubListServersResult, OrchestratorMcpFailure> {
    const { access, allowed } = yield* assertHubAccess(scope, "read");
    const servers: Array<ExternalMcpHubServerInfo> = allowed.map((server) => {
      const state = states.get(server.name);
      const isRunning = state?.client?.isAlive === true;
      const status: "idle" | "running" | "error" = isRunning
        ? "running"
        : state?.lastError !== undefined
          ? "error"
          : "idle";
      return {
        name: server.name,
        command: server.transport.command,
        status,
        cachedToolCount: state?.tools?.length ?? 0,
        ...(state?.lastError !== undefined ? { lastError: state.lastError } : {}),
      };
    });
    return {
      effectiveProfile: access.profile,
      pauseWrites: access.pauseWrites,
      servers,
    };
  });

  const searchTools = Effect.fn("ExternalMcpHubService.searchTools")(function* (
    scope: McpInvocationContext.McpInvocationScope,
    input: ExternalMcpHubSearchToolsInput,
  ): Effect.fn.Return<ExternalMcpHubSearchToolsResult, OrchestratorMcpFailure> {
    const { access, allowed } = yield* assertHubAccess(scope, "read");
    const canSpawnServers =
      scope.client?.access !== "read-only" &&
      scope.client?.linked !== true &&
      access.profile !== "readonly" &&
      access.allowExec &&
      !access.pauseWrites;
    const targets =
      input.server !== undefined && input.server.trim().length > 0
        ? allowed.filter((s) => s.name === input.server!.trim())
        : allowed;

    if (input.server !== undefined && input.server.trim().length > 0 && targets.length === 0) {
      return yield* new OrchestratorMcpFailure({
        code: "capability_denied",
        message: `Local stdio MCP server '${input.server.trim()}' is not enabled or not allowed for External Code MCP.`,
      });
    }

    const errors: Array<{ readonly server: string; readonly error: string }> = [];
    const candidates: Array<{
      readonly score: number;
      readonly match: ExternalMcpHubToolMatch;
    }> = [];

    const tokens = (input.query ?? "")
      .trim()
      .toLowerCase()
      .split(/\s+/u)
      .filter((t) => t.length > 0);

    for (const server of targets) {
      const existing = states.get(server.name);
      let tools =
        !input.refresh &&
        existing?.fingerprint === server.fingerprint &&
        existing.tools !== undefined
          ? existing.tools
          : undefined;

      if (tools === undefined) {
        if (!canSpawnServers) {
          errors.push({
            server: server.name,
            error: `Starting uncached local stdio MCP server '${server.name}' requires write/exec access (non-read-only, unpaused session).`,
          });
          continue;
        }
        const fetched = yield* ensureClient(server).pipe(
          Effect.flatMap((client) => client.listTools()),
          Effect.tap((list) =>
            Effect.sync(() => {
              const st = states.get(server.name);
              if (st) {
                st.tools = list;
                st.lastError = undefined;
              }
            }),
          ),
          Effect.catch((error) => {
            const safeError = redactSensitiveOutput(error.message);
            errors.push({ server: server.name, error: safeError });
            return Effect.succeed<ReadonlyArray<ExternalMcpToolDescriptor> | undefined>(undefined);
          }),
        );
        tools = fetched;
      }

      if (!tools) continue;
      for (const tool of tools) {
        const score = scoreToolMatch(server.name, tool, tokens);
        if (score <= 0) continue;
        candidates.push({
          score,
          match: {
            server: server.name,
            name: tool.name,
            ...(tool.description !== undefined
              ? { description: redactSensitiveOutput(tool.description) }
              : {}),
            ...(tool.inputSchema !== undefined ? { inputSchema: tool.inputSchema } : {}),
          },
        });
      }
    }

    candidates.sort(
      (a, b) =>
        b.score - a.score ||
        a.match.server.localeCompare(b.match.server) ||
        a.match.name.localeCompare(b.match.name),
    );

    const limit = Math.min(
      Math.max(1, Math.floor(input.limit ?? DEFAULT_SEARCH_LIMIT)),
      MAX_SEARCH_LIMIT,
    );
    const sliced = candidates.slice(0, limit).map((item) => item.match);
    return {
      tools: sliced,
      totalMatched: candidates.length,
      truncated: candidates.length > limit,
      errors,
    };
  });

  const callTool = Effect.fn("ExternalMcpHubService.callTool")(function* (
    scope: McpInvocationContext.McpInvocationScope,
    input: ExternalMcpHubCallToolInput,
  ): Effect.fn.Return<ExternalMcpHubCallToolResult, OrchestratorMcpFailure> {
    const { allowed } = yield* assertHubAccess(scope, "exec");
    const serverName = input.server.trim();
    const toolName = input.tool.trim();
    const target = allowed.find((s) => s.name === serverName);
    if (!target) {
      return yield* new OrchestratorMcpFailure({
        code: "capability_denied",
        message: `Local stdio MCP server '${serverName}' is not enabled or not allowed for External Code MCP.`,
      });
    }

    const timeoutMs = Math.min(
      Math.max(1000, Math.floor(input.timeoutMs ?? DEFAULT_CALL_TIMEOUT_MS)),
      MAX_CALL_TIMEOUT_MS,
    );

    const client = yield* ensureClient(target).pipe(
      Effect.mapError(
        (error) =>
          new OrchestratorMcpFailure({
            code: "orchestration_error",
            message: redactSensitiveOutput(error.message),
          }),
      ),
    );

    const result = yield* client.callTool(toolName, input.arguments ?? {}, timeoutMs).pipe(
      Effect.mapError(
        (error) =>
          new OrchestratorMcpFailure({
            code: "orchestration_error",
            message: redactSensitiveOutput(error.message),
          }),
      ),
    );

    const formatted = formatCallOutput(result.content, result.structuredContent);
    return {
      server: serverName,
      tool: toolName,
      isError: result.isError,
      output: formatted.output,
      truncated: formatted.truncated,
    };
  });

  return {
    listServers,
    searchTools,
    callTool,
  };
});

export const layer = Layer.effect(ExternalMcpHubService, make);
