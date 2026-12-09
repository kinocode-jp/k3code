// @effect-diagnostics nodeBuiltinImport:off globalJsonInEffect:off globalTimers:off
import * as NodeChildProcess from "node:child_process";

import {
  McpServerName,
  type McpServerVariable,
  type McpStdioTransport,
  type ResolvedMcpServer,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import { windowsSystem32Path } from "@t3tools/shared/windowsSystem";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { expandEnvironmentReferences } from "../mcp/mcpEnvironmentReferences.ts";
import { redactSensitiveOutput } from "./ExternalCodeSecurity.ts";

export class ExternalMcpStdioError extends Schema.TaggedError<ExternalMcpStdioError>()(
  "ExternalMcpStdioError",
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

const isExternalMcpStdioError = Schema.is(ExternalMcpStdioError);

const toStdioError = (error: unknown): ExternalMcpStdioError =>
  isExternalMcpStdioError(error)
    ? error
    : new ExternalMcpStdioError({
        message: error instanceof Error ? error.message : String(error),
        cause: error,
      });

const MCP_PROTOCOL_VERSION = "2025-06-18";
const INITIALIZE_TIMEOUT_MS = 15_000;
const LIST_TOOLS_TIMEOUT_MS = 15_000;
const MAX_LIST_PAGES = 10;
const MAX_STDERR_BYTES = 4096;
const MAX_STDOUT_BUFFER_BYTES = 8 * 1024 * 1024;
const CLOSE_GRACE_MS = 1500;

export function truncateUtf8ToBytes(text: string, maxBytes: number): string {
  const bytes = Buffer.from(text, "utf8");
  if (bytes.byteLength <= maxBytes) return text;
  // { stream: true } omits an incomplete trailing multi-byte UTF-8 sequence instead of inserting U+FFFD.
  return new TextDecoder("utf-8").decode(bytes.subarray(0, maxBytes), { stream: true });
}

export interface ExternalMcpToolDescriptor {
  readonly name: string;
  readonly description?: string | undefined;
  readonly inputSchema?: unknown;
}

export interface ExternalMcpCallResult {
  readonly content: ReadonlyArray<unknown>;
  readonly structuredContent?: unknown;
  readonly isError: boolean;
}

interface JsonRpcResponse {
  readonly jsonrpc?: unknown;
  readonly id?: unknown;
  readonly method?: unknown;
  readonly result?: unknown;
  readonly error?: {
    readonly code?: unknown;
    readonly message?: unknown;
    readonly data?: unknown;
  };
}

interface PendingRequest {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

export function resolveStdioTransport(
  serverName: string,
  transport: McpStdioTransport,
  baseEnv: NodeJS.ProcessEnv = process.env,
): {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly env: NodeJS.ProcessEnv;
} {
  const server: ResolvedMcpServer = {
    name: McpServerName.make(serverName),
    transport,
  };
  const { servers, missing } = expandEnvironmentReferences([server], (name) => baseEnv[name]);
  const expanded = servers[0];
  if (expanded === undefined || expanded.transport.type !== "stdio") {
    throw new ExternalMcpStdioError({
      message: `stdio MCP '${serverName}' is missing required environment variable(s): ${missing.join(", ")}`,
    });
  }
  const env: NodeJS.ProcessEnv = { ...baseEnv };
  for (const variable of expanded.transport.env) {
    if (variable.value.length > 0 || !variable.valueRedacted) {
      env[variable.name] = variable.value;
    }
  }
  return {
    command: expanded.transport.command,
    args: expanded.transport.args,
    env,
  };
}

export function resolveStdioEnv(
  variables: ReadonlyArray<McpServerVariable>,
  baseEnv: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  return resolveStdioTransport(
    "stdio",
    { type: "stdio", command: "", args: [], env: variables },
    baseEnv,
  ).env;
}

export function stdioTransportFingerprint(transport: McpStdioTransport): string {
  return JSON.stringify({
    command: transport.command,
    args: transport.args,
    env: transport.env.map((v) => ({ name: v.name, value: v.value })),
  });
}

export class ExternalMcpStdioClient {
  private readonly child: NodeChildProcess.ChildProcessWithoutNullStreams;
  private readonly pending = new Map<number, PendingRequest>();
  private nextId = 1;
  private stdoutBuffer = "";
  private stderrTail = "";
  private closed = false;
  private killTimer: ReturnType<typeof setTimeout> | undefined = undefined;

  readonly fingerprint: string;
  readonly serverName: string;
  private readonly platform: NodeJS.Platform;
  private readonly hostEnv: NodeJS.ProcessEnv;

  private constructor(
    serverName: string,
    fingerprint: string,
    platform: NodeJS.Platform,
    hostEnv: NodeJS.ProcessEnv,
    child: NodeChildProcess.ChildProcessWithoutNullStreams,
  ) {
    this.serverName = serverName;
    this.fingerprint = fingerprint;
    this.platform = platform;
    this.hostEnv = hostEnv;
    this.child = child;

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => this.handleStdoutChunk(chunk));

    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-MAX_STDERR_BYTES);
    });

    child.on("error", (error) => {
      this.failAllPending(
        new Error(`stdio MCP '${this.serverName}' spawn error: ${error.message}`),
      );
    });

    child.on("exit", (code, signal) => {
      if (this.killTimer !== undefined) {
        clearTimeout(this.killTimer);
        this.killTimer = undefined;
      }
      const detail = this.stderrTail.trim();
      const suffix = detail.length > 0 ? ` (${redactSensitiveOutput(detail).slice(-400)})` : "";
      this.failAllPending(
        new Error(
          `stdio MCP '${this.serverName}' exited (code=${String(code)}, signal=${String(signal)})${suffix}`,
        ),
      );
    });
  }

  get isAlive(): boolean {
    return !this.closed && this.child.exitCode === null && !this.child.killed;
  }

  static connect = Effect.fn("ExternalMcpStdioClient.connect")(function* (
    serverName: string,
    transport: McpStdioTransport,
  ) {
    const platform = yield* HostProcess.Platform;
    const hostEnv = yield* HostProcess.Environment;
    const fingerprint = stdioTransportFingerprint(transport);
    const resolved = yield* Effect.try({
      try: () => resolveStdioTransport(serverName, transport, hostEnv),
      catch: toStdioError,
    });
    const spawnCmd = yield* resolveSpawnCommand(resolved.command, resolved.args, {
      env: resolved.env,
    });
    return yield* Effect.tryPromise({
      try: async () => {
        const child = NodeChildProcess.spawn(spawnCmd.command, [...spawnCmd.args], {
          stdio: ["pipe", "pipe", "pipe"],
          env: resolved.env,
          shell: spawnCmd.shell,
          detached: platform !== "win32",
          windowsHide: true,
        });
        const client = new ExternalMcpStdioClient(
          serverName,
          fingerprint,
          platform,
          hostEnv,
          child,
        );
        try {
          await client.request(
            "initialize",
            {
              protocolVersion: MCP_PROTOCOL_VERSION,
              capabilities: {},
              clientInfo: {
                name: "k3-external-mcp-hub",
                version: "1.0.0",
              },
            },
            INITIALIZE_TIMEOUT_MS,
          );
          client.notify("notifications/initialized", {});
          return client;
        } catch (error) {
          client.close();
          throw error;
        }
      },
      catch: toStdioError,
    });
  });

  listTools(): Effect.Effect<ReadonlyArray<ExternalMcpToolDescriptor>, ExternalMcpStdioError> {
    return Effect.tryPromise({
      try: async () => {
        const tools: Array<ExternalMcpToolDescriptor> = [];
        let cursor: string | undefined;
        for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
          const result = await this.request(
            "tools/list",
            cursor === undefined ? {} : { cursor },
            LIST_TOOLS_TIMEOUT_MS,
          );
          if (typeof result !== "object" || result === null) break;
          const record = result as {
            readonly tools?: unknown;
            readonly nextCursor?: unknown;
          };
          if (Array.isArray(record.tools)) {
            for (const entry of record.tools) {
              if (typeof entry !== "object" || entry === null) continue;
              const item = entry as {
                readonly name?: unknown;
                readonly description?: unknown;
                readonly inputSchema?: unknown;
              };
              if (typeof item.name !== "string" || item.name.length === 0) continue;
              tools.push({
                name: item.name,
                ...(typeof item.description === "string" ? { description: item.description } : {}),
                ...(item.inputSchema !== undefined ? { inputSchema: item.inputSchema } : {}),
              });
            }
          }
          if (typeof record.nextCursor === "string" && record.nextCursor.length > 0) {
            cursor = record.nextCursor;
          } else {
            break;
          }
        }
        return tools;
      },
      catch: toStdioError,
    });
  }

  callTool(
    toolName: string,
    args: Readonly<Record<string, unknown>>,
    timeoutMs: number,
  ): Effect.Effect<ExternalMcpCallResult, ExternalMcpStdioError> {
    return Effect.tryPromise({
      try: async () => {
        const result = await this.request(
          "tools/call",
          {
            name: toolName,
            arguments: args,
          },
          timeoutMs,
        );
        if (typeof result !== "object" || result === null) {
          return { content: [], isError: false };
        }
        const record = result as {
          readonly content?: unknown;
          readonly structuredContent?: unknown;
          readonly isError?: unknown;
        };
        return {
          content: Array.isArray(record.content) ? record.content : [],
          ...(record.structuredContent !== undefined
            ? { structuredContent: record.structuredContent }
            : {}),
          isError: record.isError === true,
        };
      },
      catch: toStdioError,
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.failAllPending(new Error(`stdio MCP '${this.serverName}' connection closed.`));
    try {
      this.child.stdin.end();
    } catch {
      // Ignore already-closed stdin.
    }
    const pid = this.child.pid;
    const isWindows = this.platform === "win32";
    if (this.child.exitCode === null && !this.child.killed) {
      if (isWindows) {
        // Windows child.kill() ends cmd.exe immediately before taskkill can reap grandchildren.
        if (pid !== undefined) {
          const taskkill = NodeChildProcess.spawn(
            windowsSystem32Path(this.hostEnv, "taskkill.exe"),
            ["/PID", String(pid), "/T", "/F"],
            { stdio: "ignore", windowsHide: true },
          );
          const fallbackKill = () => {
            try {
              if (this.child.exitCode === null && !this.child.killed) {
                this.child.kill();
              }
            } catch {
              // Ignore kill errors on exited processes.
            }
          };
          taskkill.once("error", fallbackKill);
          taskkill.once("exit", (code) => {
            if (code !== 0) fallbackKill();
          });
        } else {
          try {
            this.child.kill();
          } catch {
            // Ignore kill errors on exited processes.
          }
        }
        return;
      }
      try {
        if (pid !== undefined) {
          process.kill(-pid, "SIGTERM");
        } else {
          this.child.kill();
        }
      } catch {
        // Ignore kill errors on exited processes.
      }
      if (pid !== undefined) {
        this.killTimer = setTimeout(() => {
          this.killTimer = undefined;
          if (this.child.exitCode !== null) return;
          try {
            process.kill(-pid, "SIGKILL");
          } catch {
            try {
              this.child.kill("SIGKILL");
            } catch {
              // Ignore exited process group.
            }
          }
        }, CLOSE_GRACE_MS);
        this.killTimer.unref?.();
      }
    }
  }

  private handleStdoutChunk(chunk: string): void {
    if (
      Buffer.byteLength(this.stdoutBuffer, "utf8") + Buffer.byteLength(chunk, "utf8") >
      MAX_STDOUT_BUFFER_BYTES
    ) {
      this.stdoutBuffer = "";
      this.stderrTail =
        `${this.stderrTail}\n[stdout exceeded ${MAX_STDOUT_BUFFER_BYTES} bytes limit]`.slice(
          -MAX_STDERR_BYTES,
        );
      this.close();
      return;
    }
    this.stdoutBuffer += chunk;
    let newlineIndex = this.stdoutBuffer.indexOf("\n");
    while (newlineIndex !== -1) {
      const line = this.stdoutBuffer.slice(0, newlineIndex).trim();
      this.stdoutBuffer = this.stdoutBuffer.slice(newlineIndex + 1);
      if (line.length > 0) {
        this.handleLine(line);
      }
      newlineIndex = this.stdoutBuffer.indexOf("\n");
    }
  }

  private handleLine(line: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      // Ignore non-JSON log lines written to stdout by noisy MCP servers.
      return;
    }
    if (typeof parsed !== "object" || parsed === null) return;
    const msg = parsed as JsonRpcResponse;

    if (typeof msg.method === "string" && msg.id !== undefined) {
      if (msg.method === "ping") {
        this.writeMessage({ jsonrpc: "2.0", id: msg.id, result: {} });
      } else {
        this.writeMessage({
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: -32601, message: "Method not found" },
        });
      }
      return;
    }

    if (typeof msg.id === "number") {
      const pending = this.pending.get(msg.id);
      if (!pending) return;
      this.pending.delete(msg.id);
      clearTimeout(pending.timer);
      if (msg.error !== undefined) {
        const message =
          typeof msg.error.message === "string" ? msg.error.message : "MCP JSON-RPC error";
        pending.reject(new Error(message));
      } else {
        pending.resolve(msg.result);
      }
    }
  }

  private notify(method: string, params: unknown): void {
    if (!this.isAlive) return;
    this.writeMessage({ jsonrpc: "2.0", method, params });
  }

  private request(method: string, params: unknown, timeoutMs: number): Promise<unknown> {
    if (!this.isAlive) {
      return Promise.reject(new Error(`stdio MCP '${this.serverName}' is not running.`));
    }
    const id = this.nextId;
    this.nextId += 1;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.close();
        reject(
          new Error(
            `stdio MCP '${this.serverName}' timed out on '${method}' after ${timeoutMs}ms.`,
          ),
        );
      }, timeoutMs);
      timer.unref?.();

      this.pending.set(id, { resolve, reject, timer });
      try {
        this.writeMessage({ jsonrpc: "2.0", id, method, params });
      } catch (error) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private writeMessage(payload: unknown): void {
    if (this.closed || !this.child.stdin.writable) {
      throw new Error(`stdio MCP '${this.serverName}' stdin is not writable.`);
    }
    this.child.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  private failAllPending(error: Error): void {
    this.closed = true;
    for (const [, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }
}
