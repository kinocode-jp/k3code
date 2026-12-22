import { setK3AgentDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import { getMessages, msg, mSource } from "gt-react-native";
import type { M } from "gt-react-native";

export type MessageResolver = M;

export let m: M = mSource;

export async function refreshMessages() {
  m = await getMessages();
  setK3AgentDisplayName(m(msg("Kinocode")));
}
