import { describe, expect, it } from "vite-plus/test";

import {
  EnvironmentId,
  type OrchestrationV2ThreadShell,
  ProjectId,
  ProviderInstanceId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { buildLocalAgentActivity, LOCAL_ACTIVITY_TERMINAL_WINDOW_MS } from "./localAgentActivity";

const NOW = Date.parse("2026-11-29T12:00:00.000Z");
const PROJECT_ID = ProjectId.make("project");

function shell(
  id: string,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell {
  const threadId = ThreadId.make(id);
  return {
    id: threadId,
    projectId: PROJECT_ID,
    title: `Thread ${id}`,
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test-model" },
    runtimeMode: "full-access",
    interactionMode: "default",
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    activeRunId: null,
    latestVisibleMessage: null,
    hasActionableProposedPlan: false,
    itemCount: 0,
    visibleItemCount: 0,
    lastVisitedAt: null,
    deletedAt: null,
    branch: null,
    linkedPullRequest: null,
    status: "running",
    activityRunStatus: null,
    pendingRuntimeRequest: null,
    pendingBackgroundTasks: [],
    latestRunId: null,
    latestRunRequestedAt: null,
    latestRunStartedAt: null,
    latestRunCompletedAt: null,
    latestUserMessageAt: null,
    createdAt: DateTime.makeUnsafe(NOW - 60_000),
    updatedAt: DateTime.makeUnsafe(NOW - 60_000),
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    ...overrides,
  };
}

const environment = (id: string, threads: ReadonlyArray<OrchestrationV2ThreadShell>) => ({
  environmentId: EnvironmentId.make(id),
  projects: [{ id: PROJECT_ID, title: `Project ${id}` }],
  threads,
});

describe("アプリを開いている間の作業状況", () => {
  it("つながっている環境をすべて合算し、人を待つものを先頭に並べる", () => {
    const activity = buildLocalAgentActivity(
      [
        environment("studio", [
          shell("running", { updatedAt: DateTime.makeUnsafe(NOW - 1_000) }),
          shell("idle", { status: "idle" }),
        ]),
        environment("laptop", [
          shell("approval", {
            pendingRuntimeRequest: {
              id: RuntimeRequestId.make("request"),
              kind: "command",
              createdAt: DateTime.makeUnsafe(NOW),
            },
          }),
          shell("done", {
            status: "completed",
            latestRunCompletedAt: DateTime.makeUnsafe(NOW - 10_000),
          }),
          shell("old-done", {
            status: "completed",
            latestRunCompletedAt: DateTime.makeUnsafe(NOW - LOCAL_ACTIVITY_TERMINAL_WINDOW_MS - 1),
          }),
        ]),
      ],
      NOW,
    );
    expect(activity.coveredEnvironments).toEqual(["studio", "laptop"]);
    expect(
      activity.aggregate?.activities.map((row) => [row.environmentId, row.threadId, row.phase]),
    ).toEqual([
      ["laptop", "approval", "waiting_for_approval"],
      ["studio", "running", "running"],
      ["laptop", "done", "completed"],
    ]);
    expect(activity.aggregate).toMatchObject({
      activeCount: 2,
      subtitle: "Agent work in progress",
      updatedAt: new Date(NOW).toISOString(),
    });
    expect(activity.aggregate?.activities[0]).toMatchObject({
      threadTitle: "Thread approval",
      projectTitle: "Project laptop",
      status: "Approval",
      deepLink: "/threads/laptop/approval",
    });
  });

  it("作業が無くても、見た環境は返す（ウィジェットはそのホストの古い push を使わない）", () => {
    expect(
      buildLocalAgentActivity([environment("studio", [shell("idle", { status: "idle" })])], NOW),
    ).toEqual({ aggregate: null, coveredEnvironments: ["studio"] });
  });
});
