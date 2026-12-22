import { setK3AgentDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import { getMessages, msg, mSource } from "gt-react";
import type { M, Msg } from "gt-react";

export type MessageResolver = M;

/** `T` as a constant table holds it: its `label` is still a `msg()` message for `m()` to resolve. */
export type Unresolved<T> = T extends unknown
  ? Omit<T, "label"> & { readonly label: string | Msg }
  : never;

export let m: M = mSource;

export async function refreshMessages() {
  m = await getMessages();
  setK3AgentDisplayName(m(msg("Kinocode")));
}
