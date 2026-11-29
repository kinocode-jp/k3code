import { useAtomValue } from "@effect/atom-react";
import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import { Atom } from "effect/reactivity";
import { useMessages } from "gt-react-native";
import { useEffect, useSyncExternalStore } from "react";
import { Platform } from "react-native";

import { environmentCatalog } from "../connection/catalog";
import {
  dismissEndedAgentLiveActivities,
  getAgentLiveActivities,
  startAgentLiveActivity,
} from "../features/agent-awareness/agentLiveActivity";
import {
  buildLocalAgentActivity,
  type LocalActivityEnvironment,
  type LocalAgentActivity,
} from "../features/agent-awareness/localAgentActivity";
import {
  getAgentAwarenessRelayAccount,
  subscribeAgentAwarenessRelayAccount,
} from "../features/agent-awareness/remoteRegistration";
import type { MessageResolver } from "../i18n/messages";
import { loadPreferences } from "../persistence/imperative";
import { threadEnvironment } from "../state/threads";
import type { AgentActivityProps } from "./AgentActivity";
import { agentActivityText } from "./agentActivityWidgetTimeline";
import { publishAgentActivityWidget } from "./publishAgentActivityWidget";

// 動いている間は、スレッドが変わらなくても、ウィジェットと Live Activity の「古い」表示（10 分）
// より前に描き直す。
const REPUBLISH_WHILE_BUSY_MS = 5 * 60_000;
const LIVE_ACTIVITY_STALE_AFTER_MS = 10 * 60_000;

const localInputsAtom = Atom.make((get): ReadonlyArray<LocalActivityEnvironment> => {
  const environments: LocalActivityEnvironment[] = [];
  for (const environmentId of enabledEnvironmentIds(get(environmentCatalog.catalogValueAtom))) {
    const snapshot = get(threadEnvironment.snapshotAtom(environmentId));
    if (snapshot === null) continue;
    environments.push({ environmentId, projects: snapshot.projects, threads: snapshot.threads });
  }
  return environments;
}).pipe(Atom.withLabel("mobile-local-agent-activity-inputs"));

/** 描き直すかを決める中身。時刻は入れない（スレッドの更新のたびに描き直さない）。 */
const identityOf = (activity: LocalAgentActivity) =>
  JSON.stringify([
    activity.coveredEnvironments,
    activity.aggregate?.activeCount ?? 0,
    activity.aggregate?.activities.map((row) => [
      row.environmentId,
      row.threadId,
      row.threadTitle,
      row.projectTitle,
      row.phase,
      row.status,
    ]) ?? [],
  ]);

let lastPublished: { readonly identity: string; readonly at: number } | null = null;

function liveActivityProps(
  activity: LocalAgentActivity,
  resolve: MessageResolver,
): AgentActivityProps | null {
  const aggregate = activity.aggregate;
  if (aggregate === null) return null;
  return {
    text: agentActivityText(Math.max(aggregate.activeCount, aggregate.activities.length), resolve),
    title: aggregate.title,
    subtitle: aggregate.subtitle,
    activeCount: aggregate.activeCount,
    updatedAt: aggregate.updatedAt,
    activities: aggregate.activities,
  };
}

async function syncLocalLiveActivity(activity: LocalAgentActivity, resolve: MessageResolver) {
  const preferences = await loadPreferences().catch(() => null);
  const props = liveActivityProps(activity, resolve);
  const busy = props !== null && props.activeCount > 0;
  try {
    dismissEndedAgentLiveActivities();
  } catch {
    // dismissEnded の無い古いバイナリ。
  }
  const current = getAgentLiveActivities();
  if (!busy || preferences?.liveActivitiesEnabled === false) {
    for (const live of current) {
      await (props === null ? live.end("immediate") : live.end("default", props));
    }
    return;
  }
  const staleDate = new Date(Date.now() + LIVE_ACTIVITY_STALE_AFTER_MS);
  const [first, ...extra] = current;
  for (const live of extra) await live.end("immediate");
  if (first === undefined) startAgentLiveActivity(props, staleDate);
  else await first.update(props, staleDate);
}

/**
 * つながっている環境から作業状況を作り、変わっていればウィジェットと Live Activity に書き出す。
 * 動いている間は、次に描き直すまでの時間を返す。
 */
function publishLocalAgentActivity(
  inputs: ReadonlyArray<LocalActivityEnvironment>,
  resolve: MessageResolver,
): number | null {
  const now = Date.now();
  const activity = buildLocalAgentActivity(inputs, now, resolve);
  const identity = identityOf(activity);
  const busy = (activity.aggregate?.activeCount ?? 0) > 0;
  if (
    lastPublished !== null &&
    lastPublished.identity === identity &&
    (!busy || now - lastPublished.at < REPUBLISH_WHILE_BUSY_MS)
  ) {
    return busy ? lastPublished.at + REPUBLISH_WHILE_BUSY_MS - now : null;
  }
  lastPublished = { identity, at: now };
  void publishAgentActivityWidget(
    {
      kind: "snapshot",
      aggregate: activity.aggregate,
      coveredEnvironments: activity.coveredEnvironments,
    },
    resolve,
  ).catch((error: unknown) => {
    console.warn("Could not update agent activity widget", error);
  });
  void syncLocalLiveActivity(activity, resolve).catch((error: unknown) => {
    console.warn("Could not update agent Live Activity", error);
  });
  return busy ? REPUBLISH_WHILE_BUSY_MS : null;
}

/**
 * T3 Connect にサインインしていない間、つながっている環境からウィジェットと Live Activity を描く。
 * サインインしている間は、T3 Connect のリレー（remoteRegistration）が描くので何もしない。
 */
export function AgentActivityCoordinator() {
  const resolve = useMessages();
  const inputs = useAtomValue(localInputsAtom);
  const relayAccount = useSyncExternalStore(
    subscribeAgentAwarenessRelayAccount,
    getAgentAwarenessRelayAccount,
    () => "none" as const,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- iOS のウィジェットと Live Activity（アプリの外）へ、作業状況を書き出す
  useEffect(() => {
    if (Platform.OS !== "ios" || relayAccount !== "none") {
      lastPublished = null;
      return;
    }
    // 動いている間は、スレッドが変わらなくても、描き直しの時刻にもう一度書き出す。
    let timer: ReturnType<typeof setTimeout> | undefined;
    const publish = () => {
      const next = publishLocalAgentActivity(inputs, resolve);
      timer = next === null ? undefined : setTimeout(publish, Math.max(0, next));
    };
    publish();
    return () => clearTimeout(timer);
  }, [inputs, relayAccount, resolve]);
  return null;
}
