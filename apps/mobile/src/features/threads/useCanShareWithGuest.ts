import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";

import { environmentServerConfigsAtom, serverEnvironment } from "../../state/server";
import { canShareWithGuest } from "./guestShareAvailability";

/**
 * Whether this environment offers "Share with guest": the user may create links there, and its
 * Guest links beta is on (Settings > Labs). The server refuses links while the beta is off.
 * ゲストは T3 Connect か K3 Relay から来る。K3 Relay も Connect のポリシーに従うので、Connect を
 * 止めるポリシーでは共有も隠す。どちらがつながっているかは、リンクを作るときにサーバーが確かめる。
 */
export function useCanShareWithGuest(environmentId: EnvironmentId | null): boolean {
  const permitted = useAtomValue(serverEnvironment.createGuestShare.permissionAtom(environmentId));
  return useAtomValue(environmentServerConfigsAtom, (configs) =>
    canShareWithGuest(permitted, environmentId === null ? undefined : configs.get(environmentId)),
  );
}
