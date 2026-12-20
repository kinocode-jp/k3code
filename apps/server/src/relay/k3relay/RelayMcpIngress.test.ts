import { assert, describe, expect, it } from "@effect/vitest";
import type { K3RelayHostState } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientRequest } from "effect/http";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { requestUrls } from "../../auth/McpOAuth.ts";
import { renderMcpIngressConsentPage } from "../../auth/mcpOAuthHtml.ts";
import * as ServerSettings from "../../serverSettings.ts";
import {
  layerK3RelayTestHost as layerHost,
  startK3RelayTestRelayWith as startRelayWith,
} from "./k3relayHost.testkit.ts";
import * as RelayConnector from "./RelayConnector.ts";
import { decodeMcpRequest, mcpIngressKey } from "./RelayMcpIngress.ts";

const awaitState = (predicate: (state: K3RelayHostState) => boolean) =>
  Effect.flatMap(RelayConnector.RelayConnector, (connector) =>
    connector.changes.pipe(
      Stream.filter(predicate),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
      Effect.timeout("20 seconds"),
    ),
  );

describe("RelayMcpIngress", () => {
  it("validates ingress frames and blocks unsupported paths", () => {
    const derived = mcpIngressKey(new Uint8Array(32).fill(1), new Uint8Array(16).fill(2));
    expect(derived).toMatch(/^[a-z2-7]{32}$/u);

    const makeFrame = (header: object, body = "") => {
      const json = new TextEncoder().encode(JSON.stringify(header));
      const payload = new TextEncoder().encode(body);
      const out = new Uint8Array(5 + json.length + payload.length);
      out[0] = 1;
      new DataView(out.buffer).setUint32(1, json.length, false);
      out.set(json, 5);
      out.set(payload, 5 + json.length);
      return out;
    };

    expect(
      decodeMcpRequest(
        makeFrame({ v: 1, method: "POST", path: "/mcp", query: "", headers: {} }, "{}"),
      ),
    ).not.toBeNull();
    expect(
      decodeMcpRequest(
        makeFrame({ v: 1, method: "GET", path: "/api/settings", query: "", headers: {} }),
      ),
    ).toBeNull();
  });

  it.live("serves OAuth discovery and refuses under private-e2ee-only policy", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const relay = yield* startRelayWith({ mcpIngress: true });
        const paddedAuthMetadata = {
          issuer: "https://relay.example/m/abc",
          authorization_endpoint: "https://relay.example/m/abc/oauth/mcp/authorize",
          padding: "x".repeat(1024),
        };
        let seenAcceptEncoding: string | undefined = "not-called";
        const extraRoutes = Layer.mergeAll(
          HttpRouter.add(
            "GET",
            "/.well-known/oauth-protected-resource/mcp",
            Effect.map(HttpServerRequest.HttpServerRequest, (request) => {
              seenAcceptEncoding = request.headers["accept-encoding"];
              return HttpServerResponse.jsonUnsafe(requestUrls(request));
            }),
          ),
          HttpRouter.add(
            "GET",
            "/.well-known/oauth-authorization-server",
            Effect.map(HttpServerRequest.HttpServerRequest, (request) =>
              request.headers["accept-encoding"]?.includes("gzip")
                ? HttpServerResponse.uint8Array(new Uint8Array([0x1f, 0x8b, 0x08]), {
                    status: 200,
                    headers: { "content-type": "application/json", "content-encoding": "gzip" },
                  })
                : HttpServerResponse.jsonUnsafe({
                    ...paddedAuthMetadata,
                    forwardedAcceptEncoding: request.headers["accept-encoding"] ?? null,
                  }),
            ),
          ),
          HttpRouter.add(
            "GET",
            "/oauth/mcp/consent",
            Effect.succeed(
              HttpServerResponse.text(
                renderMcpIngressConsentPage({
                  actionPath: "/oauth/mcp/consent",
                  clientName: "Gemini Web",
                  redirectHost: "gemini.google.com",
                  hiddenFields: [],
                  levels: ["read-only", "auto"],
                  selectedAccess: "read-only",
                }),
                { status: 200, contentType: "text/html; charset=utf-8" },
              ),
            ),
          ),
        );
        const layer = layerHost({ relayUrl: relay.url, replaceOAuthRoutes: true, extraRoutes });
        yield* Effect.gen(function* () {
          const settings = yield* ServerSettings.ServerSettingsService;
          const waitOpen = yield* Effect.forkChild(
            awaitState((state) => state.mcpIngress.status === "open"),
          );
          yield* settings.updateSettings({ relay: { enabled: true, url: relay.url, mcp: true } });
          const opened = yield* Fiber.join(waitOpen);
          assert.isNotNull(opened.mcpIngress.mcpUrl);
          const mcpUrl = opened.mcpIngress.mcpUrl!;
          assert.isTrue(mcpUrl.endsWith("/mcp"));
          const base = mcpUrl.slice(0, -4);

          const http = yield* HttpClient.HttpClient;
          const discovery = yield* http
            .execute(
              HttpClientRequest.get(`${base}/.well-known/oauth-protected-resource/mcp`).pipe(
                HttpClientRequest.setHeader("accept-encoding", "gzip, deflate, br"),
              ),
            )
            .pipe(
              Effect.flatMap((res) =>
                res.text.pipe(Effect.map((body) => ({ status: res.status, body }))),
              ),
            );
          expect(discovery.status).toBe(200);
          expect(seenAcceptEncoding).toBeUndefined();
          expect(JSON.parse(discovery.body)).toEqual({ issuer: base, resource: mcpUrl });

          // Regression: RelayMcpIngress strips content-encoding, so it must strip accept-encoding
          // before the router runs HttpMiddleware.compression on >1 KB responses.
          const authServer = yield* http
            .execute(
              HttpClientRequest.get(`${base}/.well-known/oauth-authorization-server`).pipe(
                HttpClientRequest.setHeader("accept-encoding", "gzip, br, zstd"),
              ),
            )
            .pipe(
              Effect.flatMap((res) =>
                res.text.pipe(
                  Effect.map((body) => ({
                    status: res.status,
                    contentEncoding: res.headers["content-encoding"],
                    body,
                  })),
                ),
              ),
            );
          expect(authServer.status).toBe(200);
          expect(authServer.contentEncoding).toBeUndefined();
          expect(JSON.parse(authServer.body)).toMatchObject({
            issuer: paddedAuthMetadata.issuer,
            forwardedAcceptEncoding: null,
          });

          const consent = yield* http
            .execute(HttpClientRequest.get(`${base}/oauth/mcp/consent`))
            .pipe(
              Effect.flatMap((res) =>
                res.text.pipe(
                  Effect.map((body) => ({
                    status: res.status,
                    csp: res.headers["content-security-policy"],
                    body,
                  })),
                ),
              ),
            );
          expect(consent.status).toBe(200);
          expect(consent.csp).toBe(
            "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
          );
          expect(consent.body).toContain("Gemini Web");

          const waitPolicy = yield* Effect.forkChild(
            awaitState((state) => state.mcpIngress.status === "transport-policy"),
          );
          yield* settings.updateSettings({ remoteTransportPolicy: "private-e2ee-only" });
          yield* Fiber.join(waitPolicy);

          const refused = yield* http.execute(HttpClientRequest.post(mcpUrl));
          expect(refused.status).toBe(503);
        }).pipe(Effect.provide(layer));
      }),
    ),
  );
});
