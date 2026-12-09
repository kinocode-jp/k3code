import type { K3RelayHookIngressStatus } from "@t3tools/contracts";
import type { useGT } from "gt-react-native";

type GT = ReturnType<typeof useGT>;

/** 受け口が開かない理由。開いている、または待っているだけなら null。 */
export function relayWebhookProblem(status: K3RelayHookIngressStatus, gt: GT): string | null {
  switch (status) {
    case "unsupported":
      return gt`This relay does not accept webhooks. Its operator can turn them on with ${{ setting: "HOOK_INGRESS=1" }}.`;
    case "transport-policy":
      return gt`Remote access is limited to private, end-to-end encrypted transports, so webhooks through the relay stay closed.`;
    case "off":
    case "waiting":
    case "open":
      return null;
  }
}

export function relayMcpProblem(status: K3RelayHookIngressStatus, gt: GT): string | null {
  switch (status) {
    case "unsupported":
      return gt`This relay does not accept external MCP connections. Its operator can turn them on with ${{ setting: "MCP_INGRESS=1" }}.`;
    case "transport-policy":
      return gt`Remote access is limited to private, end-to-end encrypted transports, so external MCP through the relay stays closed.`;
    case "off":
    case "waiting":
    case "open":
      return null;
  }
}
