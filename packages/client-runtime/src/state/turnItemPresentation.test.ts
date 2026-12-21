import { mSource } from "gt-i18n";
import { errorText, workspaceFailureLabel } from "../contractLabels.ts";
import {
  ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { workspacePreparationRetryRunIds } from "./turnItemPresentation.ts";

function command(input: string): OrchestrationV2TurnItem {
  const now = DateTime.makeUnsafe("2026-08-03T00:00:00.000Z");
  return {
    id: TurnItemId.make("item-command"),
    threadId: ThreadId.make("thread-1"),
    runId: RunId.make("run-1"),
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 1,
    status: "completed",
    title: "Workspace ready",
    startedAt: now,
    completedAt: now,
    updatedAt: now,
    type: "command_execution",
    input,
    output: "Workspace preparation completed.",
    exitCode: 0,
  };
}

function preparationFailure(
  status: OrchestrationV2TurnItem["status"],
  code: string | null = ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE,
): OrchestrationV2TurnItem {
  const {
    input: _input,
    output: _output,
    exitCode: _exitCode,
    ...base
  } = command("") as Extract<OrchestrationV2TurnItem, { type: "command_execution" }>;
  return {
    ...base,
    id: TurnItemId.make("item-error"),
    status,
    title: "Workspace preparation failed",
    type: "error",
    failure: { class: "validation_error", message: "fetch failed", code, retryable: false },
  };
}

it("作業ツリー作成の権限エラーはパスを残し、他の失敗は書き換えない", () => {
  const path = String.raw`C:\Project\.agents`;
  const message =
    "Workspace preparation failed during provision worktree: Could not create the worktrees: PermissionDenied: FileSystem.symlink (" +
    path +
    ")";
  const display = workspaceFailureLabel({
    code: ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE,
    message,
  });
  expect(display?.message).toContain(path);
  expect(display?.message).not.toContain("FileSystem.symlink");
  expect(workspaceFailureLabel({ message })).toBeNull();
});
it("準備の工程と既知の原因を翻訳し、外部コマンドの詳細を保持する", () => {
  const resolve = ((label: Parameters<typeof mSource>[0]) =>
    label === "Run setup script"
      ? "スクリプト実行"
      : label === "Permission denied"
        ? "権限不足"
        : mSource(label)) as typeof mSource;
  expect(
    errorText(
      "Workspace preparation failed during run setup script: PermissionDenied: FileSystem.open (C:/x)",
      resolve,
    ),
  ).toBe("Workspace preparation failed · スクリプト実行 · 権限不足 · C:/x");
  expect(
    errorText("Workspace preparation failed during run setup script: npm failed\nexit 2", resolve),
  ).toContain("スクリプト実行 · npm failed\nexit 2");
  expect(errorText("third-party error", resolve)).toBe("third-party error");
});
const worktree = { type: "worktree", baseRef: "main" } as const;
function run(
  status: OrchestrationV2Run["status"],
  workspacePreparation?: typeof worktree,
): Pick<OrchestrationV2Run, "id" | "status" | "startedAt" | "workspacePreparation"> {
  return {
    id: RunId.make("run-1"),
    status,
    startedAt: null,
    ...(workspacePreparation === undefined ? {} : { workspacePreparation }),
  };
}

describe("workspacePreparationRetryRunIds", () => {
  it("offers a retry while the run still ends in its failed preparation", () => {
    const failure = [preparationFailure("failed")];
    expect([...workspacePreparationRetryRunIds([run("failed", worktree)], failure)]).toEqual([
      RunId.make("run-1"),
    ]);
    expect(workspacePreparationRetryRunIds([run("preparing", worktree)], failure).size).toBe(0);
    expect(workspacePreparationRetryRunIds([run("failed")], failure).size).toBe(0);
    expect(
      workspacePreparationRetryRunIds(
        [run("failed", worktree)],
        [preparationFailure("failed", "provider_crashed")],
      ).size,
    ).toBe(0);
  });
});
