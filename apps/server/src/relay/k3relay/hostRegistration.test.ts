import { describe, expect, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { encodeBase64url, relayHostId } from "@t3tools/shared/relay";
import { identityPublicKeyFromSeed } from "@t3tools/shared/socketE2ee";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import {
  stepRelayHostEnrollment,
  writeLocalRelayHostRequest,
  readLocalRelayHostRequest,
} from "./hostEnrollment.ts";
import { relayEndpoints } from "./hostRegistration.ts";

describe("relayEndpoints", () => {
  it("accepts a secure relay origin and derives its HTTPS twin", () => {
    expect(relayEndpoints("wss://relay.k3.kinocode.jp")).toEqual({
      ws: "wss://relay.k3.kinocode.jp",
      http: "https://relay.k3.kinocode.jp",
    });
    expect(relayEndpoints("https://relay.example:8443/")).toEqual({
      ws: "wss://relay.example:8443",
      http: "https://relay.example:8443",
    });
  });

  it("allows plain WebSocket only on loopback, for development", () => {
    expect(relayEndpoints("ws://127.0.0.1:8080")?.http).toBe("http://127.0.0.1:8080");
    expect(relayEndpoints("ws://relay.example")).toBeNull();
    expect(relayEndpoints("http://192.168.1.2:8080")).toBeNull();
  });

  it("refuses anything but a bare origin", () => {
    expect(relayEndpoints("wss://user:pass@relay.example")).toBeNull();
    expect(relayEndpoints("wss://relay.example/v1")).toBeNull();
    expect(relayEndpoints("wss://relay.example/?x=1")).toBeNull();
    expect(relayEndpoints("wss://relay.example/#frag")).toBeNull();
    expect(relayEndpoints("ftp://relay.example")).toBeNull();
    expect(relayEndpoints("not a url")).toBeNull();
  });
});

describe("stepRelayHostEnrollment", () => {
  it.effect(
    "does not treat another account's existing link as already linked and retries after 429",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "k3-enroll-test-" });
        const seed = new Uint8Array(32).fill(7);
        const hostKey = identityPublicKeyFromSeed(seed);
        const accountPublicKey = identityPublicKeyFromSeed(new Uint8Array(32).fill(9));
        const hostId = relayHostId(hostKey);
        let claimCalls = 0;

        const fakeClient = HttpClient.make((request) =>
          Effect.sync(() => {
            const pathname = new URL(request.url).pathname;
            const respond = (status: number, body: unknown) =>
              HttpClientResponse.fromWeb(
                request,
                new Response(JSON.stringify(body), {
                  status,
                  headers: { "content-type": "application/json" },
                }),
              );
            if (pathname === "/.well-known/k3-relay") {
              return respond(200, {
                accounts: {
                  providers: ["kinocode"],
                  issuer: "https://relay.example",
                  key: encodeBase64url(accountPublicKey),
                },
              });
            }
            if (pathname === "/v1/account/host-requests/claim") {
              claimCalls += 1;
              if (claimCalls === 1) return respond(429, { error: "host-limit" });
              return respond(200, {
                accountId: "acc_new",
                issuer: "https://relay.example",
                accountKey: encodeBase64url(accountPublicKey),
              });
            }
            return respond(200, { status: "approved", decidedAt: 1_000 });
          }),
        );

        yield* writeLocalRelayHostRequest(tmp, {
          version: 1,
          requestId: "req-1",
          relayUrl: "https://relay.example",
          ownerId: "acc_new",
          hostId,
          hk: encodeBase64url(hostKey),
          confirmationCode: "ABCD-EFGH",
          status: "approved",
          createdAt: 1_000,
          expiresAt: 600_000,
          decidedAt: 1_000,
          lastError: null,
        });

        const stepInput = {
          directory: tmp,
          accountPath: path.join(tmp, "account.json"),
          existingAccount: {
            version: 1 as const,
            relayUrl: "https://relay.example",
            issuer: "https://relay.example",
            accountId: "acc_old",
            accountKey: encodeBase64url(accountPublicKey),
            provider: "kinocode" as const,
            signedInAt: 1,
          },
          seed,
          hostKey,
          ensureRegistered: () => Effect.succeed(true),
        };

        const first = yield* stepRelayHostEnrollment(stepInput).pipe(
          Effect.provideService(HttpClient.HttpClient, fakeClient),
        );
        expect(first.kind).toBe("error");
        expect((yield* readLocalRelayHostRequest(tmp))?.lastError).toContain("host limit");

        const second = yield* stepRelayHostEnrollment(stepInput).pipe(
          Effect.provideService(HttpClient.HttpClient, fakeClient),
        );
        expect(second.kind).toBe("linked");
        expect(claimCalls).toBe(2);
      }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );
});
