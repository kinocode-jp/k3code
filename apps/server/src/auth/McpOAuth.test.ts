import { type EnvironmentCloudLinkStateResult } from "@t3tools/contracts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AuthStandardClientScopes,
  type AuthCreatePairingCredentialInput,
  EnvironmentHttpApi,
  MCP_PEER_LINK_SOFTWARE_ID,
} from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Etag from "effect/http/Etag";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import { makeDpopKey } from "./dpop.testkit.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ServerHttp from "../http.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as EnvironmentAuth from "./EnvironmentAuth.ts";
import * as McpOAuth from "./McpOAuth.ts";
import { negotiateMcpHtmlLocale, renderErrorPage } from "./mcpOAuthHtml.ts";
import * as McpOAuthHttp from "./mcpOAuthHttp.ts";
import { markRelayMcpIngressRequest } from "./transportSecurity.ts";
import * as ServerSecretStore from "./ServerSecretStore.ts";
import * as AuthHttp from "./http.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";

class AuthTestApi extends HttpApi.make("environment")
  .add(EnvironmentHttpApi.groups.auth)
  .add(EnvironmentHttpApi.groups.mcpOAuth) {}

const layerConfig = ServerConfig.layerTest(process.cwd(), { prefix: "t3-mcp-oauth-test-" });
const notLinked: EnvironmentCloudLinkStateResult = {
  linked: false,
  cloudUserId: null,
  relayUrl: null,
  relayIssuer: null,
  publishAgentActivity: false,
};

const makeLayerRoutes = (
  capture: (auth: EnvironmentAuth.EnvironmentAuth["Service"]) => void,
  linkState: EnvironmentCloudLinkStateResult,
  env: Readonly<Record<string, string>>,
  settingsOverrides: Parameters<typeof ServerSettings.layerTest>[0] = {},
  managedPolicy?: Parameters<typeof ManagedPolicy.layerTest>[0],
) => {
  const policyLayer = ManagedPolicy.layerTest(managedPolicy);
  const authLayer = EnvironmentAuth.layer.pipe(
    Layer.provide(policyLayer),
    Layer.provide(Sqlite.layerMemory),
    Layer.provideMerge(ServerSecretStore.layer),
    Layer.provideMerge(ServerEnvironment.layerIdentity),
    Layer.provide(layerConfig),
  );
  const settingsLayer = ServerSettings.layerTest(
    {
      ...settingsOverrides,
    },
    managedPolicy === undefined
      ? undefined
      : {
          organization: managedPolicy.organization,
          lockedSettings: [],
          ...(managedPolicy.limits === undefined ? {} : { limits: managedPolicy.limits }),
        },
  ).pipe(Layer.provide(policyLayer));
  return Layer.mergeAll(
    Layer.effectDiscard(
      EnvironmentAuth.EnvironmentAuth.pipe(Effect.tap((auth) => Effect.sync(() => capture(auth)))),
    ),
    HttpApiBuilder.layer(AuthTestApi).pipe(
      Layer.provide(AuthHttp.layer),
      Layer.provide(
        McpOAuthHttp.layerWithLinkState(() => Effect.succeed(linkState)).pipe(
          Layer.provide(McpOAuth.layer),
          Layer.provide(settingsLayer),
          // Deterministic: no hosted app unless the test names one.
          Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))),
        ),
      ),
      Layer.provide(McpOAuthHttp.layerTransportPolicy.pipe(Layer.provide(settingsLayer))),
      Layer.provide(AuthHttp.layerAuthenticatedAuth),
      Layer.provide(ServerHttp.layerApiBodyLimit),
    ),
  ).pipe(
    Layer.provideMerge(authLayer),
    Layer.provide(layerConfig),
    Layer.provideMerge(
      HttpPlatform.layer.pipe(
        Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
        Layer.provideMerge(Etag.layerWeak),
      ),
    ),
  );
};

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const ORIGIN = "https://box.example.ts.net";
const REDIRECT = "http://localhost/callback";
const verifier = "a".repeat(43) + "-verifier-for-tests";
const challenge = "DeB41nTVkPwpbbYecrnqtVq7VXLezustdHAK4SWt13c";

const at = (path: string, init?: RequestInit) =>
  new Request(`http://127.0.0.1${path}`, {
    ...init,
    headers: { host: "box.example.ts.net", "x-forwarded-proto": "https", ...init?.headers },
  });
const mcpAt = (path: string, init?: RequestInit) => {
  const req = at(path, init);
  markRelayMcpIngressRequest({ source: req }, "https://relay.example/m/abc");
  return req;
};
const form = (body: Record<string, string>) => ({
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams(body).toString(),
});

type Handler = (request: Request) => Effect.Effect<Response>;

const withRoutes = <A, E>(
  use: (handler: Handler, auth: EnvironmentAuth.EnvironmentAuth["Service"]) => Effect.Effect<A, E>,
  linkState = notLinked,
  env: Readonly<Record<string, string>> = {},
  settingsOverrides: Parameters<typeof ServerSettings.layerTest>[0] = {},
  managedPolicy?: Parameters<typeof ManagedPolicy.layerTest>[0],
) =>
  Effect.gen(function* () {
    const clock = yield* Clock.Clock;
    let routerAuth: EnvironmentAuth.EnvironmentAuth["Service"] | undefined;
    const layerRoutes = makeLayerRoutes(
      (auth) => {
        routerAuth = auth;
      },
      linkState,
      env,
      settingsOverrides,
      managedPolicy,
    ).pipe(Layer.provideMerge(Layer.succeed(Clock.Clock, clock)));
    return yield* Effect.acquireUseRelease(
      Effect.sync(() => HttpRouter.toWebHandler(layerRoutes, { disableLogger: true })),
      (web) =>
        Effect.gen(function* () {
          const handler: Handler = (request) => Effect.promise(() => web.handler(request));
          yield* handler(at("/.well-known/oauth-authorization-server"));
          return yield* use(handler, routerAuth!);
        }),
      (web) => Effect.promise(() => web.dispose()),
    );
  });

const json = <A>(response: Response) => Effect.promise(() => response.json() as Promise<A>);

/** `credential` is a browser cookie, `Bearer <token>`, or the headers of a DPoP request. */
const postJson = (path: string, body: unknown, credential?: string | Record<string, string>) =>
  at(path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(credential === undefined
        ? {}
        : typeof credential !== "string"
          ? credential
          : credential.startsWith("Bearer ")
            ? { authorization: credential }
            : { cookie: credential }),
    },
    body: encodeJson(body),
  });

const decide = (
  handler: Handler,
  authorization: Record<string, string>,
  decision: Record<string, string>,
  cookie?: string | Record<string, string>,
) =>
  handler(postJson("/oauth/mcp/decision", { authorization, decision }, cookie)).pipe(
    Effect.flatMap((response) =>
      json<{ redirectTo?: string; message?: string }>(response).pipe(
        Effect.map((payload) => ({ status: response.status, ...payload })),
      ),
    ),
  );

const register = (handler: Handler, redirect = REDIRECT) =>
  handler(
    at("/oauth/mcp/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: encodeJson({
        client_name: "Claude Code",
        redirect_uris: [redirect],
        grant_types: ["authorization_code", "refresh_token"],
        token_endpoint_auth_method: "none",
      }),
    }),
  );

const registeredClientId = (handler: Handler) =>
  register(handler).pipe(
    Effect.flatMap((response) => json<{ client_id: string }>(response)),
    Effect.map((body) => body.client_id),
  );

const authorizeParams = (clientId: string, redirect = "http://localhost:51234/callback") => ({
  response_type: "code",
  client_id: clientId,
  redirect_uri: redirect,
  code_challenge: challenge,
  code_challenge_method: "S256",
  state: "state-1",
  resource: `${ORIGIN}/mcp`,
});

it.effect("derives discovery metadata from the origin the client reached", () =>
  withRoutes((handler) =>
    Effect.gen(function* () {
      const resource = yield* handler(at("/.well-known/oauth-protected-resource/mcp"));
      expect(yield* json<unknown>(resource)).toMatchObject({
        resource: `${ORIGIN}/mcp`,
        authorization_servers: [ORIGIN],
        resource_name: "k3",
      });
      const server = yield* json<unknown>(
        yield* handler(at("/.well-known/oauth-authorization-server")),
      );
      expect(server).toMatchObject({
        issuer: ORIGIN,
        authorization_endpoint: `${ORIGIN}/oauth/mcp/authorize`,
        token_endpoint: `${ORIGIN}/oauth/mcp/token`,
        registration_endpoint: `${ORIGIN}/oauth/mcp/register`,
        revocation_endpoint: `${ORIGIN}/oauth/mcp/revoke`,
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: [
          "none",
          "client_secret_post",
          "client_secret_basic",
        ],
      });
    }),
  ),
);

it.effect("answers 413 to a body over the API limit", () =>
  withRoutes((handler) =>
    Effect.gen(function* () {
      const body = "x".repeat(ServerHttp.API_MAX_BODY_BYTES + 1);
      for (const [path, contentType] of [
        ["/api/auth/browser-session", "application/json"],
        ["/oauth/token", "application/x-www-form-urlencoded"],
        ["/oauth/mcp/register", "application/json"],
      ]) {
        const init = { method: "POST", headers: { "content-type": contentType! } };
        expect((yield* handler(at(path!, { ...init, body }))).status, path).toBe(413);
        // A chunked body declares no length, so the reader itself has to stop.
        const chunked = new Blob([body]).stream();
        const streamed = at(path!, { ...init, body: chunked, duplex: "half" } as RequestInit);
        expect((yield* handler(streamed)).status, `${path} chunked`).toBe(413);
      }
    }),
  ),
);

it.effect("registers loopback and https clients and never redirects for an unverified client", () =>
  withRoutes((handler) =>
    Effect.gen(function* () {
      for (const refused of [
        "https://gemini.google.com/callback",
        "http://bot.example/callback",
        "https://user:pass@bot.example/callback",
        "https://bot.example/callback#",
        "http://localhost/callback#",
        "javascript:alert(1)",
      ]) {
        const response = yield* register(handler, refused);
        expect(response.status).toBe(400);
        expect(yield* json<unknown>(response)).toMatchObject({ error: "invalid_redirect_uri" });
      }
      for (const client_name of ["Gemini", "Google Gemini", "  Gemini Web "]) {
        const response = yield* handler(
          at("/oauth/mcp/register", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: encodeJson({
              client_name,
              redirect_uris: ["https://oauth-redirect.googleusercontent.com/r/project"],
            }),
          }),
        );
        expect(response.status).toBe(400);
        expect(yield* json<unknown>(response)).toMatchObject({ error: "invalid_client_metadata" });
      }
      // JSON escaping can inflate the signed client_id past what an authorize URL can carry.
      const oversized = yield* handler(
        at("/oauth/mcp/register", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: encodeJson({
            redirect_uris: Array.from(
              { length: 10 },
              (_, index) => `https://bot.example/${index}/${'"'.repeat(480)}`,
            ),
          }),
        }),
      );
      expect(oversized.status).toBe(400);
      const fiveLongCallbacks = yield* handler(
        at("/oauth/mcp/register", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: encodeJson({
            client_name: "A".repeat(100),
            redirect_uris: Array.from(
              { length: 5 },
              (_, index) => `https://a.co/${index}/${"界".repeat(497)}`,
            ),
          }),
        }),
      );
      expect(fiveLongCallbacks.status).toBe(201);

      for (const malformed of [
        { client_name: 42, redirect_uris: [REDIRECT] },
        { redirect_uris: REDIRECT },
      ]) {
        const response = yield* handler(postJson("/oauth/mcp/register", malformed));
        expect(response.status).toBe(400);
        expect(response.headers.get("content-type")).toMatch(/^application\/json/);
        expect(yield* json<{ error: string }>(response)).toMatchObject({
          error: expect.stringMatching(/^invalid_(client_metadata|redirect_uri)$/),
        });
      }

      const registered = yield* register(handler);
      expect(registered.status).toBe(201);
      const { client_id: clientId } = (yield* json<unknown>(registered)) as { client_id: string };

      const forged = yield* handler(
        at(
          `/oauth/mcp/authorize?${new URLSearchParams(authorizeParams(`${clientId.split(".")[0]}.forged`))}`,
        ),
      );
      expect(forged.status).toBe(400);
      expect(forged.headers.get("location")).toBeNull();

      const unregistered = yield* handler(
        at(
          `/oauth/mcp/authorize?${new URLSearchParams(
            authorizeParams(clientId, "http://localhost:51234/elsewhere"),
          )}`,
        ),
      );
      expect(unregistered.status).toBe(400);
      expect(unregistered.headers.get("location")).toBeNull();

      for (const resource of [`${ORIGIN}/mcp#section`, `${ORIGIN}/mcp#`]) {
        const wrongTarget = yield* handler(
          at(
            `/oauth/mcp/authorize?${new URLSearchParams({ ...authorizeParams(clientId), resource })}`,
          ),
        );
        expect(wrongTarget.status).toBe(302);
        const location = new URL(wrongTarget.headers.get("location")!, ORIGIN);
        expect(location.searchParams.get("error"), resource).toBe("invalid_target");
      }

      const query = new URLSearchParams(authorizeParams(clientId)).toString();
      const handoff = yield* handler(at(`/oauth/mcp/authorize?${query}`));
      expect(handoff.status).toBe(302);
      expect(handoff.headers.get("location")).toBe(`/connect-agent?${query}`);
      const details = yield* handler(
        postJson("/oauth/mcp/approval", authorizeParams(clientId)),
      ).pipe(Effect.flatMap(json<Record<string, unknown>>));
      expect(details).toEqual({
        clientName: "Claude Code",
        redirectHost: "localhost:51234",
        environmentHost: "box.example.ts.net",
      });

      const forgedDetails = yield* handler(
        postJson("/oauth/mcp/approval", authorizeParams(`${clientId.split(".")[0]}.forged`)),
      );
      expect(forgedDetails.status).toBe(400);
      expect(yield* json<Record<string, unknown>>(forgedDetails)).not.toHaveProperty("redirectTo");
    }),
  ),
);

it.effect("signs in with a pairing code and issues a token only /mcp accepts", () =>
  withRoutes((handler, auth) =>
    Effect.gen(function* () {
      const clientId = yield* registeredClientId(handler);
      const pairing = yield* auth.issuePairingCredential();
      const params = authorizeParams(clientId);

      const wrongCode = yield* decide(handler, params, {
        _tag: "pairing-code",
        access: "auto",
        code: "nope",
      });
      expect(wrongCode.status).toBe(400);
      expect(wrongCode.message).toContain("unknown, expired, or already used");

      const approved = yield* decide(handler, params, {
        _tag: "pairing-code",
        access: "auto",
        code: pairing.credential,
      });
      expect(approved.status).toBe(200);
      const callback = new URL(approved.redirectTo!);
      expect(callback.origin).toBe("http://localhost:51234");
      expect(callback.searchParams.get("state")).toBe("state-1");
      expect(callback.searchParams.get("iss")).toBe(ORIGIN);
      const code = callback.searchParams.get("code")!;

      const exchange = (codeVerifier: string) =>
        handler(
          at(
            "/oauth/mcp/token",
            form({
              grant_type: "authorization_code",
              code,
              redirect_uri: params.redirect_uri,
              client_id: clientId,
              code_verifier: codeVerifier,
              resource: `${ORIGIN}/mcp`,
            }),
          ),
        );
      const tokenResponse = yield* exchange(verifier);
      expect(tokenResponse.status).toBe(200);
      const token = (yield* json<unknown>(tokenResponse)) as {
        access_token: string;
        scope: string;
      };
      expect(token.scope).toBe("orchestration:read orchestration:operate");

      expect((yield* exchange(verifier)).status).toBe(400);

      for (const scheme of ["Bearer", "bearer", "bEaReR"]) {
        const client = yield* auth.authenticateMcpClient(
          HttpServerRequest.fromWeb(
            at("/mcp", { headers: { authorization: `${scheme} ${token.access_token}` } }),
          ),
        );
        expect(client).toMatchObject({ label: "Claude Code", access: "auto" });
      }

      const session = yield* handler(
        at("/api/auth/session", { headers: { authorization: `Bearer ${token.access_token}` } }),
      );
      expect(yield* json<unknown>(session)).toMatchObject({ authenticated: false });
      const ticket = yield* handler(
        at("/api/auth/websocket-ticket", {
          method: "POST",
          headers: { authorization: `Bearer ${token.access_token}` },
        }),
      );
      expect(ticket.status).toBe(401);

      // Revocation ends only an MCP client's own session; any other token is answered alike and kept.
      const owner = yield* auth.exchangeBootstrapCredentialForAccessToken(
        (yield* auth.issuePairingCredential()).credential,
        undefined,
        { deviceType: "desktop" },
      );
      const bearer = (token: string) =>
        HttpServerRequest.fromWeb(at("/api", { headers: { authorization: `Bearer ${token}` } }));
      for (const other of ["not-a-token", owner.access_token]) {
        expect((yield* handler(at("/oauth/mcp/revoke", form({ token: other })))).status).toBe(200);
      }
      yield* auth.authenticateHttpRequest(bearer(owner.access_token));
      const revoked = yield* handler(at("/oauth/mcp/revoke", form({ token: token.access_token })));
      expect(revoked.status).toBe(200);
      yield* auth.authenticateMcpClient(bearer(token.access_token)).pipe(Effect.flip);
    }),
  ),
);

it.live("signs in a hosted agent with an https callback that asked for client_secret_post", () =>
  withRoutes((handler, auth) =>
    Effect.gen(function* () {
      const callbackUrl = "https://bot.example/oauth/callback";
      const registered = yield* handler(
        at("/oauth/mcp/register", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: encodeJson({
            client_name: "Hosted bot",
            redirect_uris: [callbackUrl],
            token_endpoint_auth_method: "client_secret_post",
          }),
        }),
      );
      expect(registered.status).toBe(201);
      const client = (yield* json<unknown>(registered)) as {
        client_id: string;
        client_secret?: string;
        client_secret_expires_at?: number;
        token_endpoint_auth_method: string;
      };
      expect(client.token_endpoint_auth_method).toBe("client_secret_post");
      expect(client.client_secret).toEqual(expect.any(String));
      expect(client.client_secret_expires_at).toBe(0);

      const params = authorizeParams(client.client_id, callbackUrl);
      const details = yield* handler(postJson("/oauth/mcp/approval", params)).pipe(
        Effect.flatMap(json<Record<string, unknown>>),
      );
      expect(details).toMatchObject({ clientName: "Hosted bot", redirectHost: "bot.example" });

      const pairing = yield* auth.issuePairingCredential();
      const approved = yield* decide(handler, params, {
        _tag: "pairing-code",
        access: "approval-required",
        code: pairing.credential,
      });
      const callback = new URL(approved.redirectTo!);
      expect(`${callback.origin}${callback.pathname}`).toBe(callbackUrl);
      const code = callback.searchParams.get("code")!;

      const badSecret = yield* handler(
        at(
          "/oauth/mcp/token",
          form({
            grant_type: "authorization_code",
            code,
            redirect_uri: callbackUrl,
            client_id: client.client_id,
            client_secret: "wrong",
            code_verifier: verifier,
          }),
        ),
      );
      expect(badSecret.status).toBe(400);
      expect(yield* json<unknown>(badSecret)).toMatchObject({ error: "invalid_client" });

      const tokenResponse = yield* handler(
        at(
          "/oauth/mcp/token",
          form({
            grant_type: "authorization_code",
            code,
            redirect_uri: callbackUrl,
            client_id: client.client_id,
            client_secret: client.client_secret!,
            code_verifier: verifier,
          }),
        ),
      );
      expect(tokenResponse.status).toBe(200);
      const token = (yield* json<unknown>(tokenResponse)) as { access_token: string };
      const signedIn = yield* auth.authenticateMcpClient(
        HttpServerRequest.fromWeb(
          at("/mcp", { headers: { authorization: `Bearer ${token.access_token}` } }),
        ),
      );
      expect(signedIn).toMatchObject({ label: "Hosted bot", access: "approval-required" });
    }),
  ),
);

it.live("authenticates confidential DCR clients registered with client_secret_basic", () =>
  withRoutes((handler, auth) =>
    Effect.gen(function* () {
      const callbackUrl = "https://oauth-redirect.googleusercontent.com/r/project";
      const registered = yield* handler(
        at("/oauth/mcp/register", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: encodeJson({
            client_name: "Hosted client",
            redirect_uris: [callbackUrl],
            token_endpoint_auth_method: "client_secret_basic",
          }),
        }),
      );
      expect(registered.status).toBe(201);
      const client = (yield* json<unknown>(registered)) as {
        client_id: string;
        client_secret?: string;
        token_endpoint_auth_method: string;
      };
      expect(client.token_endpoint_auth_method).toBe("client_secret_basic");
      expect(client.client_secret).toEqual(expect.any(String));

      const params = authorizeParams(client.client_id, callbackUrl);
      const pairing = yield* auth.issuePairingCredential();
      const approved = yield* decide(handler, params, {
        _tag: "pairing-code",
        access: "auto",
        code: pairing.credential,
      });
      const code = new URL(approved.redirectTo!).searchParams.get("code")!;

      const wrongAuth = yield* handler(
        at("/oauth/mcp/token", {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            authorization: `Basic ${Buffer.from(`${client.client_id}:wrong`).toString("base64")}`,
          },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code,
            redirect_uri: callbackUrl,
            code_verifier: verifier,
          }).toString(),
        }),
      );
      expect(wrongAuth.status).toBe(400);
      expect(yield* json<unknown>(wrongAuth)).toMatchObject({ error: "invalid_client" });

      const basicAuth = yield* handler(
        at("/oauth/mcp/token", {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            authorization: `Basic ${Buffer.from(
              `${encodeURIComponent(client.client_id)}:${encodeURIComponent(client.client_secret!)}`,
            ).toString("base64")}`,
          },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code,
            redirect_uri: callbackUrl,
            code_verifier: verifier,
            resource: `${ORIGIN}/mcp`,
          }).toString(),
        }),
      );
      expect(basicAuth.status).toBe(200);
      const token = (yield* json<unknown>(basicAuth)) as { access_token: string };
      const signedIn = yield* auth.authenticateMcpClient(
        HttpServerRequest.fromWeb(
          at("/mcp", { headers: { authorization: `Bearer ${token.access_token}` } }),
        ),
      );
      expect(signedIn).toMatchObject({ label: "Hosted client", access: "auto" });
    }),
  ),
);

it.live("issues no session for a sign-in approved before all other sessions were revoked", () =>
  withRoutes((handler, auth) =>
    Effect.gen(function* () {
      const clientId = yield* registeredClientId(handler);
      const params = authorizeParams(clientId);
      const approved = yield* decide(handler, params, {
        _tag: "pairing-code",
        access: "approval-required",
        code: (yield* auth.issuePairingCredential()).credential,
      });
      const code = new URL(approved.redirectTo!).searchParams.get("code")!;
      const owner = yield* auth.issueSession();
      yield* auth.revokeOtherClientSessions(owner.sessionId);

      const response = yield* handler(
        at(
          "/oauth/mcp/token",
          form({
            grant_type: "authorization_code",
            code,
            redirect_uri: params.redirect_uri,
            client_id: clientId,
            code_verifier: verifier,
          }),
        ),
      );
      expect(response.status).toBe(400);
      expect(yield* json<unknown>(response)).toEqual({
        error: "invalid_grant",
        error_description: "The authorization code is invalid or expired.",
      });
      expect((yield* auth.listSessions()).map((session) => session.sessionId)).toEqual([
        owner.sessionId,
      ]);
    }),
  ),
);

it.effect("rejects a wrong PKCE verifier and spends the code", () =>
  withRoutes((handler, auth) =>
    Effect.gen(function* () {
      const clientId = yield* registeredClientId(handler);
      const pairing = yield* auth.issuePairingCredential();
      const params = authorizeParams(clientId);
      const approved = yield* decide(handler, params, {
        _tag: "pairing-code",
        access: "approval-required",
        code: pairing.credential,
      });
      const code = new URL(approved.redirectTo!).searchParams.get("code")!;
      const exchange = (codeVerifier: string) =>
        handler(
          at(
            "/oauth/mcp/token",
            form({
              grant_type: "authorization_code",
              code,
              redirect_uri: params.redirect_uri,
              client_id: clientId,
              code_verifier: codeVerifier,
            }),
          ),
        );
      const wrong = yield* exchange("b".repeat(64));
      expect(wrong.status).toBe(400);
      expect(yield* json<unknown>(wrong)).toMatchObject({ error: "invalid_grant" });
      expect((yield* exchange(verifier)).status).toBe(400);
    }),
  ),
);

it.effect(
  "denies and refuses codes bound to another client's key or without the scopes it grants",
  () =>
    withRoutes((handler, auth) =>
      Effect.gen(function* () {
        const clientId = yield* registeredClientId(handler);
        const params = authorizeParams(clientId);

        const denied = yield* decide(handler, params, { _tag: "deny" });
        const deniedUrl = new URL(denied.redirectTo!);
        expect(deniedUrl.searchParams.get("error")).toBe("access_denied");
        expect(deniedUrl.searchParams.get("state")).toBe("state-1");

        const approveWith = (code: string) =>
          decide(handler, params, { _tag: "pairing-code", access: "auto", code });

        const bound = yield* auth.createPairingLink({
          proofKeyThumbprint: "device-key-thumbprint",
        });
        expect((yield* approveWith(bound.credential)).status).toBe(400);
        const stillValid = yield* auth
          .exchangeBootstrapCredentialForAccessToken(
            bound.credential,
            undefined,
            { deviceType: "mobile" },
            { proofKeyThumbprint: "device-key-thumbprint" },
          )
          .pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          );
        expect(stillValid).toBe(true);

        const readOnly = yield* auth.issuePairingCredential({ scopes: ["orchestration:read"] });
        const readOnlyResponse = yield* approveWith(readOnly.credential);
        expect(readOnlyResponse.status).toBe(400);
        expect(readOnlyResponse.message).toContain("cannot grant this access");
        const operator = yield* auth.issuePairingCredential({
          scopes: ["orchestration:read", "orchestration:operate"],
        });
        const operatorFull = yield* decide(handler, params, {
          _tag: "pairing-code",
          access: "full-access",
          code: operator.credential,
        });
        expect(operatorFull.status).toBe(400);

        const readOnlyApproval = yield* decide(handler, params, {
          _tag: "pairing-code",
          access: "read-only",
          code: readOnly.credential,
        });
        expect(readOnlyApproval.status).toBe(200);
        const readOnlyToken = yield* handler(
          at(
            "/oauth/mcp/token",
            form({
              grant_type: "authorization_code",
              code: new URL(readOnlyApproval.redirectTo!).searchParams.get("code")!,
              redirect_uri: params.redirect_uri,
              client_id: clientId,
              code_verifier: verifier,
              resource: `${ORIGIN}/mcp`,
            }),
          ),
        ).pipe(Effect.flatMap(json<{ access_token: string; scope: string }>));
        expect(readOnlyToken.scope).toBe("orchestration:read");
        const readOnlyClient = yield* auth.authenticateMcpClient(
          HttpServerRequest.fromWeb(
            at("/mcp", { headers: { authorization: `Bearer ${readOnlyToken.access_token}` } }),
          ),
        );
        expect(readOnlyClient.access).toBe("read-only");
      }),
    ),
);

it.effect("an app approval code approves only an app sign-in, at its own level", () =>
  withRoutes((handler, auth) =>
    Effect.gen(function* () {
      const clientId = yield* registeredClientId(handler);
      const params = authorizeParams(clientId);
      const issued = yield* auth.issuePairingCredential({ access: "approval-required" });
      expect(issued.access).toBe("approval-required");
      const code = issued.credential;
      expect(code).toMatch(/^SUPERVISED-[2-9A-HJ-NP-Z]{12}$/);

      // Signing in a browser, a token exchange and linking all refuse it and leave it unspent.
      const browser = yield* handler(
        at("/api/auth/browser-session", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: encodeJson({ credential: code }),
        }),
      );
      expect(browser.status).toBe(401);
      const exchanged = yield* auth
        .exchangeBootstrapCredentialForAccessToken(code, undefined, { deviceType: "bot" })
        .pipe(Effect.flip);
      expect(exchanged._tag).toBe("ServerAuthInvalidCredentialError");
      const peer = yield* handler(
        at("/oauth/mcp/register", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: encodeJson({
            client_name: "Studio",
            software_id: MCP_PEER_LINK_SOFTWARE_ID,
            redirect_uris: [REDIRECT],
          }),
        }),
      ).pipe(Effect.flatMap(json<{ client_id: string }>));
      const linked = yield* decide(handler, authorizeParams(peer.client_id), {
        _tag: "pairing-code",
        access: "approval-required",
        code,
      });
      expect(linked.status).toBe(400);

      // Supervised and Auto share scopes, so only the code's own level may spend it.
      const otherLevel = yield* decide(handler, params, {
        _tag: "pairing-code",
        access: "auto",
        code,
      });
      expect(otherLevel.status).toBe(400);

      const approved = yield* decide(handler, params, {
        _tag: "pairing-code",
        access: "approval-required",
        code: code.toLowerCase(),
      });
      expect(approved.status).toBe(200);
      const token = yield* handler(
        at(
          "/oauth/mcp/token",
          form({
            grant_type: "authorization_code",
            code: new URL(approved.redirectTo!).searchParams.get("code")!,
            redirect_uri: params.redirect_uri,
            client_id: clientId,
            code_verifier: verifier,
          }),
        ),
      ).pipe(Effect.flatMap(json<{ access_token: string }>));
      const signedIn = yield* auth.authenticateMcpClient(
        HttpServerRequest.fromWeb(
          at("/mcp", { headers: { authorization: `Bearer ${token.access_token}` } }),
        ),
      );
      expect(signedIn.access).toBe("approval-required");
      expect(
        (yield* decide(handler, params, {
          _tag: "pairing-code",
          access: "approval-required",
          code,
        })).status,
      ).toBe(400);
    }),
  ),
);

const HOSTED_APP_URL = "https://hosted.example.test";

const handoff = (tunnelHostname: string, env: Readonly<Record<string, string>>, peerLink = false) =>
  withRoutes(
    (handler) =>
      Effect.gen(function* () {
        const registered = yield* handler(
          at("/oauth/mcp/register", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: encodeJson({
              client_name: "Agent",
              redirect_uris: [REDIRECT],
              token_endpoint_auth_method: "none",
              ...(peerLink ? { software_id: MCP_PEER_LINK_SOFTWARE_ID } : {}),
            }),
          }),
        ).pipe(Effect.flatMap(json<{ client_id: string }>));
        const query = new URLSearchParams(
          authorizeParams(registered.client_id, "http://localhost:51234/callback"),
        );
        const response = yield* handler(at(`/oauth/mcp/authorize?${query}`));
        return { location: response.headers.get("location")!, query: query.toString() };
      }),
    { ...notLinked, linked: true, cloudUserId: "user_1", tunnelHostname },
    env,
  );

it.effect(
  "sends an app sign-in on the linked tunnel to the configured hosted app, and a link to its own page",
  () =>
    Effect.gen(function* () {
      const env = { K3CODE_HOSTED_APP_URL: HOSTED_APP_URL };
      const onTunnel = yield* handoff("box.example.ts.net", env);
      const hosted = new URL(onTunnel.location);
      expect(`${hosted.origin}${hosted.pathname}`).toBe(`${HOSTED_APP_URL}/approve-agent`);
      expect(hosted.searchParams.get("environment")).toEqual(expect.any(String));
      hosted.searchParams.delete("environment");
      expect(hosted.searchParams.toString()).toBe(onTunnel.query);

      const elsewhere = yield* handoff("other.t3coderelay.com", env);
      expect(elsewhere.location).toBe(`/connect-agent?${elsewhere.query}`);
      const peerLink = yield* handoff("box.example.ts.net", env, true);
      expect(peerLink.location).toBe(`/connect-agent?${peerLink.query}`);
    }),
);

it.effect("keeps every app sign-in on this environment's own page without a hosted app", () =>
  Effect.gen(function* () {
    // Unset, empty, and an invalid value all mean there is no hosted app to hand off to.
    for (const env of [
      {},
      { K3CODE_HOSTED_APP_URL: "" },
      { K3CODE_HOSTED_APP_URL: "http://insecure.example.test" },
    ]) {
      const onTunnel = yield* handoff("box.example.ts.net", env);
      expect(onTunnel.location).toBe(`/connect-agent?${onTunnel.query}`);
      expect(onTunnel.location).not.toContain("t3.codes");
    }
  }),
);

it.live("one-click approves only access the browser session holds the scopes for", () =>
  withRoutes((handler, auth) =>
    Effect.gen(function* () {
      const clientId = yield* registeredClientId(handler);
      const params = authorizeParams(clientId);
      const browserCookie = (scopes: NonNullable<AuthCreatePairingCredentialInput["scopes"]>) =>
        Effect.gen(function* () {
          const pairing = yield* auth.issuePairingCredential({ scopes });
          const response = yield* handler(
            at("/api/auth/browser-session", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: encodeJson({ credential: pairing.credential }),
            }),
          );
          return response.headers.getSetCookie()[0]!.split(";", 1)[0]!;
        });
      const details = (cookie: string) =>
        handler(postJson("/oauth/mcp/approval", params, cookie)).pipe(
          Effect.flatMap(json<{ csrfToken?: string; oneClickAccess?: ReadonlyArray<string> }>),
        );

      const admin = yield* browserCookie([...AuthStandardClientScopes]);
      const adminDetails = yield* details(admin);
      expect(adminDetails.csrfToken).toEqual(expect.any(String));
      expect(adminDetails.oneClickAccess).toEqual([
        "read-only",
        "approval-required",
        "auto-accept-edits",
        "auto",
        "full-access",
      ]);
      const oneClick = yield* decide(
        handler,
        params,
        { _tag: "browser-session", access: "auto", csrfToken: adminDetails.csrfToken! },
        admin,
      );
      expect(new URL(oneClick.redirectTo!).searchParams.get("code")).toEqual(expect.any(String));

      const accessOnly = yield* browserCookie(["access:read", "access:write"]);
      expect((yield* details(accessOnly)).csrfToken).toBeUndefined();
      const forged = yield* decide(
        handler,
        params,
        { _tag: "browser-session", access: "auto", csrfToken: "forged" },
        accessOnly,
      );
      expect(forged.status).toBe(400);
      expect(forged.message).toContain("Enter a pairing code instead");

      const reader = yield* browserCookie(["access:write", "orchestration:read"]);
      const readerDetails = yield* details(reader);
      expect(readerDetails.csrfToken).toEqual(expect.any(String));
      expect(readerDetails.oneClickAccess).toEqual(["read-only"]);
      const tooBroad = yield* decide(
        handler,
        params,
        { _tag: "browser-session", access: "auto", csrfToken: readerDetails.csrfToken! },
        reader,
      );
      expect(tooBroad.status).toBe(400);
      const readOnly = yield* decide(
        handler,
        params,
        { _tag: "browser-session", access: "read-only", csrfToken: readerDetails.csrfToken! },
        reader,
      );
      expect(new URL(readOnly.redirectTo!).searchParams.get("code")).toEqual(expect.any(String));

      // The hosted app approves with the owner's T3 Connect session, which sends no cookie.
      const connect = `Bearer ${(yield* auth.issueSession({ scopes: [...AuthStandardClientScopes] })).token}`;
      const connectDetails = yield* details(connect);
      expect(connectDetails.oneClickAccess).toContain("full-access");
      const viaConnect = yield* decide(
        handler,
        params,
        { _tag: "browser-session", access: "auto", csrfToken: connectDetails.csrfToken! },
        connect,
      );
      expect(new URL(viaConnect.redirectTo!).searchParams.get("code")).toEqual(expect.any(String));

      // The hosted app may load and decide with two credentials minted for the same browser key.
      const key = makeDpopKey();
      const dpopSession = (thumbprint: string) =>
        auth.issuePairingCredential({ scopes: [...AuthStandardClientScopes] }).pipe(
          Effect.flatMap((pairing) =>
            auth.exchangeBootstrapCredentialForAccessToken(
              pairing.credential,
              undefined,
              { deviceType: "desktop" },
              { proofKeyThumbprint: thumbprint },
            ),
          ),
          Effect.map((exchanged) => exchanged.access_token),
        );
      const iat = Math.floor((yield* Clock.currentTimeMillis) / 1_000);
      const dpopHeaders = (signer: typeof key, token: string, path: string) => ({
        authorization: `DPoP ${token}`,
        dpop: signer.sign({ method: "POST", url: `${ORIGIN}${path}`, token, iat }),
      });
      const loadedWith = yield* dpopSession(key.thumbprint);
      const loaded = yield* handler(
        postJson(
          "/oauth/mcp/approval",
          params,
          dpopHeaders(key, loadedWith, "/oauth/mcp/approval"),
        ),
      ).pipe(Effect.flatMap(json<{ csrfToken?: string }>));
      const renewed = yield* dpopSession(key.thumbprint);
      const sameKey = yield* decide(
        handler,
        params,
        { _tag: "browser-session", access: "auto", csrfToken: loaded.csrfToken! },
        dpopHeaders(key, renewed, "/oauth/mcp/decision"),
      );
      expect(new URL(sameKey.redirectTo!).searchParams.get("code")).toEqual(expect.any(String));
      const otherKey = makeDpopKey();
      const elsewhere = yield* decide(
        handler,
        params,
        { _tag: "browser-session", access: "auto", csrfToken: loaded.csrfToken! },
        dpopHeaders(otherKey, yield* dpopSession(otherKey.thumbprint), "/oauth/mcp/decision"),
      );
      expect(elsewhere.status).toBe(400);
    }),
  ),
);

it("matches loopback redirects on everything but the port, and https redirects exactly", () => {
  const matches = McpOAuth.redirectMatches;
  expect(matches("http://localhost/callback", "http://localhost:9/callback")).toBe(true);
  expect(matches("http://127.0.0.1:1/callback", "http://127.0.0.1:2/callback")).toBe(true);
  expect(matches("http://localhost/callback", "http://127.0.0.1/callback")).toBe(false);
  expect(matches("http://localhost/callback", "https://localhost/callback")).toBe(false);
  expect(matches("https://bot.example/cb", "https://bot.example/cb")).toBe(true);
  expect(matches("https://bot.example/cb", "https://bot.example:8443/cb")).toBe(false);
  expect(matches("https://bot.example/cb", "https://bot.example/cb?x=1")).toBe(false);
  expect(matches("https://bot.example/cb", "https://evil.example/cb")).toBe(false);
});

it.effect("blocks OAuth routes when remoteTransportPolicy is private-e2ee-only", () =>
  withRoutes(
    (handler) =>
      Effect.gen(function* () {
        const res = yield* handler(mcpAt("/.well-known/oauth-authorization-server"));
        expect(res.status).toBe(403);
      }),
    notLinked,
    {},
    { remoteTransportPolicy: "private-e2ee-only" },
  ),
);

it.effect("filters consent page levels and refuses decisions above managed maxRuntimeMode", () =>
  withRoutes(
    (handler, auth) =>
      Effect.gen(function* () {
        const clientId = yield* registeredClientId(handler);
        const params = authorizeParams(clientId);
        const consentQuery = new URLSearchParams({
          ...params,
          resource: "https://relay.example/m/abc/mcp",
        }).toString();
        const consentPage = yield* handler(mcpAt(`/oauth/mcp/consent?${consentQuery}`));
        expect(consentPage.status).toBe(200);
        const html = yield* Effect.promise(() => consentPage.text());
        expect(html).toContain('value="read-only"');
        expect(html).toContain('<option value="approval-required" selected>');
        expect(html).not.toContain('value="full-access"');

        const pairing = yield* auth.issuePairingCredential({
          scopes: [...AuthStandardClientScopes],
        });
        const overCeiling = yield* decide(handler, params, {
          _tag: "pairing-code",
          access: "full-access",
          code: pairing.credential,
        });
        expect(overCeiling.status).toBe(400);
        expect(overCeiling.message).toContain("Example Corp limits threads");
      }),
    notLinked,
    {},
    {},
    {
      schemaVersion: 1,
      organization: "Example Corp",
      limits: { maxRuntimeMode: "approval-required" },
    },
  ),
);

it.live("renders accurate ACCESS_LABELS and resolves level-bound codes on /oauth/mcp/consent", () =>
  withRoutes(
    (handler, auth) =>
      Effect.gen(function* () {
        const clientId = yield* registeredClientId(handler);
        const params = authorizeParams(clientId);
        const ingressParams = {
          ...params,
          resource: "https://relay.example/m/abc/mcp",
        };
        const page = yield* handler(
          mcpAt(`/oauth/mcp/consent?${new URLSearchParams(ingressParams).toString()}`),
        );
        expect(page.status).toBe(200);
        const html = yield* Effect.promise(() => page.text());
        expect(html).toContain('<option value="auto">Auto</option>');
        expect(html).toContain('<option value="full-access" selected>Full access</option>');
        expect(html).not.toContain("Full access (Auto)");

        const autoCode = yield* auth.issuePairingCredential({
          scopes: [...AuthStandardClientScopes],
          access: "auto",
        });
        const submitted = yield* handler(
          mcpAt("/oauth/mcp/consent", {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              ...ingressParams,
              access: "read-only",
              code: autoCode.credential,
              decision: "approve",
            }).toString(),
          }),
        );
        expect(submitted.status).toBe(303);
        const location = submitted.headers.get("location");
        expect(location).toContain("http://localhost:51234/callback?code=");
      }),
    notLinked,
  ),
);

it.live("localizes /oauth/mcp/consent and errors from Accept-Language", () =>
  withRoutes(
    (handler) =>
      Effect.gen(function* () {
        const clientId = yield* registeredClientId(handler);
        const ingressParams = {
          ...authorizeParams(clientId),
          resource: "https://relay.example/m/abc/mcp",
        };
        const jaPage = yield* handler(
          mcpAt(`/oauth/mcp/consent?${new URLSearchParams(ingressParams).toString()}`, {
            headers: { "accept-language": "ja,en-US;q=0.9,en;q=0.8" },
          }),
        );
        expect(jaPage.status).toBe(200);
        const jaHtml = yield* Effect.promise(() => jaPage.text());
        expect(jaHtml).toContain('<html lang="ja">');
        expect(jaHtml).toContain('<option value="full-access" selected>フルアクセス</option>');
        expect(jaHtml).toContain('<option value="read-only">読み取り専用</option>');
        expect(jaHtml).toContain('<option value="auto">自動</option>');
        expect(jaHtml).toContain(">拒否</button>");
        expect(jaHtml).toContain(">許可</button>");

        const missingCode = yield* handler(
          mcpAt("/oauth/mcp/consent", {
            method: "POST",
            headers: {
              "content-type": "application/x-www-form-urlencoded",
              "accept-language": "ja",
            },
            body: new URLSearchParams({
              ...ingressParams,
              access: "read-only",
              code: "",
              decision: "approve",
            }).toString(),
          }),
        );
        expect(missingCode.status).toBe(400);
        const errHtml = yield* Effect.promise(() => missingCode.text());
        expect(errHtml).toContain("K3 Code の承認コードを入力してください。");
        expect(missingCode.headers.get("vary")).toContain("accept-language");
      }),
    notLinked,
  ),
);

it.live(
  "rotates confidential client_id/client_secret per registration, enforces auth methods cleanly, and fails closed on invalid consent access",
  () =>
    withRoutes(
      (handler, auth) =>
        Effect.gen(function* () {
          const callbackUrl = "https://bot.example/oauth/callback";
          const registerConfidential = (authMethod: "client_secret_post" | "client_secret_basic") =>
            handler(
              at("/oauth/mcp/register", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: encodeJson({
                  client_name: "Hosted bot",
                  redirect_uris: [callbackUrl],
                  token_endpoint_auth_method: authMethod,
                }),
              }),
            ).pipe(
              Effect.flatMap(
                json<{
                  client_id: string;
                  client_secret: string;
                  token_endpoint_auth_method: string;
                }>,
              ),
            );

          // Two registrations with identical metadata must produce distinct credentials (no secret oracle).
          const postA = yield* registerConfidential("client_secret_post");
          const postB = yield* registerConfidential("client_secret_post");
          expect(postA.client_id).not.toBe(postB.client_id);
          expect(postA.client_secret).not.toBe(postB.client_secret);

          const basicClient = yield* registerConfidential("client_secret_basic");
          const publicClientId = yield* registeredClientId(handler);

          const issueCodeFor = (clientId: string, redirect = callbackUrl) =>
            Effect.gen(function* () {
              const approved = yield* decide(handler, authorizeParams(clientId, redirect), {
                _tag: "pairing-code",
                access: "auto",
                code: (yield* auth.issuePairingCredential()).credential,
              });
              return new URL(approved.redirectTo!).searchParams.get("code")!;
            });

          const basicAuthHeader = (id: string, secret: string) =>
            `Basic ${Buffer.from(`${encodeURIComponent(id)}:${encodeURIComponent(secret)}`).toString("base64")}`;

          // Cross-method: client_secret_post cannot use Basic auth.
          const postCode = yield* issueCodeFor(postA.client_id);
          const crossPost = yield* handler(
            at("/oauth/mcp/token", {
              method: "POST",
              headers: {
                "content-type": "application/x-www-form-urlencoded",
                authorization: basicAuthHeader(postA.client_id, postA.client_secret),
              },
              body: new URLSearchParams({
                grant_type: "authorization_code",
                code: postCode,
                redirect_uri: callbackUrl,
                code_verifier: verifier,
              }).toString(),
            }),
          );
          expect(crossPost.status).toBe(400);
          expect(yield* json<unknown>(crossPost)).toMatchObject({ error: "invalid_client" });

          // Cross-method: client_secret_basic cannot use POST client_secret.
          const basicCode = yield* issueCodeFor(basicClient.client_id);
          const crossBasic = yield* handler(
            at(
              "/oauth/mcp/token",
              form({
                grant_type: "authorization_code",
                code: basicCode,
                redirect_uri: callbackUrl,
                client_id: basicClient.client_id,
                client_secret: basicClient.client_secret,
                code_verifier: verifier,
              }),
            ),
          );
          expect(crossBasic.status).toBe(400);
          expect(yield* json<unknown>(crossBasic)).toMatchObject({ error: "invalid_client" });

          // Dual auth rejected.
          const dualAuth = yield* handler(
            at("/oauth/mcp/token", {
              method: "POST",
              headers: {
                "content-type": "application/x-www-form-urlencoded",
                authorization: basicAuthHeader(basicClient.client_id, basicClient.client_secret),
              },
              body: new URLSearchParams({
                grant_type: "authorization_code",
                code: basicCode,
                redirect_uri: callbackUrl,
                client_id: basicClient.client_id,
                client_secret: basicClient.client_secret,
                code_verifier: verifier,
              }).toString(),
            }),
          );
          expect(dualAuth.status).toBe(400);
          expect(yield* json<unknown>(dualAuth)).toMatchObject({ error: "invalid_client" });

          // Mismatched client_id between Basic header and body rejected.
          const mismatchedId = yield* handler(
            at("/oauth/mcp/token", {
              method: "POST",
              headers: {
                "content-type": "application/x-www-form-urlencoded",
                authorization: basicAuthHeader(basicClient.client_id, basicClient.client_secret),
              },
              body: new URLSearchParams({
                grant_type: "authorization_code",
                code: basicCode,
                redirect_uri: callbackUrl,
                client_id: postA.client_id,
                code_verifier: verifier,
              }).toString(),
            }),
          );
          expect(mismatchedId.status).toBe(400);
          expect(yield* json<unknown>(mismatchedId)).toMatchObject({ error: "invalid_client" });

          // Public ("none") client cannot send Authorization: Basic.
          const publicCode = yield* issueCodeFor(publicClientId, "http://localhost:51234/callback");
          const publicWithBasic = yield* handler(
            at("/oauth/mcp/token", {
              method: "POST",
              headers: {
                "content-type": "application/x-www-form-urlencoded",
                authorization: basicAuthHeader(publicClientId, "anything"),
              },
              body: new URLSearchParams({
                grant_type: "authorization_code",
                code: publicCode,
                redirect_uri: "http://localhost:51234/callback",
                code_verifier: verifier,
              }).toString(),
            }),
          );
          expect(publicWithBasic.status).toBe(400);
          expect(yield* json<unknown>(publicWithBasic)).toMatchObject({ error: "invalid_client" });

          // Malformed Authorization headers fail cleanly.
          for (const header of [
            "Bearer xyz",
            "Basic !!!",
            "Basic " + Buffer.from("nocolon").toString("base64"),
          ]) {
            const badHeader = yield* handler(
              at("/oauth/mcp/token", {
                method: "POST",
                headers: {
                  "content-type": "application/x-www-form-urlencoded",
                  authorization: header,
                },
                body: new URLSearchParams({
                  grant_type: "authorization_code",
                  code: basicCode,
                  redirect_uri: callbackUrl,
                  code_verifier: verifier,
                }).toString(),
              }),
            );
            expect(badHeader.status).toBe(400);
            expect(yield* json<unknown>(badHeader)).toMatchObject({ error: "invalid_client" });
          }

          // POST /oauth/mcp/consent with missing/invalid access fails closed to read-only.
          const unbound = yield* auth.issuePairingCredential({
            scopes: [...AuthStandardClientScopes],
          });
          const consentSubmit = yield* handler(
            mcpAt("/oauth/mcp/consent", {
              method: "POST",
              headers: { "content-type": "application/x-www-form-urlencoded" },
              body: new URLSearchParams({
                ...authorizeParams(publicClientId),
                resource: "https://relay.example/m/abc/mcp",
                access: "invalid-level",
                code: unbound.credential,
                decision: "approve",
              }).toString(),
            }),
          );
          expect(consentSubmit.status).toBe(303);
          const grantedCode = new URL(consentSubmit.headers.get("location")!).searchParams.get(
            "code",
          )!;
          const exchanged = yield* handler(
            mcpAt(
              "/oauth/mcp/token",
              form({
                grant_type: "authorization_code",
                code: grantedCode,
                redirect_uri: "http://localhost:51234/callback",
                client_id: publicClientId,
                code_verifier: verifier,
              }),
            ),
          );
          expect(exchanged.status).toBe(200);
          const tokenBody = yield* json<{ access_token: string }>(exchanged);
          const session = yield* auth.authenticateMcpClient(
            HttpServerRequest.fromWeb(
              at("/mcp", { headers: { authorization: `Bearer ${tokenBody.access_token}` } }),
            ),
          );
          expect(session.access).toBe("read-only");
        }),
      notLinked,
    ),
);

it("negotiates MCP HTML locale from Accept-Language weights and localizes error pages", () => {
  expect(negotiateMcpHtmlLocale(undefined)).toBe("en");
  expect(negotiateMcpHtmlLocale("*")).toBe("en");
  expect(negotiateMcpHtmlLocale("fr;q=0.5, ja-JP;q=0.9, en;q=0.8")).toBe("ja");
  expect(negotiateMcpHtmlLocale("ja;q=0, zh-CN;q=0.7")).toBe("zh");
  // Out-of-range q (> 1) is invalid per RFC 9110 and must not outrank valid weights.
  expect(negotiateMcpHtmlLocale("de;q=1.5, ko;q=0.6")).toBe("ko");
  expect(negotiateMcpHtmlLocale("pt-PT")).toBe("pt-BR");

  const jaErr = renderErrorPage(
    "This sign-in link names an unknown app. Start the sign-in again from it.",
    "ja",
  );
  expect(jaErr).toContain('<html lang="ja">');
  expect(jaErr).toContain("不明なアプリが指定されています");
});
