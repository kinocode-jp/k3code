import type { EnvironmentId } from "@t3tools/contracts";
import {
  diffHunkKey,
  extractUnifiedDiffHunks,
  type UnifiedDiffHunkEntry,
} from "@t3tools/client-runtime/review-guide-tour";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { CheckIcon, Undo2Icon } from "lucide-react";
import { T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";

import { reviewEnvironment } from "../../state/review";
import { useAtomCommand } from "../../state/use-atom-command";
import { cn } from "../../lib/utils";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";

export function resolveFilePatchFromDiffBundle(
  bundleDiff: string | undefined | null,
  filePath: string,
): string | null {
  if (!bundleDiff) return null;
  const normalized = filePath.replaceAll("\\", "/");
  const sections = bundleDiff.split(/(?=^diff --git )/m);
  for (const section of sections) {
    if (!section.startsWith("diff --git ")) continue;
    const firstLineEnd = section.indexOf("\n");
    const header = firstLineEnd >= 0 ? section.slice(0, firstLineEnd) : section;
    if (header.includes(` b/${normalized}`) || section.includes(`\n+++ b/${normalized}\n`)) {
      return section;
    }
  }
  return null;
}

export function DiffFileHunkActions({
  environmentId,
  cwd,
  filePath,
  rawFileDiff,
  scopeKey,
  canRevert,
  checkedKeys,
  onToggleChecked,
  onReverted,
}: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly filePath: string;
  readonly rawFileDiff: string | null;
  readonly scopeKey: string;
  readonly canRevert: boolean;
  readonly checkedKeys: Readonly<Record<string, boolean>>;
  readonly onToggleChecked: (hunkKey: string) => void;
  readonly onReverted: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const revertDiffHunk = useAtomCommand(reviewEnvironment.revertDiffHunk);
  const [confirmHunk, setConfirmHunk] = useState<UnifiedDiffHunkEntry | null>(null);
  const [reverting, setReverting] = useState(false);

  if (!rawFileDiff) return null;
  const hunks = extractUnifiedDiffHunks(rawFileDiff, filePath);
  if (hunks.length === 0) return null;

  const handleConfirmRevert = () => {
    if (!confirmHunk || reverting) return;
    setReverting(true);
    void revertDiffHunk({
      environmentId,
      input: {
        cwd,
        path: filePath,
        patch: confirmHunk.patch,
      },
    })
      .then((result) => {
        if (result._tag === "Failure") {
          toastManager.add({
            type: "error",
            title: gt`Could not revert hunk`,
            description:
              thrownErrorMessage(squashAtomCommandFailure(result), messages) ??
              gt`The hunk may no longer apply cleanly.`,
          });
          return;
        }
        toastManager.add({
          type: "success",
          title: gt`Reverted hunk in ${{ path: filePath }}`,
        });
        setConfirmHunk(null);
        onReverted();
      })
      .finally(() => {
        setReverting(false);
      });
  };

  return (
    <>
      <span className="inline-flex flex-wrap items-center gap-1" data-diff-hunk-actions>
        {hunks.map((hunk, index) => {
          const key = diffHunkKey(
            scopeKey,
            filePath,
            hunk.oldStart,
            hunk.oldLines,
            hunk.newStart,
            hunk.newLines,
          );
          const isChecked = checkedKeys[key] === true;
          return (
            <span
              key={key}
              className={cn(
                "inline-flex items-center rounded border px-1 py-0.5 text-3xs leading-none",
                isChecked
                  ? "border-success/50 bg-success/10 text-success"
                  : "border-border/60 bg-muted/40 text-muted-foreground",
              )}
            >
              <SharedTooltipTrigger
                render={
                  <button
                    type="button"
                    className="inline-flex items-center gap-0.5 hover:text-foreground"
                    aria-pressed={isChecked}
                    aria-label={isChecked ? gt`Unmark hunk reviewed` : gt`Mark hunk reviewed`}
                    onClick={() => onToggleChecked(key)}
                  />
                }
                label={isChecked ? gt`Unmark hunk reviewed` : gt`Mark hunk reviewed`}
              >
                <CheckIcon className="size-2.5" />
                <span>#{index + 1}</span>
              </SharedTooltipTrigger>
              {canRevert ? (
                <SharedTooltipTrigger
                  render={
                    <button
                      type="button"
                      className="ml-1 inline-flex items-center text-muted-foreground hover:text-destructive"
                      aria-label={gt`Revert hunk #${{ n: String(index + 1) }}`}
                      onClick={() => setConfirmHunk(hunk)}
                    />
                  }
                  label={gt`Revert hunk #${{ n: String(index + 1) }}`}
                >
                  <Undo2Icon className="size-2.5" />
                </SharedTooltipTrigger>
              ) : null}
            </span>
          );
        })}
      </span>

      <AlertDialog
        open={confirmHunk !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmHunk(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>Revert this hunk?</T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>
                This reverses the selected change hunk in{" "}
                <code className="font-mono text-foreground">
                  <Var>{filePath}</Var>
                </code>{" "}
                in the working tree using git apply --reverse.
              </T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button variant="destructive" disabled={reverting} onClick={handleConfirmRevert}>
              {reverting ? <T>Reverting…</T> : <T>Revert hunk</T>}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
