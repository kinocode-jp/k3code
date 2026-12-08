import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import {
  CodeReviewError,
  type RevertDiffHunkInput,
  type RevertDiffHunkResult,
  VcsRepositoryDetectionError,
  VcsUnsupportedOperationError,
  type ReviewBranchCommitsInput,
  type ReviewBranchCommitsResult,
  type ReviewDiffFileContentsInput,
  type ReviewDiffFileContentsResult,
  type ReviewDiffPreviewError,
  type ReviewDiffPreviewInput,
  type ReviewDiffPreviewResult,
} from "@t3tools/contracts";
import { quoteGitPatchPath } from "@t3tools/shared/gitPatchPath";

import * as ServerConfig from "../config.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as KnownWorkspaces from "../workspace/KnownWorkspaces.ts";

const WORKSPACE_BOUND_SUBJECTS = {
  "ReviewService.getBranchCommits": "commit list",
  "ReviewService.getDiffPreview": "diff preview",
  "ReviewService.getDiffFileContents": "diff file contents",
  "ReviewService.revertDiffHunk": "diff hunk revert",
} as const;

export class ReviewService extends Context.Service<
  ReviewService,
  {
    readonly getBranchCommits: (
      input: ReviewBranchCommitsInput,
    ) => Effect.Effect<ReviewBranchCommitsResult, ReviewDiffPreviewError>;
    readonly getDiffPreview: (
      input: ReviewDiffPreviewInput,
    ) => Effect.Effect<ReviewDiffPreviewResult, ReviewDiffPreviewError>;
    readonly getDiffFileContents: (
      input: ReviewDiffFileContentsInput,
    ) => Effect.Effect<ReviewDiffFileContentsResult, ReviewDiffPreviewError>;
    readonly revertDiffHunk: (
      input: RevertDiffHunkInput,
    ) => Effect.Effect<RevertDiffHunkResult, ReviewDiffPreviewError | CodeReviewError>;
  }
>()("t3/review/ReviewService") {}

/** @public */
export const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const vcsRegistry = yield* VcsDriverRegistry.VcsDriverRegistry;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const knownWorkspaces = yield* KnownWorkspaces.KnownWorkspaces;

  const canonicalizePath = (value: string) => {
    const resolvedPath = path.resolve(value);
    return fileSystem.realPath(resolvedPath).pipe(
      Effect.catchTags({
        PlatformError: (cause) =>
          cause.reason._tag === "NotFound"
            ? Effect.succeed(resolvedPath)
            : Effect.fail(
                new VcsRepositoryDetectionError({
                  operation: "ReviewService.assertWorkspaceBoundCwd.canonicalizePath",
                  cwd: resolvedPath,
                  detail: "Failed to resolve a path while validating the review workspace.",
                  cause,
                }),
              ),
      }),
    );
  };

  const assertWorkspaceBoundCwd = Effect.fn("ReviewService.assertWorkspaceBoundCwd")(function* (
    operation: keyof typeof WORKSPACE_BOUND_SUBJECTS,
    cwd: string,
  ) {
    const [candidate, workspaceRoot] = yield* Effect.all([
      canonicalizePath(cwd),
      canonicalizePath(config.cwd),
    ]);
    if (
      KnownWorkspaces.isWithinRoot(path, candidate, workspaceRoot) ||
      (yield* knownWorkspaces.contains(candidate))
    ) {
      return;
    }

    return yield* new VcsRepositoryDetectionError({
      operation,
      cwd,
      detail: `Review ${WORKSPACE_BOUND_SUBJECTS[operation]} cwd must stay within the configured workspace root.`,
    });
  });

  const getBranchCommits: ReviewService["Service"]["getBranchCommits"] = Effect.fn(
    "ReviewService.getBranchCommits",
  )(function* (input) {
    yield* assertWorkspaceBoundCwd("ReviewService.getBranchCommits", input.cwd);

    const handle = yield* vcsRegistry.detect({ cwd: input.cwd, requestedKind: "auto" });
    if (!handle) return { commits: [], truncated: false };
    if (handle.kind !== "git") {
      return yield* new VcsUnsupportedOperationError({
        operation: "ReviewService.getBranchCommits",
        kind: handle.kind,
        detail: "Review commit lists require a Git repository.",
      });
    }
    return yield* git.getReviewBranchCommits(input);
  });

  const getDiffPreview: ReviewService["Service"]["getDiffPreview"] = Effect.fn(
    "ReviewService.getDiffPreview",
  )(function* (input) {
    yield* assertWorkspaceBoundCwd("ReviewService.getDiffPreview", input.cwd);

    const handle = yield* vcsRegistry.detect({ cwd: input.cwd, requestedKind: "auto" });
    if (!handle) {
      return {
        cwd: input.cwd,
        generatedAt: yield* DateTime.now,
        sources: [],
      };
    }

    return yield* git.getReviewDiffPreview(input);
  });

  const getDiffFileContents: ReviewService["Service"]["getDiffFileContents"] = Effect.fn(
    "ReviewService.getDiffFileContents",
  )(function* (input) {
    yield* assertWorkspaceBoundCwd("ReviewService.getDiffFileContents", input.cwd);

    const handle = yield* vcsRegistry.detect({ cwd: input.cwd, requestedKind: "auto" });
    if (handle?.kind !== "git") {
      return yield* new VcsUnsupportedOperationError({
        operation: "ReviewService.getDiffFileContents",
        kind: handle?.kind ?? "unknown",
        detail: "Unchanged diff expansion currently requires a Git repository.",
      });
    }

    return yield* git.getReviewDiffFileContents(input);
  });

  const revertDiffHunk: ReviewService["Service"]["revertDiffHunk"] = Effect.fn(
    "ReviewService.revertDiffHunk",
  )(function* (input) {
    yield* assertWorkspaceBoundCwd("ReviewService.revertDiffHunk", input.cwd);
    const normalizedRel = input.path.replaceAll("\\", "/");
    if (
      normalizedRel.length === 0 ||
      path.isAbsolute(input.path) ||
      normalizedRel.split("/").includes("..")
    ) {
      return yield* new CodeReviewError({
        operation: "revertDiffHunk",
        detail: "Hunk path must stay relative to the workspace root.",
      });
    }
    const handle = yield* vcsRegistry.detect({ cwd: input.cwd, requestedKind: "auto" });
    if (handle?.kind !== "git") {
      return yield* new VcsUnsupportedOperationError({
        operation: "ReviewService.revertDiffHunk",
        kind: handle?.kind ?? "unknown",
        detail: "Reverting diff hunks requires a Git repository.",
      });
    }
    const normalizedPatchLines = input.patch.replaceAll("\r\n", "\n").split("\n");
    if (normalizedPatchLines.at(-1) === "") {
      normalizedPatchLines.pop();
    }
    const validateUnifiedHunkLines = (lines: ReadonlyArray<string>): boolean => {
      if (lines.length < 2) return false;
      let remainingOld = 0;
      let remainingNew = 0;
      let inHunk = false;
      for (const line of lines) {
        const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?:\s|$)/u.exec(line);
        if (header !== null) {
          if (inHunk && (remainingOld !== 0 || remainingNew !== 0)) return false;
          remainingOld = header[2] === undefined ? 1 : Number(header[2]);
          remainingNew = header[4] === undefined ? 1 : Number(header[4]);
          inHunk = true;
          continue;
        }
        if (!inHunk) return false;
        if (line.startsWith(" ")) {
          remainingOld -= 1;
          remainingNew -= 1;
        } else if (line.startsWith("-")) {
          remainingOld -= 1;
        } else if (line.startsWith("+")) {
          remainingNew -= 1;
        } else if (!line.startsWith("\\")) {
          return false;
        }
        if (remainingOld < 0 || remainingNew < 0) return false;
      }
      return inHunk && remainingOld === 0 && remainingNew === 0;
    };
    if (input.patch.includes("\0") || !validateUnifiedHunkLines(normalizedPatchLines)) {
      return yield* new CodeReviewError({
        operation: "revertDiffHunk",
        detail: "Patch must contain only valid unified diff hunk lines starting with @@.",
      });
    }

    const realCwd = yield* canonicalizePath(input.cwd);
    const repoTopResult = yield* git
      .execute({
        operation: "ReviewService.revertDiffHunk.topLevel",
        cwd: realCwd,
        args: ["rev-parse", "--show-toplevel"],
        allowNonZeroExit: true,
      })
      .pipe(Effect.map((result) => (result.exitCode === 0 ? result.stdout.trim() : "")));
    const realRepoRoot = yield* canonicalizePath(repoTopResult || realCwd);
    const targetResolved = path.resolve(realCwd, normalizedRel);
    const realParent = yield* canonicalizePath(path.dirname(targetResolved));
    const realTarget = yield* canonicalizePath(targetResolved);
    if (
      !KnownWorkspaces.isWithinRoot(path, realCwd, realRepoRoot) ||
      !KnownWorkspaces.isWithinRoot(path, targetResolved, realCwd) ||
      targetResolved === realCwd ||
      !KnownWorkspaces.isWithinRoot(path, realParent, realCwd) ||
      !KnownWorkspaces.isWithinRoot(path, realTarget, realCwd) ||
      !KnownWorkspaces.isWithinRoot(path, realTarget, realRepoRoot)
    ) {
      return yield* new CodeReviewError({
        operation: "revertDiffHunk",
        detail: "Hunk path resolves outside the repository workspace.",
      });
    }
    const canonicalTarget = path.join(realParent, path.basename(targetResolved));
    const repoRel = path.relative(realRepoRoot, canonicalTarget).replaceAll("\\", "/");
    if (repoRel.length === 0 || repoRel.startsWith("..") || path.isAbsolute(repoRel)) {
      return yield* new CodeReviewError({
        operation: "revertDiffHunk",
        detail: "Hunk path must resolve inside the Git repository root.",
      });
    }

    const quotedOld = quoteGitPatchPath(`a/${repoRel}`);
    const quotedNew = quoteGitPatchPath(`b/${repoRel}`);
    const escapedIncludeRel = repoRel.replace(/([*?[\]\\])/gu, "\\$1");
    const fullPatch = [
      `diff --git ${quotedOld} ${quotedNew}`,
      `--- ${quotedOld}`,
      `+++ ${quotedNew}`,
      `${normalizedPatchLines.join("\n")}\n`,
    ].join("\n");

    const check = yield* git.execute({
      operation: "ReviewService.revertDiffHunk.check",
      cwd: realRepoRoot,
      args: [
        "apply",
        "--check",
        "--reverse",
        "--whitespace=nowarn",
        `--include=${escapedIncludeRel}`,
        "-",
      ],
      stdin: fullPatch,
      allowNonZeroExit: true,
    });
    if (check.exitCode !== 0) {
      return yield* new CodeReviewError({
        operation: "revertDiffHunk",
        detail:
          check.stderr.trim() ||
          "The hunk no longer matches the working file cleanly and was not reverted.",
      });
    }

    yield* git.execute({
      operation: "ReviewService.revertDiffHunk.apply",
      cwd: realRepoRoot,
      args: ["apply", "--reverse", "--whitespace=nowarn", `--include=${escapedIncludeRel}`, "-"],
      stdin: fullPatch,
    });

    return { reverted: true, path: input.path };
  });

  return ReviewService.of({
    getBranchCommits,
    getDiffPreview,
    getDiffFileContents,
    revertDiffHunk,
  });
});

export const layer = Layer.effect(ReviewService, make);
