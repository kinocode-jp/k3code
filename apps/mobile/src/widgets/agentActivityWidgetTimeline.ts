import type { RelayAgentActivityAggregateState } from "@t3tools/contracts/relay";
import { msg, plural, part } from "gt-react-native";

import { m, type MessageResolver } from "../i18n/messages";

import type {
  AgentActivityProps,
  AgentActivityRelayHost,
  AgentActivityText,
} from "./AgentActivity";

// The widget only refreshes while the app is open, so after this long it stops
// claiming an agent is still working. Matches the Live Activity's stale date.
export const AGENT_ACTIVITY_WIDGET_STALE_AFTER_MS = 10 * 60_000;

// K3 Relay の push のホストの件数も、この表から引く（ウィジェットの拡張は数を訳せない）。
const MIN_COUNT_TABLE = 9;

export type AgentActivityWidgetSource =
  | { readonly kind: "unavailable" }
  | { readonly kind: "loading" }
  | {
      readonly kind: "snapshot";
      readonly aggregate: RelayAgentActivityAggregateState | null;
      /** アプリが自分でつながって集約した環境（K3 の経路）。T3 Connect の集約では無い。 */
      readonly coveredEnvironments?: ReadonlyArray<string>;
    };

function countTable(maxCount: number, format: (count: number) => string) {
  return Object.fromEntries(
    Array.from({ length: maxCount }, (_, index) => [String(index + 1), format(index + 1)]),
  );
}

/** Translated widget copy, with count tables for counts up to `maxCount`. */
export function agentActivityText(
  maxCount: number,
  resolve: MessageResolver = m,
): AgentActivityText {
  return {
    outOfDate: resolve(msg("Out of date")),
    failed: resolve(msg({ context: "agent work status" })`Failed`),
    done: resolve(msg({ context: "agent work status" })`Done`),
    workFailed: resolve(msg("Agent work failed")),
    workCompleted: resolve(msg("Agent work completed")),
    statusOutOfDate: resolve(msg("Agent status out of date")),
    approval: resolve(msg({ context: "agent waits for an approval" })`Approval`),
    input: resolve(msg({ context: "agent waits for user input" })`Input`),
    noActiveAgents: resolve(msg("No active agents")),
    activeAgents: countTable(maxCount, (count) =>
      resolve(
        msg`${plural(
          { count },
          {
            one: part`${{ count }} active agent`,
            other: part`${{ count }} active agents`,
          },
        )}`,
      ),
    ),
    active: countTable(maxCount, (count) =>
      resolve(
        msg({ context: "number of agents working" })`${plural(
          { count },
          {
            one: part`${{ count }} active`,
            other: part`${{ count }} active`,
          },
        )}`,
      ),
    ),
    needAttention: countTable(maxCount, (count) =>
      resolve(
        msg`${plural(
          { count },
          {
            one: part`${{ count }} needs attention`,
            other: part`${{ count }} need attention`,
          },
        )}`,
      ),
    ),
    needYou: countTable(maxCount, (count) =>
      resolve(
        msg`${plural(
          { count },
          {
            one: part`${{ count }} needs you`,
            other: part`${{ count }} need you`,
          },
        )}`,
      ),
    ),
  };
}

export function agentActivityWidgetTimeline(
  source: AgentActivityWidgetSource,
  now: number,
  resolve: MessageResolver = m,
) {
  const updatedAt = new Date(now).toISOString();
  const coveredEnvironments =
    source.kind === "snapshot" && source.coveredEnvironments !== undefined
      ? { coveredEnvironments: source.coveredEnvironments }
      : {};
  if (source.kind !== "snapshot" || !source.aggregate) {
    const props: AgentActivityProps = {
      text: agentActivityText(MIN_COUNT_TABLE, resolve),
      title: "K3 Code",
      subtitle:
        source.kind === "signed-out"
          ? resolve(msg`Sign in to ${{ product: "T3 Connect" }} to see agents`)
          : source.kind === "unavailable"
            ? resolve(msg`Couldn't reach ${{ product: "T3 Connect" }}`)
            : source.kind === "loading"
              ? resolve(msg("Loading agents…"))
              : resolve(msg("No active agents")),
      activeCount: 0,
      updatedAt,
      activities: [],
      ...coveredEnvironments,
    };
    return [{ date: new Date(now), props }];
  }

  const { aggregate } = source;
  const props: AgentActivityProps = {
    text: agentActivityText(
      Math.max(MIN_COUNT_TABLE, aggregate.activeCount, aggregate.activities.length),
      resolve,
    ),
    title: aggregate.title,
    subtitle: aggregate.subtitle,
    activeCount: aggregate.activeCount,
    updatedAt: aggregate.updatedAt,
    activities: aggregate.activities,
    ...coveredEnvironments,
  };
  const hasInFlightRows = props.activities.some(
    (row) => row.phase !== "completed" && row.phase !== "failed",
  );
  if (!hasInFlightRows) {
    return [{ date: new Date(now), props }];
  }
  const staleProps: AgentActivityProps = {
    ...props,
    activities: props.activities.map((row) =>
      row.phase === "completed" || row.phase === "failed"
        ? row
        : { ...row, phase: "stale", status: resolve(msg("Out of date")) },
    ),
  };
  return [
    { date: new Date(now), props },
    { date: new Date(now + AGENT_ACTIVITY_WIDGET_STALE_AFTER_MS), props: staleProps },
  ];
}

/**
 * 通知サービス拡張が App Group（`k3relay.activity.v1`）に書いた、環境ごとのホストの状態を読む。
 * 形の合わないものと、0 件のホスト（遅れた push でよみがえらないよう、時刻だけ残したもの）は捨てる。
 */
export function relayHostsFromAppGroup(value: unknown): AgentActivityRelayHost[] {
  if (typeof value !== "object" || value === null) return [];
  const hosts: AgentActivityRelayHost[] = [];
  for (const host of Object.values(value)) {
    if (typeof host !== "object" || host === null) continue;
    const field = (name: string): unknown => Reflect.get(host, name);
    const env = field("env");
    const label = field("label");
    const ts = field("ts");
    const active = field("active");
    const attention = field("attention");
    const phases = field("phases");
    const thread = field("thread");
    if (
      typeof env !== "string" ||
      typeof ts !== "number" ||
      typeof active !== "number" ||
      typeof attention !== "number" ||
      !Array.isArray(phases) ||
      (active === 0 && attention === 0)
    ) {
      continue;
    }
    hosts.push({
      env,
      label: typeof label === "string" ? label : "K3 Code",
      ts,
      active,
      attention,
      phases: phases.filter((phase): phase is string => typeof phase === "string"),
      thread: typeof thread === "string" ? thread : "",
    });
  }
  return hosts;
}

/**
 * ウィジェットが K3 Relay のホストの行を「古い」と出す時刻と、消す時刻（AgentActivityWidget.tsx と
 * NotificationService.swift の K3RelayActivityStore と同じ）。
 */
export const RELAY_HOST_STALE_AFTER_MS = 10 * 60_000;
export const RELAY_HOST_HIDE_AFTER_MS = 15 * 60_000;

/**
 * K3 Relay のホストの状態を、新しい timeline の各項目に載せる。ウィジェットは項目の時刻でしか
 * 描き直さないので、拡張と同じく、作業中のホストが古くなる時刻と行を消す時刻の項目を、最後の
 * 項目より後ろに足す（印を付け、拡張が次に書くときに外せるようにする）。
 */
export function withRelayHosts<
  Entry extends { readonly date: Date; readonly props: AgentActivityProps },
>(entries: ReadonlyArray<Entry>, relayHosts: AgentActivityProps["relayHosts"]): Entry[] {
  if (relayHosts === undefined || relayHosts.length === 0) return [...entries];
  const merged = entries.map((entry) => ({ ...entry, props: { ...entry.props, relayHosts } }));
  const last = merged.at(-1);
  if (last === undefined) return merged;
  const lastTime = Math.max(...merged.map((entry) => entry.date.getTime()));
  const boundaries = [
    ...new Set(
      relayHosts.flatMap((host) =>
        host.active > 0 || host.attention > 0
          ? [host.ts + RELAY_HOST_STALE_AFTER_MS, host.ts + RELAY_HOST_HIDE_AFTER_MS]
          : [],
      ),
    ),
  ]
    .filter((time) => time > lastTime)
    .sort((left, right) => left - right);
  return [
    ...merged,
    ...boundaries.map((time) => ({
      ...last,
      date: new Date(time),
      props: { ...last.props, relayStaleEntry: true },
    })),
  ];
}
