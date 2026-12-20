import { getMessages, mSource } from "gt-react-native";
import type { M } from "gt-react-native";

export type MessageResolver = M;

export let m: M = mSource;

export async function refreshMessages() {
  m = await getMessages();
}
