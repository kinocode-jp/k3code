import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { RelayAgentActivityAggregateState } from "@t3tools/contracts/relay";

import {
  AGENT_ACTIVITY_WIDGET_STALE_AFTER_MS,
  agentActivityWidgetTimeline,
  RELAY_HOST_HIDE_AFTER_MS,
  RELAY_HOST_STALE_AFTER_MS,
  relayHostsFromAppGroup,
  withRelayHosts,
} from "./agentActivityWidgetTimeline";

const now = Date.parse("2026-10-18T10:00:00.000Z");

type Row = RelayAgentActivityAggregateState["activities"][number];

function row(phase: Row["phase"], status: string): Row {
  return {
    environmentId: "env-1" as EnvironmentId,
    threadId: `thread-${phase}` as ThreadId,
    projectTitle: "t3code",
    threadTitle: `Thread ${phase}`,
    modelTitle: "GPT-5.5",
    phase,
    status,
    updatedAt: "2026-10-18T09:59:00.000Z",
    deepLink: `/threads/env-1/thread-${phase}`,
  };
}

function aggregate(activities: ReadonlyArray<Row>): RelayAgentActivityAggregateState {
  return {
    title: "K3 Code",
    subtitle: "Agent work in progress",
    activeCount: activities.length,
    updatedAt: "2026-10-18T09:59:00.000Z",
    activities,
  };
}

describe("agentActivityWidgetTimeline", () => {
  it("marks unfinished rows out of date once the widget can no longer vouch for them", () => {
    const timeline = agentActivityWidgetTimeline(
      {
        kind: "snapshot",
        aggregate: aggregate([row("running", "Working"), row("completed", "Done")]),
      },
      now,
    );

    expect(timeline.map((entry) => entry.date.getTime())).toEqual([
      now,
      now + AGENT_ACTIVITY_WIDGET_STALE_AFTER_MS,
    ]);
    expect(timeline[0]?.props.activities.map((entry) => entry.phase)).toEqual([
      "running",
      "completed",
    ]);
    expect(timeline[1]?.props.activities.map((entry) => [entry.phase, entry.status])).toEqual([
      ["stale", "Out of date"],
      ["completed", "Done"],
    ]);
  });

  it("keeps finished outcomes on a single entry", () => {
    const timeline = agentActivityWidgetTimeline(
      { kind: "snapshot", aggregate: aggregate([row("failed", "Failed")]) },
      now,
    );

    expect(timeline).toHaveLength(1);
    expect(timeline[0]?.props.activities[0]?.phase).toBe("failed");
  });

  it("K3 の経路で集約した環境を載せ、拡張が書いたホストの状態を新しい項目に引き継ぐ", () => {
    const timeline = agentActivityWidgetTimeline(
      {
        kind: "snapshot",
        aggregate: aggregate([row("running", "Working")]),
        coveredEnvironments: ["env-1"],
      },
      now,
    );
    const host = {
      env: "env-2",
      label: "Studio Mac",
      ts: now - 1_000,
      active: 1,
      attention: 0,
      phases: ["running"],
      thread: "thread-x",
    };
    const merged = withRelayHosts(timeline, [host]);
    expect(merged).toHaveLength(3);
    for (const entry of merged) {
      expect(entry.props.coveredEnvironments).toEqual(["env-1"]);
      expect(entry.props.relayHosts).toEqual([host]);
    }
    expect(withRelayHosts(timeline, undefined)).toEqual(timeline);
    // 件数の表は、push のホストの件数にも足りるよう 9 まである。
    expect(
      agentActivityWidgetTimeline({ kind: "snapshot", aggregate: null }, now)[0]?.props.text
        ?.active["9"],
    ).toBe("9 active");
  });

  it("作業中のホストが古くなる時刻と行を消す時刻に、印を付けた描き直しの項目を足す", () => {
    const timeline = agentActivityWidgetTimeline({ kind: "snapshot", aggregate: null }, now);
    const busy = (env: string, ts: number) => ({
      env,
      label: env,
      ts,
      active: 1,
      attention: 0,
      phases: ["running"],
      thread: "",
    });
    const hosts = [
      busy("env-a", now - 1_000),
      busy("env-b", now - 1_000),
      // 古くなる時刻がもう過ぎたホストは、行を消す時刻だけ足す。
      busy("env-c", now - RELAY_HOST_STALE_AFTER_MS - 1_000),
      { ...busy("env-d", now + 60_000), active: 0 },
    ];
    const merged = withRelayHosts(timeline, hosts);
    expect(merged.map((entry) => entry.date.getTime())).toEqual([
      now,
      now - RELAY_HOST_STALE_AFTER_MS - 1_000 + RELAY_HOST_HIDE_AFTER_MS,
      now - 1_000 + RELAY_HOST_STALE_AFTER_MS,
      now - 1_000 + RELAY_HOST_HIDE_AFTER_MS,
    ]);
    expect(merged[0]?.props.relayStaleEntry).toBeUndefined();
    for (const entry of merged.slice(1)) {
      expect(entry.props.relayStaleEntry).toBe(true);
      expect(entry.props.relayHosts).toEqual(hosts);
      expect(entry.props.subtitle).toBe(merged[0]?.props.subtitle);
    }
  });

  it("拡張が App Group に書いたホストの状態を読み、形の合わないものと 0 件のホストは捨てる", () => {
    const host = {
      env: "env-2",
      label: "Studio Mac",
      ts: now,
      active: 1,
      attention: 0,
      phases: ["running"],
      thread: "thread-x",
    };
    expect(
      relayHostsFromAppGroup({
        "env-2": host,
        broken: { env: "env-3" },
        // 遅れて届く push でよみがえらないよう、拡張は 0 件のホストの時刻を残す。
        "env-4": { env: "env-4", ts: now, active: 0, attention: 0, phases: [] },
      }),
    ).toEqual([host]);
    expect(relayHostsFromAppGroup(null)).toEqual([]);
  });
});
