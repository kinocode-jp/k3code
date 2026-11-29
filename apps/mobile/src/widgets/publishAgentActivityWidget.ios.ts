import { requireOptionalNativeModule } from "expo";

import { m, type MessageResolver } from "../i18n/messages";
import {
  agentActivityWidgetTimeline,
  type AgentActivityWidgetSource,
  relayHostsFromAppGroup,
  withRelayHosts,
} from "./agentActivityWidgetTimeline";

/** 通知サービス拡張（NotificationService.swift の K3RelayActivityStore）が書くキー。 */
const RELAY_HOSTS_KEY = "k3relay.activity.v1";

interface ExpoWidgetsSharedStorage {
  getSharedDictionary?(key: string): unknown;
}

let last: { readonly source: AgentActivityWidgetSource; readonly publishedAt: number } | null =
  null;

export async function publishAgentActivityWidget(
  source: AgentActivityWidgetSource,
  resolve: MessageResolver = m,
) {
  const publishedAt = Date.now();
  last = { source, publishedAt };
  await updateTimeline(source, publishedAt, resolve);
}

/** Re-renders the last published state for a UI language switch, keeping its stale deadline. */
export async function republishAgentActivityWidget(resolve: MessageResolver) {
  if (last !== null) await updateTimeline(last.source, last.publishedAt, resolve);
}

async function updateTimeline(
  source: AgentActivityWidgetSource,
  publishedAt: number,
  resolve: MessageResolver,
) {
  const native = requireOptionalNativeModule<ExpoWidgetsSharedStorage>("ExpoWidgets");
  if (!native) return;
  const { default: widget } = await import("./AgentActivityWidget");
  // 通知サービス拡張が K3 Relay の push から書いたホストの状態は、timeline ではなく App Group の
  // 元の値から作る（timeline を読んでから書くまでに拡張が書いた分を、消さないため）。
  widget.updateTimeline(
    withRelayHosts(
      agentActivityWidgetTimeline(source, publishedAt, resolve),
      relayHostsFromAppGroup(native.getSharedDictionary?.(RELAY_HOSTS_KEY)),
    ),
  );
}
