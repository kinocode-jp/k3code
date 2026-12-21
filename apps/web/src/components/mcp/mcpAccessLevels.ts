import { mcpLevelDenials } from "@t3tools/client-runtime/state/peerPairingCode";
export { DEFAULT_MCP_ACCESS_LEVELS } from "@t3tools/client-runtime/state/peerPairingCode";
import { AuthAccessWriteScope, type EnvironmentId } from "@t3tools/contracts";
import { useMessages } from "gt-react";
import { useManagedPolicy } from "~/state/managedPolicy";
import { useEnvironmentScope, useEnvironmentSessionState } from "~/state/session";

export function useGrantableMcpLevels(environmentId: EnvironmentId, environmentLabel: string) {
  const session = useEnvironmentSessionState(environmentId).data;
  const canMint = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const policy = useManagedPolicy(environmentId);
  return mcpLevelDenials(session, canMint, policy, environmentLabel, useMessages());
}
