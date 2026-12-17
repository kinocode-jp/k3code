/**
 * `<img>`, `EventSource`, and `WebSocket` cannot set bearer or DPoP headers, so bearer and DPoP
 * connections mint a short-lived WebSocket ticket and pass it as `wsTicket`, the same way the
 * app's own `/ws` upgrade authenticates. Callers fetch a fresh one each time they (re)connect a
 * stream.
 */
import type { K3RelayUnsupportedFeature } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import type { HttpClient } from "effect/http";

import { issueWebSocketTicketWithFallback } from "../authorization/remote.ts";
import * as RemoteEnvironmentAuthorization from "../authorization/service.ts";
import type { PreparedConnection } from "../connection/model.ts";
import { environmentEndpointUrl } from "../environment/endpoint.ts";
import * as ManagedRelay from "../relay/managedRelay.ts";
import type { RemoteEnvironmentRequestError } from "../rpc/http.ts";
import { executeAuthenticatedEnvironmentHttpRequest } from "./environmentHttpAuth.ts";
import type { DeviceHubAccess } from "../device/hubAccess.ts";
import { isK3RelayConnection, k3relayUnsupportedError } from "../k3relay/unsupported.ts";
import { overTransport } from "../k3relay/broker.ts";

export { type DeviceHubAccess, withDeviceHubQuery } from "../device/hubAccess.ts";

const TICKET_TIMEOUT_MS = 8_000;

/** Reusable across media requests until it expires; only for connections that send credentials. */
export const mintMediaTicket = Effect.fn("clientRuntime.state.mintMediaTicket")(function* (
  prepared: PreparedConnection,
  /** What the ticket is for, named when the relay refuses it. */
  feature: K3RelayUnsupportedFeature = "media-ticket",
) {
  // A ticket in a URL is a bearer credential: never through the K3 relay (spec §12).
  if (isK3RelayConnection(prepared)) return yield* k3relayUnsupportedError(feature);
  const signer = yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner);
  const remoteAuthorization = yield* Effect.serviceOption(
    RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization,
  );
  // Each attempt signs its own URL, so the bare-path fallback carries a matching DPoP proof.
  return yield* issueWebSocketTicketWithFallback("media", (use) =>
    executeAuthenticatedEnvironmentHttpRequest({
      prepared,
      signer,
      remoteAuthorization,
      group: "auth",
      method: "POST",
      url: (urls) =>
        use === undefined ? urls.webSocketTicket() : urls.webSocketTicketFor({ params: { use } }),
      timeoutMs: TICKET_TIMEOUT_MS,
      request: ({ client, headers }) =>
        use === undefined
          ? client.webSocketTicket({ headers })
          : client.webSocketTicketFor({ headers, params: { use } }),
    }),
  );
});

export const resolveDeviceHubAccess = Effect.fn("clientRuntime.state.resolveDeviceHubAccess")(
  function* (input: {
    readonly prepared: PreparedConnection;
    readonly hubBasePath: string;
    /** What the access is for, named when the relay refuses it. Defaults to the device hub. */
    readonly feature?: "device-hub" | "preview-stream";
  }): Effect.fn.Return<DeviceHubAccess, RemoteEnvironmentRequestError, HttpClient.HttpClient> {
    const httpBase = environmentEndpointUrl(input.prepared.httpBaseUrl, input.hubBasePath);
    const wsBase = httpBase.replace(/^http/, "ws");
    if (input.feature === "preview-stream" && isK3RelayConnection(input.prepared)) {
      const { transport, httpAuthorization } = input.prepared;
      const direct =
        httpAuthorization?._tag === "Dpop" ? httpAuthorization.directConnection : undefined;
      const remote = yield* Effect.serviceOption(
        RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization,
      );
      const signer = yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner);
      if (!transport || !direct || Option.isNone(remote) || Option.isNone(signer)) {
        return yield* k3relayUnsupportedError("preview-stream");
      }
      // 再接続ごとに新しい署名を作る。認証情報は暗号化された mux 内のヘッダーだけに載せる。
      const headers = Effect.gen(function* () {
        const { accessToken } = yield* remote.value.authorizeDirectDpopHttp(direct);
        const proof = yield* signer.value.createProof({
          method: "GET",
          url: `${httpBase}/ws`,
          accessToken,
        });
        return [
          ["authorization", `DPoP ${accessToken}`],
          ["dpop", proof],
        ] as const;
      }).pipe(overTransport(transport));
      return {
        httpBase,
        wsBase,
        credentials: false,
        query: {},
        openPreviewSocket: (query: string) =>
          transport.webSocketConstructor(`${wsBase}/ws?${query}`, undefined, headers),
      };
    }
    if (input.prepared.httpAuthorization === null) {
      return { httpBase, wsBase, query: {}, credentials: true };
    }
    const ticket = yield* mintMediaTicket(input.prepared, input.feature ?? "device-hub");
    return {
      httpBase,
      wsBase,
      query: { wsTicket: Redacted.value(ticket.ticket) },
      credentials: false,
    };
  },
);
