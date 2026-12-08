// @effect-diagnostics-next-line nodeBuiltinImport:off -- Long-lived interactive stdio MCP child process managed across requests.
import * as NodeChildProcess from "node:child_process";

import type {
  ComputerUseMcpCallResult,
  ComputerUseMcpImage,
  ComputerUsePermissions,
  ComputerUseToolSummary,
} from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as ProcessRunner from "../processRunner.ts";
import { CUA_NO_TELEMETRY_ENV } from "./ComputerUseToolchain.ts";

export interface DriverToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
}

export class ComputerUseDriverError extends Schema.TaggedError<ComputerUseDriverError>()(
  "ComputerUseDriverError",
  {
    operation: Schema.String,
    reason: Schema.Literals(["spawn_failed", "rpc_failed", "timeout", "doctor_failed", "stopped"]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "spawn_failed":
        return `Could not start the managed desktop automation driver for ${this.operation}.`;
      case "timeout":
        return `Desktop automation operation "${this.operation}" timed out.`;
      case "doctor_failed":
        return "Desktop automation diagnostics failed.";
      case "stopped":
        return "Desktop automation driver stopped before finishing the request.";
      case "rpc_failed":
        return `Desktop automation operation "${this.operation}" failed.`;
    }
  }
}

interface PendingRpcCall {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

const CALL_TIMEOUT_MS = 60_000;
const INIT_TIMEOUT_MS = 15_000;
const MAX_STDERR_TAIL_CHARS = 2_048;
const MAX_STDOUT_BUFFER_CHARS = 16 * 1024 * 1024;
const BLOCKED_DRIVER_ENV_KEYS = new Set([
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "MISTRAL_API_KEY",
  "OPENDESIGN_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "OPENROUTER_API_KEY",
]);

function sanitizeDriverEnv(): Record<string, string> {
  const sanitized: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    const upper = key.toUpperCase();
    if (
      upper.startsWith("K3CODE_") ||
      upper.startsWith("T3_") ||
      upper.startsWith("J3CODE_") ||
      upper.startsWith("K3_RELAY_") ||
      BLOCKED_DRIVER_ENV_KEYS.has(upper)
    ) {
      continue;
    }
    sanitized[key] = value;
  }
  return { ...sanitized, ...CUA_NO_TELEMETRY_ENV };
}

interface JsonRpcResponse {
  readonly id?: number;
  readonly result?: unknown;
  readonly error?: { readonly code?: number; readonly message?: string };
}

export function extractMcpToolCallResult(raw: unknown): ComputerUseMcpCallResult {
  if (raw === null || typeof raw !== "object") {
    return { text: String(raw ?? ""), images: [], isError: false };
  }
  const obj = raw as {
    readonly content?: unknown;
    readonly isError?: unknown;
    readonly structuredContent?: unknown;
  };
  const isError = obj.isError === true;
  const textParts: Array<string> = [];
  const images: Array<ComputerUseMcpImage> = [];

  if (Array.isArray(obj.content)) {
    for (const block of obj.content) {
      if (block === null || typeof block !== "object") continue;
      const item = block as Record<string, unknown>;
      if (item.type === "text" && typeof item.text === "string") {
        textParts.push(item.text);
      } else if (
        item.type === "image" &&
        typeof item.data === "string" &&
        typeof item.mimeType === "string"
      ) {
        images.push({ data: item.data, mimeType: item.mimeType });
      }
    }
  }

  if (textParts.length === 0 && obj.structuredContent !== undefined) {
    textParts.push(JSON.stringify(obj.structuredContent));
  }

  return {
    text: textParts.join("\n"),
    images,
    isError,
  };
}

export function parseDoctorPermissions(rawJson: string): ComputerUsePermissions | null {
  try {
    const parsed = JSON.parse(rawJson) as {
      readonly ok?: boolean;
      readonly probes?: ReadonlyArray<{
        readonly label?: string;
        readonly status?: string;
        readonly message?: string;
      }>;
    };
    if (parsed === null || typeof parsed !== "object" || !Array.isArray(parsed.probes)) {
      return null;
    }
    const probes = parsed.probes;
    let accessibility: ComputerUsePermissions["accessibility"] = "not_applicable";
    let screenRecording: ComputerUsePermissions["screenRecording"] = "not_applicable";
    let interactiveDesktop: ComputerUsePermissions["interactiveDesktop"] = "not_applicable";
    const warnings: Array<string> = [];

    for (const probe of probes) {
      const label = (probe.label ?? "").toLowerCase();
      const status = (probe.status ?? "").toLowerCase();
      const message = probe.message ?? "";
      const mapped =
        status === "ok"
          ? "granted"
          : status === "fail" || status === "error"
            ? "denied"
            : "unknown";
      if (label.includes("accessibility") || label.includes("ui automation")) {
        accessibility = mapped;
        if (status !== "ok" && message) warnings.push(message);
      } else if (label.includes("screen recording") || label.includes("screen capture")) {
        screenRecording = mapped;
        if (status !== "ok" && message) warnings.push(message);
      } else if (label.includes("interactive session") || label.includes("desktop")) {
        interactiveDesktop = mapped;
        if (status !== "ok" && message) warnings.push(message);
      }
    }

    return {
      accessibility,
      screenRecording,
      interactiveDesktop,
      ...(warnings.length > 0 ? { guidance: warnings.join(" ") } : {}),
    };
  } catch {
    return null;
  }
}

export class ManagedCuaDriverProcess {
  private child: NodeChildProcess.ChildProcessWithoutNullStreams | null = null;
  private binaryPath: string | null = null;
  private initialized = false;
  private initPromise: Promise<void> | null = null;
  private spawnGeneration = 0;
  private nextId = 1;
  private buffer = "";
  private stderrTail = "";
  private readonly pending = new Map<number, PendingRpcCall>();
  private cachedTools: ReadonlyArray<DriverToolDefinition> | null = null;
  private readonly onExitCallback?: (() => void) | undefined;

  constructor(options?: { readonly onExit?: () => void }) {
    this.onExitCallback = options?.onExit;
  }

  get isRunning(): boolean {
    return this.child !== null && this.child.exitCode === null && !this.child.killed;
  }

  private rejectAllPending(reason: string): void {
    const error = new Error(reason);
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.pending.clear();
  }

  private resetState(reason: string): void {
    this.initialized = false;
    this.initPromise = null;
    this.cachedTools = null;
    this.buffer = "";
    this.stderrTail = "";
    this.binaryPath = null;
    this.child = null;
    this.rejectAllPending(reason);
  }

  private handleStdoutChunk(chunk: string): void {
    if (this.buffer.length + chunk.length > MAX_STDOUT_BUFFER_CHARS) {
      this.stop();
      return;
    }
    this.buffer += chunk;
    let newlineIndex = this.buffer.indexOf("\n");
    while (newlineIndex !== -1) {
      const line = this.buffer.slice(0, newlineIndex).trim();
      this.buffer = this.buffer.slice(newlineIndex + 1);
      if (line.length > 0) {
        this.handleLine(line);
      }
      newlineIndex = this.buffer.indexOf("\n");
    }
  }

  private handleStderrChunk(chunk: string): void {
    const combined = this.stderrTail + chunk;
    this.stderrTail =
      combined.length > MAX_STDERR_TAIL_CHARS
        ? combined.slice(combined.length - MAX_STDERR_TAIL_CHARS)
        : combined;
  }

  private handleLine(line: string): void {
    let msg: JsonRpcResponse;
    try {
      msg = JSON.parse(line) as JsonRpcResponse;
    } catch {
      return;
    }
    if (typeof msg.id !== "number") return;
    const entry = this.pending.get(msg.id);
    if (!entry) return;
    this.pending.delete(msg.id);
    clearTimeout(entry.timer);
    if (msg.error) {
      entry.reject(new Error(msg.error.message ?? `MCP error ${msg.error.code ?? "unknown"}`));
    } else {
      entry.resolve(msg.result);
    }
  }

  private sendRaw(payload: Record<string, unknown>): void {
    if (!this.child || this.child.exitCode !== null || this.child.killed) {
      throw new Error("cua-driver process is not running.");
    }
    this.child.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  private rpc(method: string, params: unknown, timeoutMs: number): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      // @effect-diagnostics-next-line globalTimers:off -- Per-request timeout on Promise-based stdio JSON-RPC bridge.
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`TIMEOUT:${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.sendRaw({ jsonrpc: "2.0", id, method, params });
      } catch (error) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private async ensureReady(binaryPath: string): Promise<void> {
    if (this.initialized && this.isRunning && this.binaryPath === binaryPath) {
      return;
    }
    if (this.binaryPath !== null && this.binaryPath !== binaryPath) {
      this.stop();
    }
    if (this.initPromise) {
      return this.initPromise;
    }

    const generation = ++this.spawnGeneration;
    const currentInit = (async () => {
      this.binaryPath = binaryPath;
      const child = NodeChildProcess.spawn(binaryPath, ["mcp"], {
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        env: sanitizeDriverEnv(),
      });
      this.child = child;
      // Prevent unhandled EPIPE errors on stdin if the child exits mid-write.
      child.stdin.on("error", () => {});
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        if (this.child === child) this.handleStdoutChunk(chunk);
      });
      // Always drain stderr so OS pipe backpressure can never stall cua-driver.
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk: string) => {
        if (this.child === child) this.handleStderrChunk(chunk);
      });
      child.on("exit", (code, signal) => {
        if (this.child === child) {
          this.resetState(
            `STOPPED:exited (${signal ? `signal ${signal}` : `code ${code ?? "unknown"}`})`,
          );
          this.onExitCallback?.();
        }
      });
      child.on("error", (error) => {
        if (this.child === child) {
          this.resetState(`SPAWN:${error.message}`);
          this.onExitCallback?.();
        }
      });

      await this.rpc(
        "initialize",
        {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "k3-code", version: "1.0.0" },
        },
        INIT_TIMEOUT_MS,
      );
      if (this.spawnGeneration !== generation || this.child !== child) {
        throw new Error("STOPPED:superseded");
      }
      this.sendRaw({ jsonrpc: "2.0", method: "notifications/initialized", params: {} });
      this.initialized = true;
    })().catch((error) => {
      if (this.spawnGeneration === generation) {
        this.stop();
      }
      throw error;
    });

    this.initPromise = currentInit;
    try {
      await currentInit;
    } finally {
      if (this.initPromise === currentInit) {
        this.initPromise = null;
      }
    }
  }

  private classifyError(operation: string, cause: unknown): ComputerUseDriverError {
    const raw = cause instanceof Error ? cause.message : "";
    const reason: ComputerUseDriverError["reason"] = raw.startsWith("TIMEOUT:")
      ? "timeout"
      : raw.startsWith("SPAWN:")
        ? "spawn_failed"
        : raw.startsWith("STOPPED:")
          ? "stopped"
          : "rpc_failed";
    return new ComputerUseDriverError({ operation, reason, cause });
  }

  listTools(
    binaryPath: string,
  ): Effect.Effect<ReadonlyArray<DriverToolDefinition>, ComputerUseDriverError> {
    return Effect.tryPromise({
      try: async () => {
        await this.ensureReady(binaryPath);
        if (this.cachedTools) return this.cachedTools;
        const result = (await this.rpc("tools/list", {}, INIT_TIMEOUT_MS)) as {
          readonly tools?: ReadonlyArray<{
            readonly name?: string;
            readonly description?: string;
            readonly inputSchema?: Record<string, unknown>;
          }>;
        };
        const tools: Array<DriverToolDefinition> = [];
        for (const entry of result?.tools ?? []) {
          if (typeof entry.name !== "string") continue;
          tools.push({
            name: entry.name,
            description: typeof entry.description === "string" ? entry.description : "",
            inputSchema:
              entry.inputSchema && typeof entry.inputSchema === "object" ? entry.inputSchema : {},
          });
        }
        this.cachedTools = tools;
        return tools;
      },
      catch: (cause) => this.classifyError("tools/list", cause),
    });
  }

  callTool(
    binaryPath: string,
    tool: string,
    args?: Record<string, unknown>,
  ): Effect.Effect<ComputerUseMcpCallResult, ComputerUseDriverError> {
    return Effect.tryPromise({
      try: async () => {
        await this.ensureReady(binaryPath);
        const result = await this.rpc(
          "tools/call",
          {
            name: tool,
            arguments: args ?? {},
          },
          CALL_TIMEOUT_MS,
        );
        return extractMcpToolCallResult(result);
      },
      catch: (cause) => this.classifyError(tool, cause),
    });
  }

  stop(): void {
    this.spawnGeneration += 1;
    const child = this.child;
    this.resetState("STOPPED:stopped");
    if (child && child.exitCode === null && !child.killed) {
      try {
        child.kill();
        // @effect-diagnostics-next-line globalTimers:off -- Unreferenced teardown timer escalates stop() to SIGKILL if the child ignores graceful exit.
        const killTimer = setTimeout(() => {
          try {
            if (child.exitCode === null) {
              child.kill("SIGKILL");
            }
          } catch {
            // Ignore SIGKILL failures if the process already exited.
          }
        }, 1_000);
        killTimer.unref();
      } catch {
        // Ignore kill failures on already-exited processes.
      }
    }
  }
}

export function summarizeDriverTools(
  tools: ReadonlyArray<DriverToolDefinition>,
): ReadonlyArray<ComputerUseToolSummary> {
  return tools.map((tool) => ({
    name: tool.name,
    description:
      tool.description.length > 140 ? `${tool.description.slice(0, 137)}...` : tool.description,
  }));
}

export const runDriverDoctor = Effect.fn("ComputerUseDriverClient.runDriverDoctor")(function* (
  processRunner: ProcessRunner.ProcessRunner["Service"],
  binaryPath: string,
) {
  const result = yield* processRunner
    .run({
      command: binaryPath,
      args: ["doctor", "--json"],
      env: { ...process.env, ...CUA_NO_TELEMETRY_ENV },
      timeout: Duration.seconds(15),
    })
    .pipe(
      Effect.mapError(
        (cause) =>
          new ComputerUseDriverError({
            operation: "doctor",
            reason: "doctor_failed",
            cause,
          }),
      ),
    );
  const parsed = parseDoctorPermissions(result.stdout);
  if (parsed === null) {
    return yield* new ComputerUseDriverError({
      operation: "doctor",
      reason: "doctor_failed",
    });
  }
  return parsed;
});
