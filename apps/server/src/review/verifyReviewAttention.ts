import type { ModelSelection, ProjectId, PullRequestReviewGuideStop } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import type { ReviewGuideChange } from "../pullRequest/pullRequestReviewGuideNormalize.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";

const AttentionVerificationSchema = Schema.Struct({
  verdicts: Schema.Array(
    Schema.Struct({
      stopIndex: Schema.Int,
      keep: Schema.Boolean,
    }),
  ),
});

function readBoundedSnippet(
  fileSystem: FileSystem.FileSystem,
  pathService: Path.Path,
  cwd: string,
  relPath: string,
  startLine: number,
  endLine: number,
): Effect.Effect<string> {
  const full = pathService.resolve(cwd, relPath);
  const relative = pathService.relative(cwd, full);
  if (relative === "" || relative.startsWith("..") || pathService.isAbsolute(relative)) {
    return Effect.succeed("(outside workspace)");
  }
  return Effect.gen(function* () {
    const realCwd = yield* fileSystem.realPath(cwd);
    const realFull = yield* fileSystem.realPath(full);
    const realRelative = pathService.relative(realCwd, realFull);
    if (
      realRelative === "" ||
      realRelative.startsWith("..") ||
      pathService.isAbsolute(realRelative)
    ) {
      return "(outside workspace)";
    }
    const content = yield* fileSystem.readFileString(realFull);
    const lines = content.split(/\r?\n/u);
    const from = Math.max(1, startLine - 10);
    const to = Math.min(lines.length, Math.max(from, endLine) + 10);
    return lines
      .slice(from - 1, to)
      .map((line, index) => `${from + index}: ${line}`)
      .join("\n")
      .slice(0, 3_000);
  }).pipe(Effect.orElseSucceed(() => "(file unavailable in checkout)"));
}

/**
 * Adversarial second pass on review guide `attention` markers. Challenges each flagged concern
 * against actual changed files and drops speculative items that lack direct evidence.
 */
export const verifyReviewGuideAttention = Effect.fn("review.verifyReviewGuideAttention")(
  function* (input: {
    readonly cwd: string;
    readonly modelSelection: ModelSelection;
    readonly projectId: ProjectId | null | undefined;
    readonly stops: ReadonlyArray<PullRequestReviewGuideStop>;
    readonly change: ReviewGuideChange;
    readonly textGeneration: Pick<TextGeneration.TextGeneration["Service"], "generateStructured">;
    readonly fileSystem: FileSystem.FileSystem;
    readonly pathService: Path.Path;
    readonly readExcerptSnippet?: (
      excerpt: PullRequestReviewGuideStop["excerpts"][number],
    ) => Effect.Effect<string>;
  }) {
    const { textGeneration, fileSystem, pathService, readExcerptSnippet } = input;

    const flagged = input.stops
      .map((stop, stopIndex) => ({ stop, stopIndex }))
      .filter((entry) => entry.stop.attention !== null);

    if (flagged.length === 0 || textGeneration.generateStructured === undefined) {
      return {
        stops: [...input.stops],
        verifyPassRan: false,
        droppedAttentionCount: 0,
      };
    }

    const evidenceBlocks = yield* Effect.forEach(flagged, ({ stop, stopIndex }) =>
      Effect.gen(function* () {
        const targetExcerpt = stop.excerpts[0];
        const snippet =
          targetExcerpt !== undefined
            ? yield* readExcerptSnippet !== undefined
                ? readExcerptSnippet(targetExcerpt)
                : readBoundedSnippet(
                    fileSystem,
                    pathService,
                    input.cwd,
                    targetExcerpt.path,
                    targetExcerpt.start,
                    targetExcerpt.end,
                  )
            : `Files: ${stop.files.map((file) => file.path).join(", ")}`;
        return [
          `[${stopIndex}] Stop: ${stop.title}`,
          `Attention (${stop.attention!.kind}): ${stop.attention!.note}`,
          `Hunk files present in diff: ${
            stop.excerpts
              .map((e) => e.path)
              .filter((p) => input.change.files.includes(p))
              .join(", ") || "none"
          }`,
          `Code snippet:\n${snippet}`,
        ].join("\n");
      }),
    );

    const prompt = [
      "You are performing a strict adversarial second-pass verification of review-guide attention markers.",
      "Challenge each flagged attention item against the actual changed code below.",
      "Set keep=true ONLY if the attention marker points to a real, concrete tradeoff, API/contract impact, product/accessibility decision, or risk genuinely grounded in the snippet and diff.",
      "Set keep=false if it is speculative, contradicts the code, or merely nitpicks style/naming/missing tests.",
      "",
      ...evidenceBlocks,
    ].join("\n\n");

    const verified = yield* textGeneration
      .generateStructured({
        operation: "generateReviewGuide",
        cwd: input.cwd,
        prompt,
        outputSchema: AttentionVerificationSchema,
        modelSelection: input.modelSelection,
        projectId: input.projectId ?? null,
      })
      .pipe(Effect.orElseSucceed(() => null));

    if (verified === null) {
      return {
        stops: [...input.stops],
        verifyPassRan: false,
        droppedAttentionCount: 0,
      };
    }

    const keepByIndex = new Map(verified.verdicts.map((v) => [v.stopIndex, v.keep]));
    let droppedAttentionCount = 0;
    const stops = input.stops.map((stop, index) => {
      if (stop.attention === null) return stop;
      if (keepByIndex.get(index) === false) {
        droppedAttentionCount += 1;
        return { ...stop, attention: null };
      }
      return stop;
    });

    return {
      stops,
      verifyPassRan: true,
      droppedAttentionCount,
    };
  },
);
