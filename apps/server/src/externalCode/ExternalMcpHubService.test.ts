// oxlint-disable-next-line effecttsgo/node-builtin-import -- テスト用の一時ファイルをOS固有のパスで作成・検証する。
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- テスト用の一時ファイルをOS固有のパスで作成・検証する。
import * as NodePath from "node:path";

import { it } from "@effect/vitest";
import { EnvironmentId, McpServerName, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import { afterEach, describe, expect } from "vite-plus/test";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ExternalMcpHubService from "./ExternalMcpHubService.ts";

const FIXED_EPOCH_MS = 1_700_000_000_000;

const tempDirs: Array<string> = [];
const createDummyServerScript = () =>
  Effect.promise(async () => {
    const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "k3-ext-mcp-hub-"));
    tempDirs.push(dir);
    const scriptPath = NodePath.join(dir, "dummy-mcp.mjs");
    const script = `
let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buf += chunk;
  let idx;
  while ((idx = buf.indexOf("\\n")) !== -1) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      process.stdout.write(JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "dummy-stdio", version: "1.0.0" }
        }
      }) + "\\n");
    } else if (msg.method === "tools/list") {
      process.stdout.write(JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          tools: [
            {
              name: "echo_text",
              description: "Echo input text back with env tag",
              inputSchema: { type: "object", properties: { text: { type: "string" } } }
            },
            {
              name: "leak_secret",
              description: "Returns a string containing a secret token for redaction testing",
              inputSchema: { type: "object", properties: {} }
            }
          ]
        }
      }) + "\\n");
    } else if (msg.method === "tools/call") {
      const name = msg.params?.name;
      const args = msg.params?.arguments ?? {};
      if (name === "echo_text") {
        process.stdout.write(JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            content: [{ type: "text", text: "echo:" + (args.text ?? "") + "|tag=" + (process.env.DUMMY_TAG ?? "") }]
          }
        }) + "\\n");
      } else if (name === "leak_secret") {
        process.stdout.write(JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            content: [{ type: "text", text: "token=ghp_1234567890abcdefghij1234567890 AWS=AKIA1234567890ABCDEF" }]
          }
        }) + "\\n");
      } else {
        process.stdout.write(JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: -32602, message: "Unknown tool: " + name }
        }) + "\\n");
      }
    }
  }
});
`;
    await NodeFSP.writeFile(scriptPath, script, "utf8");
    return scriptPath;
  });

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await NodeFSP.rm(dir, { recursive: true, force: true });
  }
});

const makeScope = (
  access: "read-only" | "auto" | "full-access" = "auto",
): McpInvocationContext.McpInvocationScope => ({
  environmentId: EnvironmentId.make("env-test"),
  capabilities: new Set(["orchestration"]),
  issuedAt: FIXED_EPOCH_MS,
  requestNamespace: "client:test",
  thread: undefined,
  externalCodeProfile: "standard",
  externalMcpHubEnabled: true,
  client: {
    sessionId: "sess-test",
    label: "Gemini Web",
    access,
  },
});

const buildTestLayer = (settingsOverrides: Parameters<typeof ServerSettings.layerTest>[0]) =>
  ExternalMcpHubService.layer.pipe(Layer.provide(ServerSettings.layerTest(settingsOverrides)));

describe("ExternalMcpHubService", () => {
  it.effect(
    "lists only allowed stdio servers, searches tools, calls tools, and redacts secret outputs",
    () =>
      Effect.gen(function* () {
        const scriptPath = yield* createDummyServerScript();
        const layer = buildTestLayer({
          externalCodeMcp: {
            profile: "standard",
            pauseWrites: false,
            allowedProjectIds: [],
            mcpHubEnabled: true,
            allowedMcpServers: [McpServerName.make("dummy")],
          },
          mcpServers: {
            dummy: {
              enabled: true,
              transport: {
                type: "stdio",
                command: process.execPath,
                args: [scriptPath],
                env: [{ name: "DUMMY_TAG", value: "ok-env", sensitive: false }],
              },
            },
            unlisted: {
              enabled: true,
              transport: {
                type: "stdio",
                command: process.execPath,
                args: [scriptPath],
                env: [],
              },
            },
            remote_http: {
              enabled: true,
              transport: {
                type: "http",
                url: "https://example.com/mcp",
                headers: [],
              },
            },
          },
        });

        const scope = makeScope("auto");

        const [listed, searched, echoResult, secretResult, blockedCall] = yield* Effect.gen(
          function* () {
            const hub = yield* ExternalMcpHubService.ExternalMcpHubService;
            const listRes = yield* hub.listServers(scope);
            const searchRes = yield* hub.searchTools(scope, { query: "echo" });
            const echoRes = yield* hub.callTool(scope, {
              server: "dummy",
              tool: "echo_text",
              arguments: { text: "hello" },
            });
            const secretRes = yield* hub.callTool(scope, {
              server: "dummy",
              tool: "leak_secret",
            });
            const deniedRes = yield* Effect.result(
              hub.callTool(scope, { server: "unlisted", tool: "echo_text" }),
            );
            return [listRes, searchRes, echoRes, secretRes, deniedRes] as const;
          },
        ).pipe(Effect.provide(layer));

        expect(listed.servers.map((s) => s.name)).toEqual(["dummy"]);
        expect(searched.errors).toEqual([]);
        expect(searched.tools.map((t) => `${t.server}:${t.name}`)).toEqual(["dummy:echo_text"]);
        expect(echoResult.isError).toBe(false);
        expect(echoResult.output).toBe("echo:hello|tag=ok-env");
        expect(secretResult.output).not.toContain("ghp_1234567890");
        expect(secretResult.output).not.toContain("AKIA1234567890ABCDEF");
        expect(secretResult.output).toContain("[REDACTED_GITHUB_TOKEN]");
        expect(secretResult.output).toContain("[REDACTED_AWS_KEY]");
        expect(Result.isFailure(blockedCall)).toBe(true);
      }),
  );

  it.effect(
    "enforces mcpHubEnabled, pauseWrites, and read-only session restrictions on tool calls",
    () =>
      Effect.gen(function* () {
        const scriptPath = yield* createDummyServerScript();
        const baseMcpServers = {
          dummy: {
            enabled: true,
            transport: {
              type: "stdio" as const,
              command: process.execPath,
              args: [scriptPath],
              env: [],
            },
          },
        };

        const disabledLayer = buildTestLayer({
          externalCodeMcp: {
            profile: "standard",
            pauseWrites: false,
            allowedProjectIds: [],
            mcpHubEnabled: false,
            allowedMcpServers: [McpServerName.make("dummy")],
          },
          mcpServers: baseMcpServers,
        });

        const disabledRes = yield* ExternalMcpHubService.ExternalMcpHubService.pipe(
          Effect.flatMap((hub) => hub.listServers(makeScope("auto"))),
          Effect.result,
          Effect.provide(disabledLayer),
        );
        expect(Result.isFailure(disabledRes)).toBe(true);

        const pausedLayer = buildTestLayer({
          externalCodeMcp: {
            profile: "standard",
            pauseWrites: true,
            allowedProjectIds: [],
            mcpHubEnabled: true,
            allowedMcpServers: [McpServerName.make("dummy")],
          },
          mcpServers: baseMcpServers,
        });

        const [pausedList, pausedCall, readonlyCall] = yield* Effect.gen(function* () {
          const hub = yield* ExternalMcpHubService.ExternalMcpHubService;
          const list = yield* hub.listServers(makeScope("auto"));
          const callPaused = yield* Effect.result(
            hub.callTool(makeScope("auto"), { server: "dummy", tool: "echo_text" }),
          );
          const callReadonly = yield* Effect.result(
            hub.callTool(makeScope("read-only"), { server: "dummy", tool: "echo_text" }),
          );
          return [list, callPaused, callReadonly] as const;
        }).pipe(Effect.provide(pausedLayer));

        expect(pausedList.servers).toHaveLength(1);
        expect(Result.isFailure(pausedCall)).toBe(true);
        expect(Result.isFailure(readonlyCall)).toBe(true);
      }),
  );

  it.effect("gates hub tools via hiddenUnlessExternalMcpHubEnabled", () =>
    Effect.gen(function* () {
      const enabledScope = makeScope("auto");
      const hubOffScope: McpInvocationContext.McpInvocationScope = {
        ...enabledScope,
        externalMcpHubEnabled: false,
      };
      const profileOffScope: McpInvocationContext.McpInvocationScope = {
        ...enabledScope,
        externalCodeProfile: "off",
      };
      const threadScope: McpInvocationContext.McpInvocationScope = {
        ...enabledScope,
        thread: {
          threadId: ThreadId.make("thread-1"),
          providerSessionId: "ps-1",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
      };

      const onEnabled = yield* Effect.sync(
        McpInvocationContext.hiddenUnlessExternalMcpHubEnabled,
      ).pipe(Effect.provideService(McpInvocationContext.McpInvocationContext, enabledScope));
      const onHubOff = yield* Effect.sync(
        McpInvocationContext.hiddenUnlessExternalMcpHubEnabled,
      ).pipe(Effect.provideService(McpInvocationContext.McpInvocationContext, hubOffScope));
      const onProfileOff = yield* Effect.sync(
        McpInvocationContext.hiddenUnlessExternalMcpHubEnabled,
      ).pipe(Effect.provideService(McpInvocationContext.McpInvocationContext, profileOffScope));
      const onThread = yield* Effect.sync(
        McpInvocationContext.hiddenUnlessExternalMcpHubEnabled,
      ).pipe(Effect.provideService(McpInvocationContext.McpInvocationContext, threadScope));

      expect(onEnabled).toBe(true);
      expect(onHubOff).toBe(false);
      expect(onProfileOff).toBe(false);
      expect(onThread).toBe(false);
    }),
  );

  it.effect("blocks read-only clients from spawning uncached stdio servers in searchTools", () =>
    Effect.gen(function* () {
      const scriptPath = yield* createDummyServerScript();
      const layer = buildTestLayer({
        externalCodeMcp: {
          profile: "standard",
          pauseWrites: false,
          allowedProjectIds: [],
          mcpHubEnabled: true,
          allowedMcpServers: [McpServerName.make("dummy")],
        },
        mcpServers: {
          dummy: {
            enabled: true,
            transport: {
              type: "stdio",
              command: process.execPath,
              args: [scriptPath],
              env: [],
            },
          },
        },
      });
      const res = yield* ExternalMcpHubService.ExternalMcpHubService.pipe(
        Effect.flatMap((hub) => hub.searchTools(makeScope("read-only"), { query: "echo" })),
        Effect.provide(layer),
      );
      expect(res.tools).toEqual([]);
      expect(res.errors[0]?.server).toBe("dummy");
      expect(res.errors[0]?.error).toMatch(/write\/exec access/i);
    }),
  );
});
