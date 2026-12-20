import * as Schema from "effect/Schema";

import { GitRefName, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

/** Uses the managed worktree folder; handoff detaches the provider, ending this turn and resuming there next run. */
export const WorktreeMcpHandoffInput = Schema.Struct({
  branch: GitRefName,
  baseRef: Schema.optional(
    GitRefName.annotate({
      description: "Default: checked-out branch.",
    }),
  ),
  startFromOrigin: Schema.optional(
    Schema.Boolean.annotate({
      description:
        "True: fetch, start from the remote ref; check `startedFromOrigin`. Default: server setting.",
    }),
  ),
  runSetupScript: Schema.optional(
    Schema.Boolean.annotate({
      description: "Default true.",
    }),
  ),
  continuationPrompt: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(120_000)).annotate({
      description:
        "Instructions for the next turn. Omit to continue the current task in the worktree.",
    }),
  ),
});
export type WorktreeMcpHandoffInput = typeof WorktreeMcpHandoffInput.Type;

export const WorktreeMcpSetupScriptStatus = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("started"),
    scriptName: TrimmedNonEmptyString,
    terminalId: TrimmedNonEmptyString,
  }),
  Schema.Struct({
    status: Schema.Literal("no-script"),
  }),
  Schema.Struct({
    status: Schema.Literal("skipped"),
  }),
  Schema.Struct({
    status: Schema.Literal("failed"),
    detail: Schema.String,
  }),
]);
export type WorktreeMcpSetupScriptStatus = typeof WorktreeMcpSetupScriptStatus.Type;

export const WorktreeMcpContinuationStatus = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("scheduled"),
    delivery: Schema.Literals(["started", "queued", "steered", "restarted"]),
  }),
  Schema.Struct({
    status: Schema.Literal("skipped"),
  }),
  Schema.Struct({
    status: Schema.Literal("failed"),
    detail: Schema.String,
  }),
]);
export type WorktreeMcpContinuationStatus = typeof WorktreeMcpContinuationStatus.Type;

export const WorktreeMcpHandoffResult = Schema.Struct({
  worktreePath: TrimmedNonEmptyString,
  branch: GitRefName,
  baseRef: GitRefName,
  startedFromOrigin: Schema.Boolean,
  setupScript: WorktreeMcpSetupScriptStatus,
  continuation: WorktreeMcpContinuationStatus,
  note: Schema.String,
});
export type WorktreeMcpHandoffResult = typeof WorktreeMcpHandoffResult.Type;

export const WorktreeMcpStatusResult = Schema.Struct({
  attached: Schema.Boolean,
  worktreePath: Schema.NullOr(TrimmedNonEmptyString),
  branch: Schema.NullOr(GitRefName),
  projectWorkspaceRoot: TrimmedNonEmptyString,
  defaultStartFromOrigin: Schema.Boolean.annotate({
    description: "`startFromOrigin` default for `t3_worktree_handoff`.",
  }),
});
export type WorktreeMcpStatusResult = typeof WorktreeMcpStatusResult.Type;

export class WorktreeMcpFailure extends Schema.TaggedError<WorktreeMcpFailure>()(
  "WorktreeMcpFailure",
  {
    code: Schema.Literals([
      "capability_denied",
      "thread_not_found",
      "project_not_found",
      "already_in_worktree",
      "handoff_in_progress",
      "invalid_request",
      "operation_failed",
      "thread_credential_required",
    ]),
    message: Schema.String,
  },
) {}

export const WorktreeMcpMergeBackInput = Schema.Struct({
  threadId: Schema.optional(ThreadId),
  targetBranch: Schema.optional(
    GitRefName.annotate({
      description:
        "Target branch in the main checkout to merge into. Defaults to the current checked-out branch of the main checkout (or parent thread's branch).",
    }),
  ),
  squash: Schema.optional(
    Schema.Boolean.annotate({
      description:
        "Merge with --squash and create one commit instead of a merge commit. Default false.",
    }),
  ),
  removeWorktree: Schema.optional(
    Schema.Boolean.annotate({
      description: "Remove the child worktree and its branch after a clean merge. Default true.",
    }),
  ),
});
export type WorktreeMcpMergeBackInput = typeof WorktreeMcpMergeBackInput.Type;

export const WorktreeMcpMergeBackResult = Schema.Struct({
  status: Schema.Literals(["merged", "conflict", "nothing_to_merge"]),
  targetBranch: GitRefName,
  sourceBranch: GitRefName,
  mergedCommitSha: Schema.NullOr(TrimmedNonEmptyString),
  conflictedFiles: Schema.Array(Schema.String),
  removedWorktree: Schema.Boolean,
  message: Schema.String,
});
export type WorktreeMcpMergeBackResult = typeof WorktreeMcpMergeBackResult.Type;

export const WorktreeMcpCleanupEmptyInput = Schema.Struct({
  threadId: Schema.optional(ThreadId),
  dryRun: Schema.optional(
    Schema.Boolean.annotate({
      description: "List removable empty worktrees without deleting them. Default false.",
    }),
  ),
});
export type WorktreeMcpCleanupEmptyInput = typeof WorktreeMcpCleanupEmptyInput.Type;

export const WorktreeCleanupCandidate = Schema.Struct({
  worktreePath: TrimmedNonEmptyString,
  branch: Schema.NullOr(GitRefName),
});
export type WorktreeCleanupCandidate = typeof WorktreeCleanupCandidate.Type;

export const WorktreeKeptCandidate = Schema.Struct({
  worktreePath: TrimmedNonEmptyString,
  branch: Schema.NullOr(GitRefName),
  reason: Schema.String,
});
export type WorktreeKeptCandidate = typeof WorktreeKeptCandidate.Type;

export const WorktreeMcpCleanupEmptyResult = Schema.Struct({
  removed: Schema.Array(WorktreeCleanupCandidate),
  kept: Schema.Array(WorktreeKeptCandidate),
});
export type WorktreeMcpCleanupEmptyResult = typeof WorktreeMcpCleanupEmptyResult.Type;
