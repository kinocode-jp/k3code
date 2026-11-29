import { requireOptionalNativeModule } from "expo";

import { m, type MessageResolver } from "../i18n/messages";
import {
  agentActivityWidgetTimeline,
  type AgentActivityWidgetSource,
  withRelayHosts,
} from "./agentActivityWidgetTimeline";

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
  if (!requireOptionalNativeModule("ExpoWidgets")) return;
  const { default: widget } = await import("./AgentActivityWidget");
  // 通知サービス拡張が K3 Relay の push から書いたホストの状態は、ここで引き継ぐ。
  const current = await widget.getTimeline().catch(() => []);
  widget.updateTimeline(
    withRelayHosts(
      agentActivityWidgetTimeline(source, publishedAt, resolve),
      current.at(-1)?.props.relayHosts,
    ),
  );
}
