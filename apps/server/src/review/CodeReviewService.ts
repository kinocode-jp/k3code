import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import {
  CodeReviewError,
  CodeReviewSeverity,
  type CodeReviewFinding,
  type GenerateLocalReviewGuideInput,
  type GenerateLocalReviewGuideResult,
  type PullRequestReviewGuide,
  type RunCodeReviewInput,
  type RunCodeReviewResult,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";

import * as ServerConfig from "../config.ts";
import {
  normalizeReviewGuide,
  parseReviewGuideChange,
} from "../pullRequest/pullRequestReviewGuideNormalize.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import { PATCH_RENDER_PREFIX_ARGS } from "../vcs/GitVcsDriverCore.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as KnownWorkspaces from "../workspace/KnownWorkspaces.ts";
import { verifyReviewGuideAttention } from "./verifyReviewAttention.ts";

const MAX_PROMPT_DIFF_CHARS = 60_000;
const MAX_VERIFIED_FINDINGS = 20;

const Stage1FindingsSchema = Schema.Struct({
  findings: Schema.Array(
    Schema.Struct({
      severity: CodeReviewSeverity,
      path: Schema.String,
      side: Schema.Literals(["new", "old"]),
      startLine: Schema.Int,
      endLine: Schema.Int,
      title: Schema.String,
      reason: Schema.String,
      evidence: Schema.String,
    }),
  ),
});

const Stage2VerificationSchema = Schema.Struct({
  verdicts: Schema.Array(
    Schema.Struct({
      index: Schema.Int,
      verified: Schema.Boolean,
      refinedReason: Schema.optional(Schema.String),
    }),
  ),
});

export class CodeReviewService extends Context.Service<
  CodeReviewService,
  {
    readonly runCodeReview: (
      input: RunCodeReviewInput,
    ) => Effect.Effect<RunCodeReviewResult, CodeReviewError>;
    readonly generateLocalGuide: (
      input: GenerateLocalReviewGuideInput,
    ) => Effect.Effect<GenerateLocalReviewGuideResult, CodeReviewError>;
  }
>()("t3/review/CodeReviewService") {}

const nowIso = Clock.currentTimeMillis.pipe(
  Effect.map((millis) => DateTime.formatIso(DateTime.makeUnsafe(millis))),
);

const isCodeReviewError = Schema.is(CodeReviewError);

const toReviewError =
  (operation: string, fallbackDetail: string) =>
  (error: unknown): CodeReviewError => {
    if (isCodeReviewError(error)) return error;
    const detail =
      error instanceof Error && "detail" in error && typeof error.detail === "string"
        ? error.detail
        : error instanceof Error && error.message.trim().length > 0
          ? error.message
          : fallbackDetail;
    return new CodeReviewError({
      operation,
      detail: detail.trim().length > 0 ? detail.trim() : fallbackDetail,
      cause: error,
    });
  };

/** @public */
export const make = Effect.fnUntraced(function* ({
  textGeneration,
  git,
  vcsRegistry,
  knownWorkspaces,
  providerRegistry,
}: {
  readonly textGeneration: Pick<
    TextGeneration.TextGeneration["Service"],
    "generateStructured" | "generateReviewGuide"
  >;
  readonly git: Pick<GitVcsDriver.GitVcsDriver["Service"], "execute">;
  readonly vcsRegistry: Pick<VcsDriverRegistry.VcsDriverRegistry["Service"], "detect">;
  readonly knownWorkspaces: Pick<KnownWorkspaces.KnownWorkspaces["Service"], "contains">;
  readonly providerRegistry: Pick<ProviderRegistry.ProviderRegistry["Service"], "getProviders">;
}) {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const serverSettings = yield* ServerSettings.ServerSettingsService;

  const canonicalizePath = (operation: string, value: string) => {
    const resolvedPath = pathService.resolve(value);
    return fileSystem.realPath(resolvedPath).pipe(
      Effect.catchTags({
        PlatformError: (cause) =>
          cause.reason._tag === "NotFound"
            ? Effect.succeed(resolvedPath)
            : Effect.fail(
                new CodeReviewError({
                  operation,
                  detail: "Failed to resolve workspace path.",
                  cause,
                }),
              ),
      }),
    );
  };

  const assertWorkspaceBoundCwd = Effect.fn("CodeReviewService.assertWorkspaceBoundCwd")(function* (
    operation: string,
    cwd: string,
  ) {
    const [candidate, workspaceRoot] = yield* Effect.all([
      canonicalizePath(operation, cwd),
      canonicalizePath(operation, config.cwd),
    ]);
    if (
      KnownWorkspaces.isWithinRoot(pathService, candidate, workspaceRoot) ||
      (yield* knownWorkspaces.contains(candidate))
    ) {
      return;
    }
    return yield* new CodeReviewError({
      operation,
      detail: "Review cwd must stay within a registered workspace or worktree.",
    });
  });

  const resolveDiffTarget = Effect.fn("CodeReviewService.resolveDiffTarget")(function* (input: {
    readonly operation: string;
    readonly cwd: string;
    readonly mode: "working-tree" | "branch-range";
    readonly baseRef?: string;
    readonly headRef?: string;
  }) {
    const handle = yield* vcsRegistry
      .detect({ cwd: input.cwd, requestedKind: "auto" })
      .pipe(Effect.mapError(toReviewError(input.operation, "Could not inspect VCS repository.")));
    if (handle?.kind !== "git") {
      return yield* new CodeReviewError({
        operation: input.operation,
        detail: "Automated code review requires a Git repository.",
      });
    }
    const detectedTopLevel =
      handle.repository?.rootPath ??
      (yield* git
        .execute({
          operation: `${input.operation}.topLevel`,
          cwd: input.cwd,
          args: ["rev-parse", "--show-toplevel"],
          allowNonZeroExit: true,
        })
        .pipe(
          Effect.map((result) => (result.exitCode === 0 ? result.stdout.trim() : "")),
          Effect.orElseSucceed(() => ""),
        ));
    const repoRoot = yield* canonicalizePath(input.operation, detectedTopLevel || input.cwd);

    const headRef = input.headRef ?? "HEAD";
    const resolvedHeadResult = yield* git
      .execute({
        operation: `${input.operation}.revParseHead`,
        cwd: repoRoot,
        args: ["rev-parse", "--verify", "--end-of-options", `${headRef}^{commit}`],
      })
      .pipe(
        Effect.map((result) => result.stdout.trim()),
        Effect.option,
      );

    if (input.mode === "working-tree") {
      const resolvedHeadSha = Option.getOrElse(resolvedHeadResult, () => "HEAD");
      const hasHead = resolvedHeadSha !== "HEAD" && /^[0-9a-f]{7,64}$/i.test(resolvedHeadSha);
      return {
        repoRoot,
        rangeArgs: hasHead ? (["HEAD"] as const) : ([] as const),
        baseLabel: "HEAD",
        baseCommit: resolvedHeadSha,
        headSha: resolvedHeadSha,
        headCommitForNew: null as string | null,
      };
    }

    if (Option.isNone(resolvedHeadResult)) {
      return yield* new CodeReviewError({
        operation: input.operation,
        detail: `Could not resolve head ref '${headRef}' to a valid commit.`,
      });
    }
    const resolvedHeadSha = resolvedHeadResult.value;

    let baseRef = input.baseRef;
    let resolvedBaseSha: string | undefined;
    if (!baseRef) {
      for (const candidate of ["origin/main", "main", "origin/master", "master"]) {
        const resolved = yield* git
          .execute({
            operation: `${input.operation}.checkBaseRef`,
            cwd: repoRoot,
            args: ["rev-parse", "--verify", "--quiet", "--end-of-options", `${candidate}^{commit}`],
          })
          .pipe(
            Effect.map((result) => result.stdout.trim()),
            Effect.option,
          );
        if (Option.isSome(resolved)) {
          baseRef = candidate;
          resolvedBaseSha = resolved.value;
          break;
        }
      }
      baseRef ??= "HEAD~1";
    }
    if (resolvedBaseSha === undefined) {
      const resolved = yield* git
        .execute({
          operation: `${input.operation}.revParseBase`,
          cwd: repoRoot,
          args: ["rev-parse", "--verify", "--end-of-options", `${baseRef}^{commit}`],
        })
        .pipe(
          Effect.map((result) => result.stdout.trim()),
          Effect.option,
        );
      if (Option.isNone(resolved)) {
        return yield* new CodeReviewError({
          operation: input.operation,
          detail: `Could not resolve base ref '${baseRef}' to a valid commit.`,
        });
      }
      resolvedBaseSha = resolved.value;
    }

    const mergeBase = yield* git
      .execute({
        operation: `${input.operation}.mergeBase`,
        cwd: repoRoot,
        args: ["merge-base", resolvedBaseSha, resolvedHeadSha],
      })
      .pipe(
        Effect.map((result) => result.stdout.trim()),
        Effect.orElseSucceed(() => resolvedBaseSha),
      );

    return {
      repoRoot,
      rangeArgs: [`${mergeBase}...${resolvedHeadSha}`] as const,
      baseLabel: baseRef,
      baseCommit: mergeBase,
      headSha: resolvedHeadSha,
      headCommitForNew: resolvedHeadSha as string | null,
    };
  });

  const readChange = Effect.fn("CodeReviewService.readChange")(function* (
    operation: string,
    cwd: string,
    rangeArgs: ReadonlyArray<string>,
  ) {
    const runDiff = (extraArgs: ReadonlyArray<string>) =>
      git
        .execute({
          operation: `${operation}.diff`,
          cwd,
          args: [
            "-c",
            "core.quotePath=false",
            "diff",
            ...PATCH_RENDER_PREFIX_ARGS,
            ...extraArgs,
            ...rangeArgs,
          ],
          timeoutMs: 60_000,
          maxOutputBytes: 64 * 1024 * 1024,
        })
        .pipe(
          Effect.map((result) => result.stdout),
          Effect.mapError(toReviewError(operation, "Failed to compute git diff.")),
        );

    const [nameOnly, zeroPatch, contextPatch] = yield* Effect.all(
      [
        runDiff(["--name-only", "-z"]),
        runDiff(["--unified=0", "--no-color", "--no-ext-diff", "--no-textconv"]),
        runDiff(["--unified=3", "--no-color", "--no-ext-diff", "--no-textconv"]),
      ],
      { concurrency: "unbounded" },
    );

    return {
      change: parseReviewGuideChange(nameOnly, zeroPatch),
      patch: contextPatch,
    };
  });

  const readBoundedSnippet = (
    repoRoot: string,
    baseCommit: string,
    headCommitForNew: string | null,
    relPath: string,
    side: "new" | "old",
    startLine: number,
    endLine: number,
  ): Effect.Effect<string> => {
    const full = pathService.resolve(repoRoot, relPath);
    const relative = pathService.relative(repoRoot, full);
    if (relative.startsWith("..") || pathService.isAbsolute(relative)) {
      return Effect.succeed("(outside workspace)");
    }
    const formatSnippet = (content: string) => {
      const lines = content.split(/\r?\n/u);
      const from = Math.max(1, startLine - 12);
      const to = Math.min(lines.length, Math.max(from, endLine) + 12);
      return lines
        .slice(from - 1, to)
        .map((line, index) => `${from + index}: ${line}`)
        .join("\n")
        .slice(0, 3_500);
    };
    const commitRef =
      side === "old" ? baseCommit : headCommitForNew !== null ? headCommitForNew : null;
    if (commitRef !== null) {
      return git
        .execute({
          operation:
            side === "old"
              ? "CodeReviewService.readOldSnippet"
              : "CodeReviewService.readHeadSnippet",
          cwd: repoRoot,
          args: ["show", `${commitRef}:${relPath.replaceAll("\\", "/")}`],
          maxOutputBytes: 2 * 1024 * 1024,
        })
        .pipe(
          Effect.map((result) => formatSnippet(result.stdout)),
          Effect.orElseSucceed(() =>
            side === "old" ? "(file unavailable at base ref)" : "(file unavailable at head ref)",
          ),
        );
    }
    return fileSystem.realPath(full).pipe(
      Effect.flatMap((realFull) => {
        const realRel = pathService.relative(repoRoot, realFull);
        if (realRel.startsWith("..") || pathService.isAbsolute(realRel)) {
          return Effect.succeed("(outside workspace)");
        }
        return fileSystem.readFileString(realFull).pipe(Effect.map(formatSnippet));
      }),
      Effect.orElseSucceed(() => "(file unavailable in working tree)"),
    );
  };

  const resolveModel = Effect.fn("CodeReviewService.resolveModel")(function* (
    operation: string,
    projectId: RunCodeReviewInput["projectId"],
  ) {
    const [settings, providers] = yield* Effect.all(
      [serverSettings.getSettings, providerRegistry.getProviders],
      { concurrency: "unbounded" },
    ).pipe(Effect.mapError(toReviewError(operation, "Could not read server settings.")));
    const projectSettings = resolveProjectSettings(settings, projectId ?? null).settings;
    const modelSelection = ServerSettings.resolveReviewGuideModelSelection(
      projectSettings,
      providers,
      projectId ?? null,
    );
    return { projectSettings, modelSelection };
  });

  const runCodeReview: CodeReviewService["Service"]["runCodeReview"] = Effect.fn(
    "CodeReviewService.runCodeReview",
  )(function* (input) {
    const operation = "CodeReviewService.runCodeReview";
    yield* assertWorkspaceBoundCwd(operation, input.cwd);
    const mode = input.mode ?? "working-tree";
    const { projectSettings, modelSelection } = yield* resolveModel(operation, input.projectId);
    const target = yield* resolveDiffTarget({
      operation,
      cwd: input.cwd,
      mode,
      ...(input.baseRef !== undefined ? { baseRef: input.baseRef } : {}),
      ...(input.headRef !== undefined ? { headRef: input.headRef } : {}),
    });
    const { change, patch } = yield* readChange(operation, input.cwd, target.rangeArgs);
    const generatedAt = yield* nowIso;

    if (patch.trim().length === 0 || change.files.length === 0) {
      return {
        cwd: input.cwd,
        mode,
        generatedAt,
        modelSelection,
        verifyPassRan: false,
        droppedUnverifiedCount: 0,
        findings: [],
      };
    }

    if (textGeneration.generateStructured === undefined) {
      return yield* new CodeReviewError({
        operation,
        detail: "The configured model provider does not support structured code review output.",
      });
    }

    const clippedPatch =
      patch.length > MAX_PROMPT_DIFF_CHARS
        ? `${patch.slice(0, MAX_PROMPT_DIFF_CHARS)}\n\n... [diff truncated at ${MAX_PROMPT_DIFF_CHARS} chars]`
        : patch;

    const draftPrompt = [
      "You are performing Stage 1 of a two-stage adversarial code review on a Git diff.",
      "Report ONLY concrete bugs, security vulnerabilities, contract/schema mismatches, state/race bugs, resource leaks, or behavioral regressions.",
      "Do NOT report style preferences, formatting, missing comments, or purely hypothetical issues without code evidence.",
      `Changed files (${change.files.length}): ${change.files.slice(0, 80).join(", ")}`,
      "",
      "Diff:",
      clippedPatch,
    ].join("\n");

    const draft = yield* textGeneration
      .generateStructured({
        operation: "generateReviewGuide",
        cwd: input.cwd,
        prompt: draftPrompt,
        outputSchema: Stage1FindingsSchema,
        modelSelection,
        projectId: input.projectId ?? null,
      })
      .pipe(Effect.mapError(toReviewError(operation, "Code review draft pass failed.")));

    const candidates: Array<CodeReviewFinding> = draft.findings
      .filter((finding) => finding.path.trim().length > 0 && finding.title.trim().length > 0)
      .slice(0, MAX_VERIFIED_FINDINGS)
      .map((finding) => {
        const startLine = Math.max(1, Math.trunc(finding.startLine));
        const endLine = Math.max(startLine, Math.trunc(finding.endLine));
        return {
          severity: finding.severity,
          path: finding.path.trim(),
          side: finding.side,
          startLine,
          endLine,
          title: finding.title.trim(),
          reason: finding.reason.trim(),
          evidence: finding.evidence.trim(),
          verified: false,
        };
      });

    if (candidates.length === 0) {
      return {
        cwd: input.cwd,
        mode,
        generatedAt,
        modelSelection,
        verifyPassRan: false,
        droppedUnverifiedCount: 0,
        findings: [],
      };
    }

    const shouldVerify = (input.verify ?? projectSettings.reviewGuideVerify) !== false;
    if (!shouldVerify) {
      return {
        cwd: input.cwd,
        mode,
        generatedAt,
        modelSelection,
        verifyPassRan: false,
        droppedUnverifiedCount: 0,
        findings: candidates,
      };
    }

    const evidenceBlocks = yield* Effect.forEach(candidates, (finding, index) =>
      Effect.gen(function* () {
        const snippet = yield* readBoundedSnippet(
          target.repoRoot,
          target.baseCommit,
          target.headCommitForNew,
          finding.path,
          finding.side,
          finding.startLine,
          finding.endLine,
        );
        return [
          `[${index}] (${finding.severity}) ${finding.path}:${finding.startLine}-${finding.endLine} [${finding.side}]`,
          `Title: ${finding.title}`,
          `Reason: ${finding.reason}`,
          `Claimed evidence: ${finding.evidence}`,
          `In changed files: ${change.files.includes(finding.path) ? "yes" : "no"}`,
          `Actual source snippet:\n${snippet}`,
        ].join("\n");
      }),
    );

    const verifyPrompt = [
      "You are performing Stage 2 (adversarial verification) of a code review.",
      "Your job is to REJECT false positives. Verify each finding strictly against the actual source snippet and changed diff.",
      "Set verified=true ONLY if the bug/risk is directly proven by the real source snippet.",
      "Set verified=false if lines/symbols were misread, already guarded, handled elsewhere in snippet, or speculative.",
      "",
      ...evidenceBlocks,
    ].join("\n\n");

    const verification = yield* textGeneration
      .generateStructured({
        operation: "generateReviewGuide",
        cwd: input.cwd,
        prompt: verifyPrompt,
        outputSchema: Stage2VerificationSchema,
        modelSelection,
        projectId: input.projectId ?? null,
      })
      .pipe(Effect.orElseSucceed(() => null));

    if (verification === null) {
      return {
        cwd: input.cwd,
        mode,
        generatedAt,
        modelSelection,
        verifyPassRan: false,
        droppedUnverifiedCount: 0,
        findings: candidates,
      };
    }

    const verdictByIndex = new Map(verification.verdicts.map((v) => [v.index, v]));
    const verifiedFindings: Array<CodeReviewFinding> = [];
    let droppedUnverifiedCount = 0;

    for (let index = 0; index < candidates.length; index += 1) {
      const candidate = candidates[index]!;
      const verdict = verdictByIndex.get(index);
      if (verdict?.verified === true) {
        verifiedFindings.push({
          ...candidate,
          verified: true,
          reason:
            verdict.refinedReason && verdict.refinedReason.trim().length > 0
              ? verdict.refinedReason.trim()
              : candidate.reason,
        });
      } else {
        droppedUnverifiedCount += 1;
      }
    }

    return {
      cwd: input.cwd,
      mode,
      generatedAt,
      modelSelection,
      verifyPassRan: true,
      droppedUnverifiedCount,
      findings: verifiedFindings,
    };
  });

  const generateLocalGuide: CodeReviewService["Service"]["generateLocalGuide"] = Effect.fn(
    "CodeReviewService.generateLocalGuide",
  )(function* (input) {
    const operation = "CodeReviewService.generateLocalGuide";
    yield* assertWorkspaceBoundCwd(operation, input.cwd);
    const mode = input.mode ?? "working-tree";
    const { projectSettings, modelSelection } = yield* resolveModel(operation, input.projectId);
    const target = yield* resolveDiffTarget({
      operation,
      cwd: input.cwd,
      mode,
      ...(input.baseRef !== undefined ? { baseRef: input.baseRef } : {}),
    });
    const { change } = yield* readChange(operation, input.cwd, target.rangeArgs);
    const generatedAt = yield* nowIso;

    if (change.files.length === 0) {
      return {
        guide: {
          headSha: target.headSha,
          generatedAt,
          modelSelection,
          stops: [],
        },
        sourceKind: mode,
        verifyPassRan: false,
        droppedAttentionCount: 0,
      };
    }

    const generated = yield* textGeneration
      .generateReviewGuide({
        number: 0,
        title:
          mode === "working-tree"
            ? "Local working tree changes"
            : `Local branch changes (${target.baseLabel}..HEAD)`,
        description: `Walkthrough for ${change.files.length} changed local files.`,
        baseBranch: target.baseLabel,
        baseCommit: target.baseCommit,
        settledReview: "",
        cwd: input.cwd,
        projectCwd: input.cwd,
        modelSelection,
        projectId: input.projectId ?? null,
        instructions: projectSettings.reviewGuideInstructions,
      })
      .pipe(Effect.mapError(toReviewError(operation, "Failed to generate local review guide.")));

    const base = normalizeReviewGuide(generated, change);
    const shouldVerify = (input.verify ?? projectSettings.reviewGuideVerify) !== false;
    const verified = shouldVerify
      ? yield* verifyReviewGuideAttention({
          cwd: input.cwd,
          modelSelection,
          projectId: input.projectId ?? null,
          stops: base.stops,
          change,
          textGeneration,
          fileSystem,
          pathService,
          readExcerptSnippet: (excerpt) =>
            readBoundedSnippet(
              target.repoRoot,
              target.baseCommit,
              target.headCommitForNew,
              excerpt.path,
              excerpt.side,
              excerpt.start,
              excerpt.end,
            ),
        })
      : { stops: base.stops, verifyPassRan: false, droppedAttentionCount: 0 };

    const guide: PullRequestReviewGuide = {
      headSha: target.headSha,
      generatedAt,
      modelSelection,
      stops: verified.stops,
    };

    return {
      guide,
      sourceKind: mode,
      verifyPassRan: verified.verifyPassRan,
      droppedAttentionCount: verified.droppedAttentionCount,
    };
  });

  return CodeReviewService.of({
    runCodeReview,
    generateLocalGuide,
  });
});

export const layer = Layer.effect(
  CodeReviewService,
  Effect.gen(function* () {
    return yield* make({
      textGeneration: yield* TextGeneration.TextGeneration,
      git: yield* GitVcsDriver.GitVcsDriver,
      vcsRegistry: yield* VcsDriverRegistry.VcsDriverRegistry,
      knownWorkspaces: yield* KnownWorkspaces.KnownWorkspaces,
      providerRegistry: yield* ProviderRegistry.ProviderRegistry,
    });
  }),
);
