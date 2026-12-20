import { requireOptionalNativeModule } from "expo";

import { getMessages } from "gt-react-native";
import { m, type MessageResolver } from "../i18n/messages";
import {
  agentActivityWidgetTimeline,
  type AgentActivityWidgetSource,
  relayHostsFromAppGroup,
  withRelayHosts,
} from "./agentActivityWidgetTimeline";

/** 通知サービス拡張（NotificationService.swift の K3RelayActivityStore）が書くキー。 */
const RELAY_HOSTS_KEY = "k3relay.activity.v1";
/** 作業状況をオフにした印。拡張は、これがあると書かない。 */
const RELAY_OFF_KEY = "k3relay.activity.off";

interface ExpoWidgetsSharedStorage {
  getSharedDictionary?(key: string): unknown;
  getSharedFlag?(key: string): boolean;
  setSharedFlag?(key: string, on: boolean): void;
  removeSharedValue?(key: string): void;
  removeTimelineRelayHosts?(name: string): void;
}

let last: {
  readonly source: AgentActivityWidgetSource;
  readonly publishedAt: number;
  readonly resolve: MessageResolver;
} | null = null;

const nativeStorage = () => requireOptionalNativeModule<ExpoWidgetsSharedStorage>("ExpoWidgets");

export async function publishAgentActivityWidget(
  source: AgentActivityWidgetSource,
  resolve: MessageResolver = m,
) {
  const publishedAt = Date.now();
  last = { source, publishedAt, resolve };
  await updateTimeline(source, publishedAt, resolve);
}

/** Re-renders the last published state for a UI language switch, keeping its stale deadline. */
export async function republishAgentActivityWidget(resolve: MessageResolver) {
  if (last === null) return;
  last = { ...last, resolve };
  await updateTimeline(last.source, last.publishedAt, resolve);
}

/**
 * 端末で K3 Relay の作業状況を切り替えた。オフにしたら、拡張が書いたホストの状態を消し、
 * ホストが変更を知るまでに届いたものも書かせず、ウィジェットから外す。
 */
export async function setRelayActivityWidgetEnabled(enabled: boolean) {
  const native = nativeStorage();
  if (!native?.setSharedFlag) return;
  const wasOff = native.getSharedFlag?.(RELAY_OFF_KEY) ?? false;
  native.setSharedFlag(RELAY_OFF_KEY, !enabled);
  if (enabled || wasOff) return;
  native.removeSharedValue?.(RELAY_HOSTS_KEY);
  if (last !== null) await updateTimeline(last.source, last.publishedAt, last.resolve);
  // このプロセスでまだ書いていなければ、前の起動や拡張が書いた timeline からホストの状態を外す。
  else native.removeTimelineRelayHosts?.("AgentActivity");
}

async function updateTimeline(
  source: AgentActivityWidgetSource,
  publishedAt: number,
  resolve: MessageResolver | undefined,
) {
  const native = nativeStorage();
  if (!native) return;
  const { default: widget } = await import("./AgentActivityWidget");
  // 通知サービス拡張が K3 Relay の push から書いたホストの状態は、timeline ではなく App Group の
  // 元の値から作る（timeline を読んでから書くまでに拡張が書いた分を、消さないため）。
  const relayOff = native.getSharedFlag?.(RELAY_OFF_KEY) ?? false;
  widget.updateTimeline(
    withRelayHosts(
      agentActivityWidgetTimeline(source, publishedAt, resolve),
      relayOff ? [] : relayHostsFromAppGroup(native.getSharedDictionary?.(RELAY_HOSTS_KEY)),
    ),
  );
}
