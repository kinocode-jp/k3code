import {
  type EnvironmentId,
  isListedThreadLineage,
  type OrchestrationV2ThreadShell,
  type Project,
} from "@t3tools/contracts";
import type {
  RelayAgentActivityAggregateRow,
  RelayAgentActivityAggregateState,
} from "@t3tools/contracts/relay";
import { projectThreadAwarenessV2 } from "@t3tools/shared/agentAwareness";
import * as DateTime from "effect/DateTime";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

/** 終わった作業は、この時間のあいだだけ「完了」「失敗」として載せる。 */
export const LOCAL_ACTIVITY_TERMINAL_WINDOW_MS = 30 * 60_000;
const MAX_ROWS = 10;

export interface LocalActivityEnvironment {
  readonly environmentId: EnvironmentId;
  readonly projects: ReadonlyArray<Pick<Project, "id" | "title">>;
  readonly threads: ReadonlyArray<OrchestrationV2ThreadShell>;
}

export interface LocalAgentActivity {
  /** 載せる作業が無ければ null（ウィジェットは「動いているエージェントはありません」）。 */
  readonly aggregate: RelayAgentActivityAggregateState | null;
  /** 集約に使った環境。ウィジェットは、これらのホストの古い push を使わない。 */
  readonly coveredEnvironments: ReadonlyArray<EnvironmentId>;
}

const phaseRank = (phase: RelayAgentActivityAggregateRow["phase"]) => {
  switch (phase) {
    case "waiting_for_approval":
    case "waiting_for_input":
      return 0;
    case "failed":
      return 1;
    case "starting":
    case "running":
      return 2;
    default:
      return 3;
  }
};

const statusOf = (phase: RelayAgentActivityAggregateRow["phase"], resolve: MessageResolver) => {
  switch (phase) {
    case "starting":
      return resolve(msg("Connecting", { $context: "agent status" }));
    case "running":
      return resolve(msg("Working", { $context: "agent status" }));
    case "waiting_for_approval":
      return resolve(msg("Approval", { $context: "agent waits for an approval" }));
    case "waiting_for_input":
      return resolve(msg("Input", { $context: "agent waits for user input" }));
    case "completed":
      return resolve(msg("Done", { $context: "agent work status" }));
    case "failed":
      return resolve(msg("Failed", { $context: "agent work status" }));
    case "stale":
      return resolve(msg("Out of date"));
  }
};

/**
 * アプリを開いている間の作業状況。つながっている環境のスレッドから、T3 Connect のリレーが
 * 作るものと同じ形の集約を作る（ウィジェットと Live Activity は、どちらの経路でも同じ描き方）。
 */
export function buildLocalAgentActivity(
  environments: ReadonlyArray<LocalActivityEnvironment>,
  now: number,
  resolve: MessageResolver = m,
): LocalAgentActivity {
  const rows: Array<RelayAgentActivityAggregateRow & { readonly updatedAtMs: number }> = [];
  for (const environment of environments) {
    const projectById = new Map(environment.projects.map((project) => [project.id, project]));
    for (const thread of environment.threads) {
      if (thread.archivedAt !== null || !isListedThreadLineage(thread.lineage)) continue;
      const project = projectById.get(thread.projectId);
      if (project === undefined) continue;
      const state = projectThreadAwarenessV2({
        environmentId: environment.environmentId,
        project,
        thread,
      });
      if (state === null) continue;
      if (state.phase === "completed" || state.phase === "failed") {
        const endedAt =
          thread.latestRunCompletedAt == null
            ? null
            : DateTime.toEpochMillis(thread.latestRunCompletedAt);
        if (endedAt === null || now - endedAt > LOCAL_ACTIVITY_TERMINAL_WINDOW_MS) continue;
      }
      rows.push({
        environmentId: state.environmentId,
        threadId: state.threadId,
        projectTitle: state.projectTitle,
        threadTitle: state.threadTitle,
        modelTitle: state.modelTitle,
        phase: state.phase,
        status: statusOf(state.phase, resolve),
        updatedAt: state.updatedAt,
        deepLink: state.deepLink,
        updatedAtMs: DateTime.toEpochMillis(thread.updatedAt),
      });
    }
  }
  const coveredEnvironments = environments.map((environment) => environment.environmentId);
  if (rows.length === 0) return { aggregate: null, coveredEnvironments };
  rows.sort(
    (left, right) =>
      phaseRank(left.phase) - phaseRank(right.phase) || right.updatedAtMs - left.updatedAtMs,
  );
  const activeCount = rows.filter(
    (row) => row.phase !== "completed" && row.phase !== "failed",
  ).length;
  return {
    aggregate: {
      title: "K3 Code",
      subtitle:
        activeCount > 0 ? resolve(msg("Agent work in progress")) : resolve(msg("No active agents")),
      activeCount,
      // 集約した時刻。ウィジェットは、これより新しいホストの push だけを上に重ねる。
      updatedAt: new Date(now).toISOString(),
      activities: rows.slice(0, MAX_ROWS).map(({ updatedAtMs: _updatedAtMs, ...row }) => row),
    },
    coveredEnvironments,
  };
}
