import { describe, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProjectId, ProviderInstanceId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { ChildProcessSpawner } from "effect/process";

import * as ServerConfig from "../config.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as KnownWorkspaces from "../workspace/KnownWorkspaces.ts";
import * as CodeReviewService from "./CodeReviewService.ts";

describe("CodeReviewService", () => {
  it.effect(
    "drops unverified stage-1 findings and prunes speculative guide attention markers",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const workspace = yield* fs.makeTempDirectoryScoped({ prefix: "t3-code-review-test-" });
        const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-code-review-base-" });
        yield* fs.writeFileString(
          path.join(workspace, "app.ts"),
          "export function buggy(x: number) {\n  return x / 0;\n}\n",
        );

        let structuredCall = 0;
        const zeroDiff = [
          "diff --git a/app.ts b/app.ts",
          "--- a/app.ts",
          "+++ b/app.ts",
          "@@ -1,3 +1,3 @@",
          "-export function buggy(x: number) {",
          "+export function buggy(x: number) {",
        ].join("\n");

        const testLayer = CodeReviewService.layer.pipe(
          Layer.provide(
            Layer.mock(TextGeneration.TextGeneration)({
              generateStructured: ((request: { prompt: string }) => {
                structuredCall += 1;
                if (request.prompt.includes("Stage 1")) {
                  return Effect.succeed({
                    findings: [
                      {
                        severity: "high",
                        path: "app.ts",
                        side: "new",
                        startLine: 2,
                        endLine: 2,
                        title: "Division by zero",
                        reason: "Divides x by 0 unconditionally",
                        evidence: "return x / 0;",
                      },
                      {
                        severity: "low",
                        path: "app.ts",
                        side: "new",
                        startLine: 1,
                        endLine: 1,
                        title: "Hallucinated finding",
                        reason: "Claims missing null check on nonexistent arg",
                        evidence: "if (!y)",
                      },
                    ],
                  } as never);
                }
                if (request.prompt.includes("review-guide attention markers")) {
                  return Effect.succeed({
                    verdicts: [
                      { stopIndex: 0, keep: true },
                      { stopIndex: 1, keep: false },
                    ],
                  } as never);
                }
                return Effect.succeed({
                  verdicts: [
                    {
                      index: 0,
                      verified: true,
                      refinedReason: "Confirmed literal division by zero.",
                    },
                    { index: 1, verified: false },
                  ],
                } as never);
              }) as never,
              generateReviewGuide: () =>
                Effect.succeed({
                  stops: [
                    {
                      title: "Real concern",
                      summary: "Real change.",
                      attention: { kind: "risk", note: "Division by zero at line 2" },
                      excerpts: [
                        { path: "app.ts", side: "new", start: 1, end: 3, caption: "app.ts" },
                      ],
                      files: [{ path: "app.ts" }],
                      notes: [],
                      questions: [],
                    },
                    {
                      title: "Speculative concern",
                      summary: "Another note.",
                      attention: { kind: "tradeoff", note: "Speculative tradeoff" },
                      excerpts: [
                        { path: "app.ts", side: "new", start: 1, end: 3, caption: "app.ts" },
                      ],
                      files: [],
                      notes: [],
                      questions: [],
                    },
                  ],
                }),
            }),
          ),
          Layer.provide(
            Layer.mock(GitVcsDriver.GitVcsDriver)({
              execute: (req) => {
                if (req.args.includes("rev-parse")) {
                  return Effect.succeed({
                    stdout: "deadbeef1234567\n",
                    stderr: "",
                    exitCode: ChildProcessSpawner.ExitCode(0),
                    stdoutTruncated: false,
                    stderrTruncated: false,
                  });
                }
                if (req.args.includes("--name-only")) {
                  return Effect.succeed({
                    stdout: "app.ts\0",
                    stderr: "",
                    exitCode: ChildProcessSpawner.ExitCode(0),
                    stdoutTruncated: false,
                    stderrTruncated: false,
                  });
                }
                return Effect.succeed({
                  stdout: zeroDiff,
                  stderr: "",
                  exitCode: ChildProcessSpawner.ExitCode(0),
                  stdoutTruncated: false,
                  stderrTruncated: false,
                });
              },
            }),
          ),
          Layer.provide(
            Layer.mock(VcsDriverRegistry.VcsDriverRegistry)({
              detect: () => Effect.succeed({ kind: "git" } as never),
            }),
          ),
          Layer.provide(
            Layer.mock(KnownWorkspaces.KnownWorkspaces)({
              contains: () => Effect.succeed(true),
            }),
          ),
          Layer.provide(
            Layer.mock(ProviderRegistry.ProviderRegistry)({
              getProviders: Effect.succeed([
                {
                  instanceId: ProviderInstanceId.make("claudeAgent"),
                  driver: "claudeAgent",
                  enabled: true,
                  installed: true,
                  supportsTextGeneration: true,
                  auth: { status: "authenticated" },
                  models: [{ slug: "claude-sonnet-4-6", isDefault: true }],
                } as never,
              ]),
            }),
          ),
          Layer.provide(
            ServerSettings.ServerSettingsService.layerTest({
              reviewGuideVerify: true,
            }),
          ),
          Layer.provide(ServerConfig.layerTest(workspace, baseDir)),
          Layer.provideMerge(NodeServices.layer),
        );

        const reviewService = yield* CodeReviewService.CodeReviewService.pipe(
          Effect.provide(testLayer),
        );

        const reviewed = yield* reviewService.runCodeReview({
          cwd: workspace,
          mode: "working-tree",
          projectId: ProjectId.make("project-1"),
        });
        expect(structuredCall).toBe(2);
        expect(reviewed.verifyPassRan).toBe(true);
        expect(reviewed.droppedUnverifiedCount).toBe(1);
        expect(reviewed.findings).toHaveLength(1);
        expect(reviewed.findings[0]?.title).toBe("Division by zero");
        expect(reviewed.findings[0]?.verified).toBe(true);

        const guideResult = yield* reviewService.generateLocalGuide({
          cwd: workspace,
          mode: "working-tree",
          projectId: ProjectId.make("project-1"),
        });
        expect(guideResult.verifyPassRan).toBe(true);
        expect(guideResult.droppedAttentionCount).toBe(1);
        expect(guideResult.guide.stops[0]?.attention?.note).toBe("Division by zero at line 2");
        expect(guideResult.guide.stops[1]?.attention).toBeNull();
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});
