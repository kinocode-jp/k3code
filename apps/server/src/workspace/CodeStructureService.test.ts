import { describe, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { ChildProcessSpawner } from "effect/process";

import type * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as CodeStructureService from "./CodeStructureService.ts";

const threadId = ThreadId.make("thread-code-struct");
const projectId = ProjectId.make("project-code-struct");

const scope: McpInvocationContext.McpInvocationScope = {
  environmentId: EnvironmentId.make("env-code-struct"),
  requestNamespace: "ns-code-struct",
  thread: {
    threadId,
    providerSessionId: "ps-code-struct",
    providerInstanceId: ProviderInstanceId.make("claudeAgent"),
  },
  client: undefined,
  capabilities: new Set<McpInvocationContext.McpCapability>(["orchestration"]),
  issuedAt: 1,
};

describe("CodeStructureService", () => {
  it.effect("generates repo map, finds symbols and references, and blocks path traversal", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const workspace = yield* fs.makeTempDirectoryScoped({ prefix: "t3-code-struct-" });
      yield* fs.makeDirectory(path.join(workspace, "src"));
      yield* fs.writeFileString(
        path.join(workspace, "src", "math.ts"),
        [
          "export function computeBudget(total: number) {",
          "  return total * 0.25;",
          "}",
          "export class BudgetTracker {}",
          "const initial = computeBudget(100);",
        ].join("\n"),
      );

      const serviceLayer = CodeStructureService.layer.pipe(
        Layer.provide(
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            getThreadShell: () =>
              Effect.succeed({
                id: threadId,
                projectId,
                deletedAt: null,
                worktreePath: null,
              } as never),
          }),
        ),
        Layer.provide(
          Layer.mock(ProjectService.ProjectService)({
            getById: () =>
              Effect.succeedSome({
                id: projectId,
                workspaceRoot: workspace,
              } as never),
          }),
        ),
        Layer.provide(
          Layer.mock(GitVcsDriver.GitVcsDriver)({
            execute: () =>
              Effect.succeed({
                stdout: "src/math.ts\0",
                stderr: "",
                exitCode: ChildProcessSpawner.ExitCode(0),
                stdoutTruncated: false,
                stderrTruncated: false,
              }),
          }),
        ),
        Layer.provideMerge(NodeServices.layer),
      );

      const service = yield* CodeStructureService.CodeStructureService.pipe(
        Effect.provide(serviceLayer),
      );

      const mapResult = yield* service.repoMap(scope, { threadId });
      expect(mapResult.files).toHaveLength(1);
      expect(mapResult.files[0]?.symbols).toContain("computeBudget");
      expect(mapResult.files[0]?.symbols).toContain("BudgetTracker");

      const symbolResult = yield* service.findSymbol(scope, { threadId, symbol: "computeBudget" });
      expect(symbolResult.matches).toHaveLength(1);
      expect(symbolResult.matches[0]?.line).toBe(1);

      const refResult = yield* service.findReferences(scope, { threadId, symbol: "computeBudget" });
      expect(refResult.references.map((m) => m.line)).toEqual([1, 5]);

      const traversalExit = yield* Effect.exit(
        service.repoMap(scope, { threadId, subpath: "../../etc" }),
      );
      expect(Exit.isFailure(traversalExit)).toBe(true);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
