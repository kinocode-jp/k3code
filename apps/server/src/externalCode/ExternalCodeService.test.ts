// oxlint-disable-next-line effecttsgo/node-builtin-import -- テスト用の一時ファイルをOS固有のパスで作成・検証する。
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- テスト用の一時ファイルをOS固有のパスで作成・検証する。
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { afterEach, describe, expect } from "vite-plus/test";

import * as ServerConfig from "../config.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as KnownWorkspaces from "../workspace/KnownWorkspaces.ts";
import * as ExternalCodeService from "./ExternalCodeService.ts";

const swapDisableNativeAcceleratorsEnv = (next: string | undefined): string | undefined => {
  const prev = process.env.J3CODE_DISABLE_NATIVE_ACCELERATORS;
  if (next === undefined) {
    delete process.env.J3CODE_DISABLE_NATIVE_ACCELERATORS;
  } else {
    process.env.J3CODE_DISABLE_NATIVE_ACCELERATORS = next;
  }
  return prev;
};

const withNativeAcceleratorsDisabled = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.acquireUseRelease(
    Effect.sync(() => swapDisableNativeAcceleratorsEnv("1")),
    () => effect,
    (prev) => Effect.sync(() => swapDisableNativeAcceleratorsEnv(prev)),
  );

const FIXED_EPOCH_MS = 1_700_000_000_000;

const tempDirs: Array<string> = [];
const createTempWorkspace = () =>
  Effect.promise(async () => {
    const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "k3-ext-svc-"));
    tempDirs.push(dir);
    return dir;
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
  client: {
    sessionId: "sess-test",
    label: "Gemini Web",
    access,
  },
});

const buildTestLayer = (input: {
  readonly workspaceRoot: string;
  readonly settingsOverrides?: Parameters<typeof ServerSettings.layerTest>[0];
  readonly runProcess?: ProcessRunner.ProcessRunner["Service"]["run"];
}) => {
  const projectId = ProjectId.make("proj-alpha");
  const baseDir = NodePath.dirname(input.workspaceRoot);

  const serverConfigLayer = ServerConfig.ServerConfig.layerTest(
    input.workspaceRoot,
    NodePath.join(baseDir, ".k3-state-test"),
  );

  const service = ExternalCodeService.make({
    projectStore: {
      listShells: () =>
        Effect.succeed([
          {
            id: projectId,
            title: "Alpha",
            workspaceRoot: input.workspaceRoot,
            defaultModelSelection: null,
            scripts: [],
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
        ]),
    },
  });

  const knownWorkspacesLayer = Layer.succeed(KnownWorkspaces.KnownWorkspaces, {
    contains: () => Effect.succeed(true),
    assertContains: () => Effect.void,
  });

  const processRunnerLayer = Layer.succeed(ProcessRunner.ProcessRunner, {
    run:
      input.runProcess ??
      (() =>
        Effect.succeed({
          stdout: "",
          stderr: "",
          code: ChildProcessSpawner.ExitCode(0),
          timedOut: false,
          stdoutTruncated: false,
          stderrTruncated: false,
          stdoutInvalidUtf8: false,
          stderrInvalidUtf8: false,
        })),
  });

  return Layer.effect(ExternalCodeService.ExternalCodeService, service).pipe(
    Layer.provide(ServerSettings.layerTest(input.settingsOverrides)),
    Layer.provide(knownWorkspacesLayer),
    Layer.provide(processRunnerLayer),
    Layer.provide(serverConfigLayer),
    Layer.provide(NodeServices.layer),
  );
};

describe("ExternalCodeService", () => {
  it.effect(
    "returns workspaceSnapshot, readBatch, searchBatch, and codeMap while hiding sensitive files",
    () =>
      Effect.gen(function* () {
        const root = yield* createTempWorkspace();
        yield* Effect.promise(async () => {
          await NodeFSP.mkdir(NodePath.join(root, "src"), { recursive: true });
          await NodeFSP.writeFile(
            NodePath.join(root, "package.json"),
            JSON.stringify({ name: "alpha", scripts: { test: "vitest run" } }),
            "utf8",
          );
          await NodeFSP.writeFile(
            NodePath.join(root, "src", "math.ts"),
            "export function addNumbers(a: number, b: number) {\n  return a + b;\n}\n",
            "utf8",
          );
          await NodeFSP.writeFile(
            NodePath.join(root, ".env"),
            "API_KEY=supersecretvalue123",
            "utf8",
          );
        });

        const layer = buildTestLayer({
          workspaceRoot: root,
          settingsOverrides: {
            externalCodeMcp: { profile: "standard", pauseWrites: false, allowedProjectIds: [] },
          },
        });
        const scope = makeScope("auto");

        const snapshot = yield* ExternalCodeService.ExternalCodeService.pipe(
          Effect.flatMap((svc) => svc.workspaceSnapshot(scope, {})),
          Effect.provide(layer),
        );
        expect(snapshot.project.title).toBe("Alpha");
        expect(snapshot.access.effectiveProfile).toBe("standard");
        expect(snapshot.tree).toContain("src/");
        expect(snapshot.tree).toContain("src/math.ts");
        expect(snapshot.tree).not.toContain(".env");
        expect(snapshot.runtime.packageScripts.test).toBe("vitest run");

        const readRes = yield* ExternalCodeService.ExternalCodeService.pipe(
          Effect.flatMap((svc) =>
            svc.readBatch(scope, {
              files: [{ path: "src/math.ts" }, { path: ".env" }],
              includeLineNumbers: true,
            }),
          ),
          Effect.provide(layer),
        );
        expect(readRes.files[0]?.ok).toBe(true);
        expect(readRes.files[0]?.content).toContain("1: export function addNumbers");
        expect(readRes.files[1]?.ok).toBe(false);
        expect(readRes.files[1]?.error).toMatch(/sensitive/i);

        const mapRes = yield* ExternalCodeService.ExternalCodeService.pipe(
          Effect.flatMap((svc) => svc.codeMap(scope, {})),
          Effect.provide(layer),
        );
        expect(mapRes.files).toEqual([{ path: "src/math.ts", symbols: ["addNumbers"] }]);

        const symRes = yield* ExternalCodeService.ExternalCodeService.pipe(
          Effect.flatMap((svc) => svc.findSymbol(scope, { symbol: "addNumbers" })),
          Effect.provide(layer),
        );
        expect(symRes.matches).toHaveLength(1);
        expect(symRes.matches[0]?.path).toBe("src/math.ts");
      }),
  );

  it.effect("rolls back modified and newly created files when verify command fails", () =>
    Effect.gen(function* () {
      const root = yield* createTempWorkspace();
      const targetPath = NodePath.join(root, "app.ts");
      const createdPath = NodePath.join(root, "new-file.ts");
      yield* Effect.promise(() =>
        NodeFSP.writeFile(targetPath, "export const value = 1;\n", "utf8"),
      );

      const layer = buildTestLayer({
        workspaceRoot: root,
        settingsOverrides: {
          externalCodeMcp: { profile: "standard", pauseWrites: false, allowedProjectIds: [] },
        },
        runProcess: () =>
          Effect.succeed({
            stdout:
              "FAIL app.test.ts\nAssertionError: expected 2 to be 1\nTest Files  1 failed (1)",
            stderr: "",
            code: ChildProcessSpawner.ExitCode(1),
            timedOut: false,
            stdoutTruncated: false,
            stderrTruncated: false,
            stdoutInvalidUtf8: false,
            stderrInvalidUtf8: false,
          }),
      });

      const result = yield* ExternalCodeService.ExternalCodeService.pipe(
        Effect.flatMap((svc) =>
          svc.patchFiles(makeScope("auto"), {
            edits: [
              { path: "app.ts", action: "replace", oldText: "value = 1", newText: "value = 2" },
              { path: "new-file.ts", action: "write", newText: "export const extra = true;\n" },
            ],
            verify: { command: "vitest", args: ["run"] },
            rollbackOnFail: true,
          }),
        ),
        Effect.provide(layer),
      );

      expect(result.applied).toBe(false);
      expect(result.rolledBack).toBe(true);
      expect(result.verify?.ok).toBe(false);
      expect(result.verify?.format).toBe("vitest-jest");

      const restoredContent = yield* Effect.promise(() => NodeFSP.readFile(targetPath, "utf8"));
      expect(restoredContent).toBe("export const value = 1;\n");
      const createdStillExists = yield* Effect.promise(() =>
        NodeFSP.access(createdPath).then(
          () => true,
          () => false,
        ),
      );
      expect(createdStillExists).toBe(false);
    }),
  );

  it.effect("applies edits when verify succeeds and blocks writes when pauseWrites is true", () =>
    Effect.gen(function* () {
      const root = yield* createTempWorkspace();
      const targetPath = NodePath.join(root, "app.ts");
      yield* Effect.promise(() =>
        NodeFSP.writeFile(targetPath, "export const value = 1;\n", "utf8"),
      );

      const okLayer = buildTestLayer({
        workspaceRoot: root,
        settingsOverrides: {
          externalCodeMcp: { profile: "standard", pauseWrites: false, allowedProjectIds: [] },
        },
      });
      const okResult = yield* ExternalCodeService.ExternalCodeService.pipe(
        Effect.flatMap((svc) =>
          svc.patchFiles(makeScope("auto"), {
            edits: [
              { path: "app.ts", action: "replace", oldText: "value = 1", newText: "value = 42" },
            ],
            verify: { command: "vitest", args: ["run"] },
          }),
        ),
        Effect.provide(okLayer),
      );
      expect(okResult.applied).toBe(true);
      expect(okResult.rolledBack).toBe(false);
      expect(yield* Effect.promise(() => NodeFSP.readFile(targetPath, "utf8"))).toBe(
        "export const value = 42;\n",
      );

      const pausedLayer = buildTestLayer({
        workspaceRoot: root,
        settingsOverrides: {
          externalCodeMcp: { profile: "standard", pauseWrites: true, allowedProjectIds: [] },
        },
      });
      const pausedRes = yield* ExternalCodeService.ExternalCodeService.pipe(
        Effect.flatMap((svc) =>
          svc.patchFiles(makeScope("full-access"), {
            edits: [{ path: "app.ts", action: "write", newText: "blocked" }],
          }),
        ),
        Effect.provide(pausedLayer),
        Effect.result,
      );
      expect(Result.isFailure(pausedRes)).toBe(true);
      if (Result.isFailure(pausedRes)) {
        expect(pausedRes.failure.message).toMatch(/paused/i);
      }
    }),
  );

  it.effect("hides External Code MCP tools from threads and when profile is off", () =>
    Effect.gen(function* () {
      const outsideStandard = yield* Effect.sync(() =>
        McpInvocationContext.hiddenUnlessExternalCodeEnabled(),
      ).pipe(
        Effect.provideService(McpInvocationContext.McpInvocationContext, {
          ...makeScope("auto"),
          externalCodeProfile: "standard",
        }),
      );
      expect(outsideStandard).toBe(true);

      const outsideOff = yield* Effect.sync(() =>
        McpInvocationContext.hiddenUnlessExternalCodeEnabled(),
      ).pipe(
        Effect.provideService(McpInvocationContext.McpInvocationContext, {
          ...makeScope("auto"),
          externalCodeProfile: "off",
        }),
      );
      expect(outsideOff).toBe(false);

      const insideThread = yield* Effect.sync(() =>
        McpInvocationContext.hiddenUnlessExternalCodeEnabled(),
      ).pipe(
        Effect.provideService(McpInvocationContext.McpInvocationContext, {
          ...makeScope("auto"),
          thread: {
            threadId: ThreadId.make("thread-1"),
            providerSessionId: "ps-1",
            providerInstanceId: ProviderInstanceId.make("pi-1"),
          },
          externalCodeProfile: "standard",
        }),
      );
      expect(insideThread).toBe(false);
    }),
  );

  it.effect(
    "clamps multi-byte UTF-8 reads without replacement characters and rejects ReDoS fallback regexes",
    () =>
      Effect.gen(function* () {
        const root = yield* createTempWorkspace();
        yield* Effect.promise(async () => {
          // 1024+ bytes of Japanese text guarantees a multi-byte boundary cut when maxBytes=1024.
          await NodeFSP.writeFile(NodePath.join(root, "jp.txt"), "あ".repeat(400), "utf8");
        });
        const layer = buildTestLayer({
          workspaceRoot: root,
          settingsOverrides: {
            externalCodeMcp: { profile: "standard", pauseWrites: false, allowedProjectIds: [] },
          },
        });
        const scope = makeScope("auto");

        const [readRes, searchRes] = yield* withNativeAcceleratorsDisabled(
          Effect.gen(function* () {
            const svc = yield* ExternalCodeService.ExternalCodeService;
            const read = yield* svc.readBatch(scope, {
              files: [{ path: "jp.txt", maxBytes: 1024 }],
            });
            const search = yield* svc.searchBatch(scope, {
              queries: [{ query: "(a+)+$", mode: "grep", useRegex: true }],
            });
            return [read, search] as const;
          }),
        ).pipe(Effect.provide(layer));

        expect(readRes.files[0]?.ok).toBe(true);
        expect(readRes.files[0]?.content).not.toContain("\uFFFD");
        expect(searchRes.results[0]?.error).toMatch(/backtracking|nested quantifiers/i);
      }),
  );

  it.effect(
    "allows valid non-capturing and named-capture grep regexes while catching escaped lookarounds",
    () =>
      Effect.gen(function* () {
        const root = yield* createTempWorkspace();
        yield* Effect.promise(() =>
          NodeFSP.writeFile(
            NodePath.join(root, "sample.ts"),
            "export async function demoFn() { return 1; }\n",
            "utf8",
          ),
        );
        const layer = buildTestLayer({
          workspaceRoot: root,
          settingsOverrides: {
            externalCodeMcp: { profile: "standard", pauseWrites: false, allowedProjectIds: [] },
          },
        });
        const scope = makeScope("auto");

        const searchRes = yield* withNativeAcceleratorsDisabled(
          ExternalCodeService.ExternalCodeService.pipe(
            Effect.flatMap((svc) =>
              svc.searchBatch(scope, {
                queries: [
                  { query: "(?:async\\s+)?function\\s+(?<fn>\\w+)", mode: "grep", useRegex: true },
                  { query: "\\\\1", mode: "grep", useRegex: true },
                  { query: "\\\\(?=foo)", mode: "grep", useRegex: true },
                  { query: "((?:a+)?)+", mode: "grep", useRegex: true },
                  { query: "a+)+x|(?:b", mode: "grep", useRegex: true, wholeWord: true },
                  { query: "(?i:demoFn)", mode: "grep", useRegex: true },
                  { query: "demoFn", mode: "grep", useRegex: true, wholeWord: true },
                  { query: "((a+))+", mode: "grep", useRegex: true },
                ],
              }),
            ),
          ),
        ).pipe(Effect.provide(layer));

        expect(searchRes.results[0]?.error).toBeUndefined();
        expect(searchRes.results[0]?.matches).toHaveLength(1);
        expect(searchRes.results[1]?.error).toBeUndefined();
        expect(searchRes.results[2]?.error).toMatch(/lookarounds/i);
        expect(searchRes.results[3]?.error).toMatch(/nested quantifiers/i);
        expect(searchRes.results[4]?.error).toMatch(/unmatched closing parenthesis/i);
        expect(searchRes.results[5]?.error).toMatch(/unsupported regex group syntax/i);
        expect(searchRes.results[6]?.error).toBeUndefined();
        expect(searchRes.results[6]?.matches).toHaveLength(1);
        expect(searchRes.results[7]?.error).toMatch(/nested quantifiers/i);
      }),
  );
});
