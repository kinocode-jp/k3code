import type { ScheduledTaskWebhookEndpoint } from "@t3tools/contracts";
import { isLocalLoopbackHost } from "@t3tools/shared/hostClassification";
import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";

export interface WebhookAddress {
  readonly address: string;
  readonly copyable: boolean;
  readonly note: string | null;
}

/** `url` が K3 Relay の受け口（ホストの `hookIngress.baseUrl`）の下にあるか。 */
export function isK3RelayWebhookUrl(
  endpoint: ScheduledTaskWebhookEndpoint,
  k3RelayHookBaseUrl: string | null,
): boolean {
  return (
    endpoint.url !== null &&
    k3RelayHookBaseUrl !== null &&
    endpoint.url.startsWith(`${k3RelayHookBaseUrl}/`)
  );
}

export function webhookAddress(
  endpoint: ScheduledTaskWebhookEndpoint,
  httpBaseUrl: string | null,
  resolve: MFunctionType = mFallback,
  k3RelayHookBaseUrl: string | null = null,
): WebhookAddress {
  if (endpoint.url !== null) {
    return {
      address: endpoint.url,
      copyable: true,
      // K3 Relay は預からない。オフラインのときの扱いを、URL のそばで伝える。
      note: isK3RelayWebhookUrl(endpoint, k3RelayHookBaseUrl)
        ? resolve(
            msg(
              "While this environment is offline, the relay answers 503 and leaves retrying to the sender.",
            ),
          )
        : null,
    };
  }
  if (httpBaseUrl === null) {
    return {
      address: endpoint.path,
      copyable: false,
      note: resolve(msg("Turn on webhooks through a relay for a public URL.")),
    };
  }
  const url = new URL(endpoint.path, httpBaseUrl);
  return {
    address: url.href,
    copyable: true,
    note: isLocalLoopbackHost(url.hostname)
      ? resolve(
          msg(
            "Only this computer can call this address. Turn on webhooks through a relay for a public URL.",
          ),
        )
      : resolve(
          msg(
            "Works wherever this environment's address is reachable, for example over Tailscale or your own proxy. Turn on webhooks through a relay for a public URL.",
          ),
        ),
  };
}
