import type {
  CodeReviewFinding,
  EnvironmentId,
  GenerateLocalReviewGuideResult,
  ProjectId,
  RunCodeReviewResult,
  ThreadId,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { BookOpenIcon, ShieldCheckIcon, Trash2Icon, XIcon } from "lucide-react";
import { T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";

import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";

import { gitEnvironment } from "../../state/git";
import { reviewEnvironment } from "../../state/review";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";

const SEVERITY_VARIANT: Record<
  CodeReviewFinding["severity"],
  "error" | "warning" | "info" | "secondary"
> = {
  critical: "error",
  high: "warning",
  medium: "info",
  low: "secondary",
};

export function LocalReviewToolsHeaderButtons({
  environmentId,
  cwd,
  projectId,
  threadId,
  mode,
  baseRef,
  isWorktreeThread,
  isRunningReview,
  isRunningGuide,
  onRunReview,
  onRunGuide,
  onAfterWorktreeChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly projectId: ProjectId | null;
  readonly threadId: ThreadId | null;
  readonly mode: "working-tree" | "branch-range";
  readonly baseRef: string | null;
  readonly isWorktreeThread: boolean;
  readonly isRunningReview: boolean;
  readonly isRunningGuide: boolean;
  readonly onRunReview: (result: RunCodeReviewResult) => void;
  readonly onRunGuide: (result: GenerateLocalReviewGuideResult) => void;
  readonly onAfterWorktreeChange: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const runCodeReview = useAtomCommand(reviewEnvironment.runCodeReview);
  const generateLocalGuide = useAtomCommand(reviewEnvironment.generateLocalGuide);
  const mergeWorktreeBack = useAtomCommand(gitEnvironment.mergeWorktreeBack);
  const cleanupEmptyWorktrees = useAtomCommand(gitEnvironment.cleanupEmptyWorktrees);
  const canRunReview = useAtomValue(reviewEnvironment.runCodeReview.permissionAtom(environmentId));
  const canGenerateGuide = useAtomValue(
    reviewEnvironment.generateLocalGuide.permissionAtom(environmentId),
  );
  const canMergeWorktree = useAtomValue(
    gitEnvironment.mergeWorktreeBack.permissionAtom(environmentId),
  );
  const canCleanupWorktrees = useAtomValue(
    gitEnvironment.cleanupEmptyWorktrees.permissionAtom(environmentId),
  );
  const [reviewPending, setReviewPending] = useState(false);
  const [guidePending, setGuidePending] = useState(false);
  const [mergeConfirmOpen, setMergeConfirmOpen] = useState(false);
  const [merging, setMerging] = useState(false);
  const [cleaning, setCleaning] = useState(false);

  const handleRunReview = () => {
    if (reviewPending || isRunningReview) return;
    setReviewPending(true);
    void runCodeReview({
      environmentId,
      input: {
        cwd,
        mode,
        projectId,
        ...(mode === "branch-range" && baseRef ? { baseRef } : {}),
      },
    })
      .then((result) => {
        if (result._tag === "Failure") {
          toastManager.add({
            type: "error",
            title: gt`Code review failed`,
            description:
              thrownErrorMessage(squashAtomCommandFailure(result), messages) ??
              gt`Could not run automated review.`,
          });
          return;
        }
        onRunReview(result.value);
      })
      .finally(() => {
        setReviewPending(false);
      });
  };

  const handleRunGuide = () => {
    if (guidePending || isRunningGuide) return;
    setGuidePending(true);
    void generateLocalGuide({
      environmentId,
      input: {
        cwd,
        mode,
        projectId,
        ...(mode === "branch-range" && baseRef ? { baseRef } : {}),
      },
    })
      .then((result) => {
        if (result._tag === "Failure") {
          toastManager.add({
            type: "error",
            title: gt`Local review guide failed`,
            description:
              thrownErrorMessage(squashAtomCommandFailure(result), messages) ??
              gt`Could not generate local review guide.`,
          });
          return;
        }
        onRunGuide(result.value);
      })
      .finally(() => {
        setGuidePending(false);
      });
  };

  const handleConfirmMergeBack = () => {
    if (!threadId || merging) return;
    setMerging(true);
    void mergeWorktreeBack({
      environmentId,
      input: { threadId },
    })
      .then((result) => {
        if (result._tag === "Failure") {
          toastManager.add({
            type: "error",
            title: gt`Merge worktree failed`,
            description:
              thrownErrorMessage(squashAtomCommandFailure(result), messages) ??
              gt`Could not merge worktree back.`,
          });
          return;
        }
        const value = result.value;
        toastManager.add({
          type: value.status === "conflict" ? "error" : "success",
          title:
            value.status === "merged"
              ? gt`Merged worktree into target branch`
              : value.status === "conflict"
                ? gt`Merge conflict detected`
                : gt`Nothing to merge`,
          description: value.message,
        });
        setMergeConfirmOpen(false);
        onAfterWorktreeChange();
      })
      .finally(() => {
        setMerging(false);
      });
  };

  const handleCleanupEmpty = () => {
    if (cleaning) return;
    setCleaning(true);
    void cleanupEmptyWorktrees({
      environmentId,
      input: {
        ...(threadId ? { threadId } : {}),
        dryRun: false,
      },
    })
      .then((result) => {
        if (result._tag === "Failure") {
          toastManager.add({
            type: "error",
            title: gt`Worktree cleanup failed`,
            description:
              thrownErrorMessage(squashAtomCommandFailure(result), messages) ??
              gt`Could not clean empty worktrees.`,
          });
          return;
        }
        const removedCount = result.value.removed.length;
        toastManager.add({
          type: "success",
          title:
            removedCount === 0
              ? gt`No empty worktrees to remove`
              : gt`Removed ${{ count: removedCount }} empty worktree(s)`,
        });
        if (removedCount > 0) onAfterWorktreeChange();
      })
      .finally(() => {
        setCleaning(false);
      });
  };

  const isBusy = reviewPending || guidePending || isRunningReview || isRunningGuide;
  const canShowWorktreeTools =
    isWorktreeThread && threadId !== null && (canMergeWorktree || canCleanupWorktrees);
  if (!canRunReview && !canGenerateGuide && !canShowWorktreeTools) {
    return null;
  }

  return (
    <>
      <DropdownMenu>
        <SharedTooltipTrigger
          render={
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={gt`AI review and worktree tools`}
                />
              }
            />
          }
          label={gt`AI review & worktree tools`}
        >
          <ShieldCheckIcon className={isBusy ? "size-3.5 opacity-60" : "size-3.5"} aria-hidden />
        </SharedTooltipTrigger>
        <DropdownMenuContent align="end">
          {canRunReview ? (
            <DropdownMenuItem disabled={reviewPending || isRunningReview} onClick={handleRunReview}>
              <ShieldCheckIcon className="size-3.5" aria-hidden />
              <span>{reviewPending ? <T>Reviewing…</T> : <T>AI review</T>}</span>
            </DropdownMenuItem>
          ) : null}
          {canGenerateGuide ? (
            <DropdownMenuItem disabled={guidePending || isRunningGuide} onClick={handleRunGuide}>
              <BookOpenIcon className="size-3.5" aria-hidden />
              <span>{guidePending ? <T>Guiding…</T> : <T>Walkthrough</T>}</span>
            </DropdownMenuItem>
          ) : null}
          {canShowWorktreeTools ? (
            <>
              {canRunReview || canGenerateGuide ? <DropdownMenuSeparator /> : null}
              {canMergeWorktree ? (
                <DropdownMenuItem disabled={merging} onClick={() => setMergeConfirmOpen(true)}>
                  <PullRequestGlyph.merged className="size-3.5" aria-hidden />
                  <span>{merging ? <T>Merging…</T> : <T>Merge back</T>}</span>
                </DropdownMenuItem>
              ) : null}
              {canCleanupWorktrees ? (
                <DropdownMenuItem disabled={cleaning} onClick={handleCleanupEmpty}>
                  <Trash2Icon className="size-3.5" aria-hidden />
                  <span>{cleaning ? <T>Cleaning…</T> : <T>Clean empty worktrees</T>}</span>
                </DropdownMenuItem>
              ) : null}
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {canShowWorktreeTools && canMergeWorktree ? (
        <AlertDialog open={mergeConfirmOpen} onOpenChange={setMergeConfirmOpen}>
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>
                <T>Merge worktree back to base branch?</T>
              </AlertDialogTitle>
              <AlertDialogDescription>
                <T>
                  Commits from this child worktree will be merged back into its target branch, and
                  cleanly merged worktrees will be removed. Ensure all changes are committed.
                </T>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button variant="outline" />}>
                <T>Cancel</T>
              </AlertDialogClose>
              <Button disabled={merging} onClick={handleConfirmMergeBack}>
                {merging ? <T>Merging…</T> : <T>Merge back</T>}
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      ) : null}
    </>
  );
}

export function LocalReviewResultsStrip({
  reviewResult,
  guideResult,
  onClearReview,
  onClearGuide,
  onRevealFile,
}: {
  readonly reviewResult: RunCodeReviewResult | null;
  readonly guideResult: GenerateLocalReviewGuideResult | null;
  readonly onClearReview: () => void;
  readonly onClearGuide: () => void;
  readonly onRevealFile: (path: string) => void;
}) {
  const gt = useGT();
  if (!reviewResult && !guideResult) return null;

  return (
    <div className="max-h-60 shrink-0 space-y-2 overflow-auto border-b border-border bg-card/50 px-3 py-2 text-xs">
      {reviewResult ? (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-foreground">
              <T>
                2-stage review: <Var>{reviewResult.findings.length}</Var> verified finding(s)
              </T>
              {reviewResult.droppedUnverifiedCount > 0 ? (
                <span className="ml-2 text-2xs font-normal text-muted-foreground">
                  <T>
                    (<Var>{reviewResult.droppedUnverifiedCount}</Var> unverified dropped)
                  </T>
                </span>
              ) : null}
            </span>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Close AI review results`}
              onClick={onClearReview}
            >
              <XIcon className="size-3" />
            </Button>
          </div>
          {reviewResult.findings.length === 0 ? (
            <p className="text-muted-foreground">
              <T>No verified bugs or regressions found.</T>
            </p>
          ) : (
            <div className="space-y-1">
              {reviewResult.findings.map((finding) => (
                <button
                  key={`${finding.path}:${finding.startLine}:${finding.endLine}:${finding.severity}:${finding.title}`}
                  type="button"
                  onClick={() => onRevealFile(finding.path)}
                  className="block w-full rounded border border-border/70 bg-background/80 px-2.5 py-1.5 text-left hover:bg-accent/50"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant={SEVERITY_VARIANT[finding.severity]} size="sm">
                      {finding.severity}
                    </Badge>
                    <span className="font-mono text-2xs text-muted-foreground">
                      {finding.path}:{finding.startLine}
                    </span>
                    <span className="font-medium text-foreground">{finding.title}</span>
                  </div>
                  <p className="mt-0.5 text-muted-foreground">{finding.reason}</p>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {guideResult ? (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-foreground">
              <T>
                Local walkthrough (<Var>{guideResult.guide.stops.length}</Var> stops)
              </T>
              {guideResult.droppedAttentionCount > 0 ? (
                <span className="ml-2 text-2xs font-normal text-muted-foreground">
                  <T>
                    (<Var>{guideResult.droppedAttentionCount}</Var> speculative markers pruned)
                  </T>
                </span>
              ) : null}
            </span>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Close local walkthrough`}
              onClick={onClearGuide}
            >
              <XIcon className="size-3" />
            </Button>
          </div>
          <div className="space-y-1">
            {guideResult.guide.stops.map((stop, index) => {
              const targetPath = stop.excerpts[0]?.path ?? stop.files[0]?.path ?? null;
              return (
                <div
                  key={`${stop.title}:${stop.files.map((file) => file.path).join(",")}:${stop.excerpts[0]?.start ?? 0}:${stop.summary}`}
                  className="rounded border border-border/70 bg-background/80 px-2.5 py-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="font-medium text-foreground">
                      {index + 1}. {stop.title}
                    </span>
                    {stop.attention ? (
                      <Badge variant="warning" size="sm">
                        {stop.attention.kind}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="mt-0.5 text-muted-foreground">{stop.summary}</p>
                  {stop.attention ? (
                    <p className="mt-0.5 text-warning">{stop.attention.note}</p>
                  ) : null}
                  {targetPath ? (
                    <button
                      type="button"
                      className="mt-1 font-mono text-2xs text-primary hover:underline"
                      onClick={() => onRevealFile(targetPath)}
                    >
                      {targetPath}
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
