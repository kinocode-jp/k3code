import {
  AuthAccessWriteScope,
  type AuthMcpApprovalDecision,
  type AuthMcpAuthorizationRequest,
  type AuthMcpAuthorizationServerMetadata,
  type AuthMcpClientAccess,
  type AuthMcpClientAuthMethod,
  type AuthMcpClientRegistration,
  type AuthMcpProtectedResourceMetadata,
  AuthMcpRegistrationError,
  AuthMcpTokenError,
  type AuthMcpTokenRequest,
  type AuthMcpTokenResult,
  type AuthEnvironmentScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  isMcpClientAccessAllowed,
  managedCapabilityDenial,
  managedRuntimeModeCeilingMessage,
  MCP_PEER_LINK_SOFTWARE_ID,
  mcpClientScopes,
  parseMcpApprovalCode,
  type RuntimeMode,
} from "@t3tools/contracts";
import { encodeOAuthScope } from "@t3tools/shared/oauthScope";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { HttpServerRequest } from "effect/http";

import { optionalHostedAppUrlConfig } from "../cloud/publicConfig.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import type * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as PayloadSigner from "./PayloadSigner.ts";
import * as EnvironmentAuth from "./EnvironmentAuth.ts";
import * as ServerSecretStore from "./ServerSecretStore.ts";
import {
  base64UrlDecodeUtf8,
  base64UrlEncode,
  deriveAuthClientMetadata,
  timingSafeEqualBase64Url,
} from "./utils.ts";
import { requestUrl } from "../requestUrl.ts";
import { relayPeerMembershipOf, relayMcpIngressBaseUrl } from "./transportSecurity.ts";

// Request-derived origins support loopback, Tailscale and tunnels.
// Signed client metadata keeps unauthenticated registration stateless.

const SIGNING_SECRET_NAME = "mcp-oauth-signing-key";
const AUTHORIZATION_CODE_TTL_MS = 60_000;
const MAX_CLIENT_NAME_LENGTH = 100;
const MAX_REDIRECT_URIS = 10;
const MAX_REDIRECT_URI_LENGTH = 512;
// The client_id rides in the authorize URL. Past the original five-URI limit, cap it to leave room
// under Node's 16 KB header cap for an encoded redirect_uri and state.
const MAX_UNBOUNDED_CLIENT_ID_REDIRECT_URIS = 5;
const MAX_CLIENT_ID_LENGTH = 10_240;
const DEFAULT_CLIENT_NAME = "MCP client";
const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);
const CODE_CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const CODE_VERIFIER_PATTERN = /^[A-Za-z0-9\-._~]{43,128}$/;

const MCP_OAUTH_SCOPES = [AuthOrchestrationReadScope, AuthOrchestrationOperateScope];

export interface McpOAuthUrls {
  readonly issuer: string;
  readonly resource: string;
}

export const requestUrls = (request: HttpServerRequest.HttpServerRequest): McpOAuthUrls => {
  const mcpIngress = relayMcpIngressBaseUrl(request);
  if (mcpIngress !== undefined) {
    return { issuer: mcpIngress, resource: `${mcpIngress}/mcp` };
  }
  const origin = Option.match(requestUrl(request), {
    onNone: () => "http://localhost",
    onSome: (url) => url.origin,
  });
  return { issuer: origin, resource: `${origin}/mcp` };
};

export const protectedResourceMetadata = (
  urls: McpOAuthUrls,
): AuthMcpProtectedResourceMetadata => ({
  resource: urls.resource,
  authorization_servers: [urls.issuer],
  scopes_supported: MCP_OAUTH_SCOPES,
  bearer_methods_supported: ["header"],
  resource_name: "k3",
});

export const authorizationServerMetadata = (
  urls: McpOAuthUrls,
): AuthMcpAuthorizationServerMetadata => ({
  issuer: urls.issuer,
  authorization_endpoint: `${urls.issuer}/oauth/mcp/authorize`,
  token_endpoint: `${urls.issuer}/oauth/mcp/token`,
  registration_endpoint: `${urls.issuer}/oauth/mcp/register`,
  revocation_endpoint: `${urls.issuer}/oauth/mcp/revoke`,
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code"],
  code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
  scopes_supported: MCP_OAUTH_SCOPES,
  authorization_response_iss_parameter_supported: true,
});

const parseRedirect = (value: string): URL | undefined => {
  // URL.hash misses empty fragments, which RFC 6749 §3.1.2 also forbids.
  if (value.length > MAX_REDIRECT_URI_LENGTH || value.includes("#")) return undefined;
  try {
    const url = new URL(value);
    if (url.hostname.replace(/\.$/, "") === "gemini.google.com") return undefined;
    const allowed =
      url.protocol === "https:" ||
      (url.protocol === "http:" && LOOPBACK_HOSTNAMES.has(url.hostname));
    return allowed && url.username === "" && url.password === "" ? url : undefined;
  } catch {
    return undefined;
  }
};

/** Loopback redirects ignore port (RFC 8252 §7.3); HTTPS redirects match exactly. */
export const redirectMatches = (registered: string, presented: string): boolean => {
  const left = parseRedirect(registered);
  const right = parseRedirect(presented);
  if (left === undefined || right === undefined) return false;
  if (left.protocol === "https:" || right.protocol === "https:") return left.href === right.href;
  return (
    left.hostname === right.hostname &&
    left.pathname === right.pathname &&
    left.search === right.search
  );
};

const sameResource = (urls: McpOAuthUrls, presented: string | undefined): boolean => {
  if (presented === undefined) return true;
  // URL.hash and URL.search miss empty fragments/queries; RFC 8707 §2 forbids fragments and our resource URI has no query or userinfo.
  if (presented.includes("#") || presented.includes("?")) return false;
  try {
    const url = new URL(presented);
    if (url.search !== "" || url.username !== "" || url.password !== "") return false;
    return `${url.origin}${url.pathname.replace(/\/+$/u, "")}` === urls.resource;
  } catch {
    return false;
  }
};

const ClientIdPayload = Schema.Struct({
  v: Schema.Literal(1),
  n: Schema.String,
  r: Schema.Array(Schema.String),
  /** Registered as another K3 Code environment's peer link. */
  p: Schema.optionalKey(Schema.Literal(1)),
  /** Registered token endpoint auth method; omitted means public PKCE (`"none"`). */
  a: Schema.optionalKey(Schema.Literals(["client_secret_post", "client_secret_basic"])),
  /** Per-registration random nonce so re-registering identical metadata cannot recover an existing secret. */
  i: Schema.optionalKey(Schema.String),
});
const ClientIdPayloadJson = Schema.fromJsonString(ClientIdPayload);
const decodeClientIdPayload = Schema.decodeUnknownOption(ClientIdPayloadJson);
const encodeClientIdPayload = Schema.encodeSync(ClientIdPayloadJson);

const decodeFormComponent = (value: string): string | undefined => {
  try {
    return decodeURIComponent(value.replace(/\+/g, " "));
  } catch {
    return undefined;
  }
};

const parseBasicClientCredentials = (
  header: string | undefined,
):
  | { readonly ok: true; readonly clientId: string; readonly clientSecret: string }
  | { readonly ok: false }
  | undefined => {
  if (header === undefined) return undefined;
  const match = /^Basic\s+(\S+)$/iu.exec(header.trim());
  if (match === null) return { ok: false };
  const token = match[1]!;
  if (token.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(token)) {
    return { ok: false };
  }
  const decoded = Buffer.from(token, "base64").toString("utf8");
  const colon = decoded.indexOf(":");
  if (colon <= 0) return { ok: false };
  const clientId = decodeFormComponent(decoded.slice(0, colon));
  const clientSecret = decodeFormComponent(decoded.slice(colon + 1));
  if (!clientId || clientSecret === undefined) return { ok: false };
  return { ok: true, clientId, clientSecret };
};

export interface McpOAuthClient {
  readonly clientId: string;
  readonly name: string;
  readonly redirectUris: ReadonlyArray<string>;
  readonly peerLink: boolean;
  readonly authMethod: AuthMcpClientAuthMethod;
}

export interface McpOAuthRegisteredClient extends McpOAuthClient {
  readonly clientSecret?: string | undefined;
}

export class McpOAuthPageError extends Schema.TaggedError<McpOAuthPageError>()(
  "McpOAuthPageError",
  { description: Schema.String },
) {
  override get message(): string {
    return this.description;
  }
}

export class McpOAuthRedirectError extends Schema.TaggedError<McpOAuthRedirectError>()(
  "McpOAuthRedirectError",
  {
    error: Schema.Literals(["invalid_request", "unsupported_response_type", "invalid_target"]),
    description: Schema.String,
    redirectUri: Schema.String,
    state: Schema.optional(Schema.RedactedFromValue(Schema.String)),
  },
) {}

export interface AuthorizationRequest {
  readonly client: McpOAuthClient;
  readonly redirectUri: string;
  readonly codeChallenge: string;
  readonly state: Redacted.Redacted<string> | undefined;
  readonly resource: string;
  readonly issuer: string;
}

interface PendingCode {
  readonly clientId: string;
  readonly clientName: string;
  readonly peerLink: boolean;
  readonly redirectUri: string;
  readonly codeChallenge: string;
  readonly resource: string;
  readonly access: AuthMcpClientAccess;
  readonly approvedAtRevocationCount: number;
  readonly expiresAtMs: number;
}

export type ApprovalDecision = Exclude<AuthMcpApprovalDecision, { readonly _tag: "deny" }>;

export class McpOAuth extends Context.Service<
  McpOAuth,
  {
    readonly register: (
      input: AuthMcpClientRegistration,
    ) => Effect.Effect<McpOAuthRegisteredClient, AuthMcpRegistrationError>;
    /** Page errors must never redirect. */
    readonly validateAuthorization: (input: {
      readonly urls: McpOAuthUrls;
      readonly request: AuthMcpAuthorizationRequest;
    }) => Effect.Effect<AuthorizationRequest, McpOAuthPageError | McpOAuthRedirectError>;
    /** A browser cookie session, or a T3 Connect session from the hosted app, that may approve. */
    readonly approvingSession: (
      request: HttpServerRequest.HttpServerRequest,
      authorization: AuthorizationRequest,
    ) => Effect.Effect<
      | { readonly csrfToken: string; readonly scopes: ReadonlyArray<AuthEnvironmentScope> }
      | undefined
    >;
    readonly approve: (input: {
      readonly request: HttpServerRequest.HttpServerRequest;
      readonly authorization: AuthorizationRequest;
      readonly decision: ApprovalDecision;
    }) => Effect.Effect<string, EnvironmentAuth.ServerAuthMcpApprovalCodeError | McpOAuthPageError>;
    readonly deny: (authorization: AuthorizationRequest) => string;
    /** A managed policy's runtime-mode ceiling, shown on the approval page. */
    readonly runtimeModeCeiling:
      | { readonly organization: string; readonly maxRuntimeMode: RuntimeMode }
      | undefined;
    readonly exchangeCode: (input: {
      readonly request: HttpServerRequest.HttpServerRequest;
      readonly urls: McpOAuthUrls;
      readonly token: AuthMcpTokenRequest;
    }) => Effect.Effect<AuthMcpTokenResult, AuthMcpTokenError>;
  }
>()("t3/auth/McpOAuth") {}

const redirectWith = (
  redirectUri: string,
  params: Record<string, string | Redacted.Redacted<string> | undefined>,
) => {
  const url = new URL(redirectUri);
  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined) {
      url.searchParams.set(name, Redacted.isRedacted(value) ? Redacted.value(value) : value);
    }
  }
  return url.toString();
};

export const redirectForError = (error: McpOAuthRedirectError, issuer: string) =>
  redirectWith(error.redirectUri, {
    error: error.error,
    error_description: error.description,
    state: error.state,
    iss: issuer,
  });

const make = Effect.gen(function* () {
  const environmentAuth = yield* EnvironmentAuth.EnvironmentAuth;
  const secretStore = yield* ServerSecretStore.ServerSecretStore;
  const random = yield* SecureRandom.SecureRandom;
  const digester = yield* Digest.Digest;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const linksDisabled = managedCapabilityDenial(serverSettings.managedPolicy, "linkedEnvironments");
  const signer = yield* PayloadSigner.fromSecret(
    yield* secretStore.getOrCreateRandom(SIGNING_SECRET_NAME, 32).pipe(Effect.orDie),
  );
  const codes = yield* Ref.make<ReadonlyMap<string, PendingCode>>(new Map());

  const sign = (domain: string, payload: string) => signer.sign(`${domain}.${payload}`);

  const signClientId = Effect.fnUntraced(function* (
    name: string,
    redirectUris: ReadonlyArray<string>,
    peerLink: boolean,
    authMethod: AuthMcpClientAuthMethod,
  ) {
    const nonce =
      authMethod === "none" ? undefined : base64UrlEncode(yield* random.randomBytes(16));
    const body = base64UrlEncode(
      encodeClientIdPayload({
        v: 1,
        n: name,
        r: redirectUris,
        ...(peerLink ? { p: 1 } : {}),
        ...(authMethod === "none" ? {} : { a: authMethod }),
        ...(nonce === undefined ? {} : { i: nonce }),
      }),
    );
    const signature = yield* sign("mcp-client-id", body);
    return `${body}.${signature}`;
  });

  // Derive confidential client secrets statelessly from the signed client_id so registration stays stateless.
  const deriveClientSecret = (clientId: string) => sign("mcp-client-secret", clientId);

  const verifyClientSecret = (clientId: string, presentedSecret: string) =>
    signer.verify(`mcp-client-secret.${clientId}`, presentedSecret);

  // Untraced: only called inside the traced McpOAuth methods below.
  const parseClientId = Effect.fnUntraced(function* (
    clientId: string,
  ): Effect.fn.Return<McpOAuthClient | undefined> {
    const [body, signature, extra] = clientId.split(".");
    if (!body || !signature || extra !== undefined) return undefined;
    const verified = yield* signer.verify(`mcp-client-id.${body}`, signature);
    if (!verified) return undefined;
    const json = Option.liftThrowable(base64UrlDecodeUtf8)(body);
    if (Option.isNone(json)) return undefined;
    return Option.getOrUndefined(
      decodeClientIdPayload(json.value).pipe(
        Option.filter(
          (payload) =>
            !EnvironmentAuth.isGeminiWebMcpClient(payload.n) &&
            payload.r.every((uri) => parseRedirect(uri) !== undefined),
        ),
        Option.map((payload) => ({
          clientId,
          name: payload.n,
          redirectUris: payload.r,
          peerLink: payload.p === 1,
          authMethod: payload.a ?? "none",
        })),
      ),
    );
  });

  const pkceVerifies = (verifier: string, challenge: string) =>
    CODE_VERIFIER_PATTERN.test(verifier)
      ? digester.digest(Digest.sha256, new TextEncoder().encode(verifier)).pipe(
          Effect.orDie,
          Effect.map((digest) => timingSafeEqualBase64Url(base64UrlEncode(digest), challenge)),
        )
      : Effect.succeed(false);

  const csrfToken = (holder: string, authorization: AuthorizationRequest) =>
    sign(
      "mcp-csrf",
      JSON.stringify([
        holder,
        authorization.client.clientId,
        authorization.redirectUri,
        authorization.codeChallenge,
      ]),
    );

  const register: McpOAuth["Service"]["register"] = Effect.fn("McpOAuth.register")(
    function* (metadata) {
      const rawName = metadata.client_name?.trim() ?? "";
      const name = (rawName.length > 0 ? rawName : DEFAULT_CLIENT_NAME).slice(
        0,
        MAX_CLIENT_NAME_LENGTH,
      );
      if (EnvironmentAuth.isGeminiWebMcpClient(name)) {
        return yield* new AuthMcpRegistrationError({
          error: "invalid_client_metadata",
          error_description: "Gemini Web MCP connections are disabled.",
        });
      }
      const redirectUris = metadata.redirect_uris ?? [];
      if (redirectUris.length === 0 || redirectUris.length > MAX_REDIRECT_URIS) {
        return yield* new AuthMcpRegistrationError({
          error: "invalid_redirect_uri",
          error_description: `Register between 1 and ${MAX_REDIRECT_URIS} redirect URIs.`,
        });
      }
      if (!redirectUris.every((uri) => parseRedirect(uri) !== undefined)) {
        return yield* new AuthMcpRegistrationError({
          error: "invalid_redirect_uri",
          error_description:
            "Redirect URIs must be https, or http on localhost, 127.0.0.1 or [::1].",
        });
      }
      // Support confidential DCR clients (client_secret_post / client_secret_basic) alongside public PKCE.
      const authMethod: AuthMcpClientAuthMethod =
        metadata.token_endpoint_auth_method === "client_secret_post" ||
        metadata.token_endpoint_auth_method === "client_secret_basic"
          ? metadata.token_endpoint_auth_method
          : "none";
      const peerLink = metadata.software_id === MCP_PEER_LINK_SOFTWARE_ID;
      if (peerLink && linksDisabled !== undefined) {
        return yield* new AuthMcpRegistrationError({
          error: "invalid_client_metadata",
          error_description: linksDisabled,
        });
      }
      const clientId = yield* signClientId(name, redirectUris, peerLink, authMethod);
      if (
        redirectUris.length > MAX_UNBOUNDED_CLIENT_ID_REDIRECT_URIS &&
        clientId.length > MAX_CLIENT_ID_LENGTH
      ) {
        return yield* new AuthMcpRegistrationError({
          error: "invalid_redirect_uri",
          error_description: "Redirect URIs are too long to fit in an authorization request.",
        });
      }
      const clientSecret = authMethod === "none" ? undefined : yield* deriveClientSecret(clientId);
      return {
        clientId,
        name,
        redirectUris,
        peerLink,
        authMethod,
        ...(clientSecret === undefined ? {} : { clientSecret }),
      };
    },
  );

  const validateAuthorization: McpOAuth["Service"]["validateAuthorization"] = Effect.fn(
    "McpOAuth.validateAuthorization",
  )(function* ({ urls, request }) {
    const client = yield* parseClientId(request.client_id ?? "");
    if (client === undefined) {
      return yield* new McpOAuthPageError({
        // A local link opened on another computer reaches that computer's own server.
        description: LOOPBACK_HOSTNAMES.has(new URL(urls.issuer).hostname)
          ? "This T3 Code server doesn't recognize the app. If your agent runs on another computer, open this link on that computer."
          : "This sign-in link names an unknown app. Start the sign-in again from it.",
      });
    }
    if (client.peerLink && linksDisabled !== undefined) {
      return yield* new McpOAuthPageError({ description: linksDisabled });
    }
    const redirectUri = request.redirect_uri;
    if (
      redirectUri === undefined ||
      !client.redirectUris.some((registered) => redirectMatches(registered, redirectUri))
    ) {
      return yield* new McpOAuthPageError({
        description: "This sign-in link sends you to an address the app did not register.",
      });
    }
    const state = request.state;
    const fail = (error: McpOAuthRedirectError["error"], description: string) =>
      new McpOAuthRedirectError({
        error,
        description,
        redirectUri,
        ...(state === undefined ? {} : { state }),
      });
    if (request.response_type !== "code") {
      return yield* fail("unsupported_response_type", "Only response_type=code is supported.");
    }
    const codeChallenge = request.code_challenge;
    if (
      request.code_challenge_method !== "S256" ||
      codeChallenge === undefined ||
      !CODE_CHALLENGE_PATTERN.test(codeChallenge)
    ) {
      return yield* fail("invalid_request", "PKCE with code_challenge_method=S256 is required.");
    }
    if (!sameResource(urls, request.resource)) {
      return yield* fail("invalid_target", `This server only issues tokens for ${urls.resource}.`);
    }
    return {
      client,
      redirectUri,
      codeChallenge,
      state,
      resource: urls.resource,
      issuer: urls.issuer,
    } satisfies AuthorizationRequest;
  });

  const approvingSession: McpOAuth["Service"]["approvingSession"] = (request, authorization) =>
    environmentAuth.authenticateHttpRequest(request).pipe(
      Effect.flatMap((session) =>
        // Approving manages access, and a session may only hand out scopes it holds.
        session.scopes.includes(AuthAccessWriteScope) &&
        session.scopes.includes(AuthOrchestrationReadScope)
          ? // The hosted app may get a fresh credential per call, all bound to one browser key.
            csrfToken(
              session.proofKeyThumbprint === undefined
                ? session.sessionId
                : `dpop:${session.proofKeyThumbprint}`,
              authorization,
            ).pipe(Effect.map((token) => ({ csrfToken: token, scopes: session.scopes })))
          : Effect.undefined,
      ),
      Effect.orElseSucceed(() => undefined),
    );

  const mintCode = Effect.fn("McpOAuth.mintCode")(function* (
    authorization: AuthorizationRequest,
    access: AuthMcpClientAccess,
    approvedAtRevocationCount: number,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const code = Buffer.from(yield* random.randomBytes(32)).toString("base64url");
    yield* Ref.update(codes, (current) => {
      const next = new Map(Array.from(current).filter(([, pending]) => pending.expiresAtMs > now));
      next.set(code, {
        clientId: authorization.client.clientId,
        clientName: authorization.client.name,
        peerLink: authorization.client.peerLink,
        redirectUri: authorization.redirectUri,
        codeChallenge: authorization.codeChallenge,
        resource: authorization.resource,
        access,
        approvedAtRevocationCount,
        expiresAtMs: now + AUTHORIZATION_CODE_TTL_MS,
      });
      return next;
    });
    return code;
  });

  const approve: McpOAuth["Service"]["approve"] = Effect.fn("McpOAuth.approve")(function* (input) {
    if (input.authorization.client.peerLink && linksDisabled !== undefined) {
      return yield* new McpOAuthPageError({ description: linksDisabled });
    }
    const { decision } = input;
    const managed = serverSettings.managedPolicy;
    const maxMode = managed?.limits?.maxRuntimeMode;
    // Check before consuming a pairing code so a ceiling denial never wastes a one-time credential.
    if (
      managed !== undefined &&
      maxMode !== undefined &&
      !isMcpClientAccessAllowed(decision.access, maxMode)
    ) {
      return yield* new McpOAuthPageError({
        description: managedRuntimeModeCeilingMessage(managed.organization, maxMode),
      });
    }
    // Read before the approver is checked: "revoke all others" then ends this sign-in whether
    // it lands before the check or after the code is handed out.
    const approvedAtRevocationCount = yield* environmentAuth.otherSessionRevocationCount;
    let access = decision.access;
    if (decision._tag === "pairing-code") {
      // An approval code is for one app's sign-in, never for linking another environment.
      if (input.authorization.client.peerLink && parseMcpApprovalCode(decision.code)) {
        return yield* new McpOAuthPageError({
          description: "Linking needs a plain pairing code, not an app approval code.",
        });
      }
      access = yield* environmentAuth
        .consumeMcpApprovalCode(decision.code, decision.access, input.authorization.client.peerLink)
        .pipe(
          Effect.catchIf(EnvironmentAuth.isServerAuthInternalError, (cause) =>
            Effect.logError("MCP approval code check failed.", { cause }).pipe(
              Effect.andThen(
                Effect.fail(
                  new McpOAuthPageError({
                    description: "The code could not be checked. Try again.",
                  }),
                ),
              ),
            ),
          ),
        );
      if (
        managed !== undefined &&
        maxMode !== undefined &&
        !isMcpClientAccessAllowed(access, maxMode)
      ) {
        return yield* new McpOAuthPageError({
          description: managedRuntimeModeCeilingMessage(managed.organization, maxMode),
        });
      }
    } else {
      const session = yield* approvingSession(input.request, input.authorization);
      if (
        session === undefined ||
        !timingSafeEqualBase64Url(decision.csrfToken, session.csrfToken) ||
        !mcpClientScopes(decision.access).every((scope) => session.scopes.includes(scope))
      ) {
        return yield* new McpOAuthPageError({
          description: "Your session cannot approve this request. Enter a pairing code instead.",
        });
      }
    }
    const code = yield* mintCode(input.authorization, access, approvedAtRevocationCount);
    yield* Effect.logInfo("Approved an MCP client sign-in.", {
      client: input.authorization.client.name,
      access,
      method: decision._tag,
    });
    return redirectWith(input.authorization.redirectUri, {
      code,
      state: input.authorization.state,
      iss: input.authorization.issuer,
    });
  });

  const deny: McpOAuth["Service"]["deny"] = (authorization) =>
    redirectWith(authorization.redirectUri, {
      error: "access_denied",
      state: authorization.state,
      iss: authorization.issuer,
    });

  const exchangeCode: McpOAuth["Service"]["exchangeCode"] = Effect.fn("McpOAuth.exchangeCode")(
    function* ({ request, urls, token }) {
      const fail = (error: AuthMcpTokenError["error"], description: string) =>
        new AuthMcpTokenError({ error, error_description: description });
      if (token.grant_type !== "authorization_code") {
        return yield* fail("unsupported_grant_type", "Only authorization_code is supported.");
      }
      const basic = parseBasicClientCredentials(request.headers.authorization);
      if (basic !== undefined && !basic.ok) {
        return yield* fail("invalid_client", "The client credentials are invalid.");
      }
      const bodySecret = token.client_secret && Redacted.value(token.client_secret);
      if (basic !== undefined && bodySecret !== undefined) {
        return yield* fail("invalid_client", "Use a single client authentication method.");
      }
      if (
        basic !== undefined &&
        token.client_id !== undefined &&
        basic.clientId !== token.client_id
      ) {
        return yield* fail("invalid_client", "Client credentials do not match client_id.");
      }
      const { redirect_uri: redirectUri } = token;
      const clientId = basic?.clientId ?? token.client_id;
      const code = token.code && Redacted.value(token.code);
      const verifier = token.code_verifier && Redacted.value(token.code_verifier);
      if (!code || !redirectUri || !clientId || !verifier) {
        return yield* fail(
          "invalid_request",
          "code, redirect_uri, client_id and code_verifier are required.",
        );
      }
      const client = yield* parseClientId(clientId);
      if (client === undefined) {
        return yield* fail("invalid_client", "The client is unknown.");
      }
      if (client.authMethod === "client_secret_basic") {
        if (
          basic === undefined ||
          !(yield* verifyClientSecret(client.clientId, basic.clientSecret))
        ) {
          return yield* fail("invalid_client", "Client authentication failed.");
        }
      } else if (client.authMethod === "client_secret_post") {
        if (
          basic !== undefined ||
          !bodySecret ||
          !(yield* verifyClientSecret(client.clientId, bodySecret))
        ) {
          return yield* fail("invalid_client", "Client authentication failed.");
        }
      } else if (basic !== undefined) {
        return yield* fail("invalid_client", "Client authentication failed.");
      }
      // A presented code is spent even when a later check fails (RFC 6749 §4.1.2).
      const pending = yield* Ref.modify(codes, (current) => {
        const found = current.get(code);
        if (found === undefined) return [undefined, current] as const;
        const next = new Map(current);
        next.delete(code);
        return [found, next] as const;
      });
      const now = yield* Clock.currentTimeMillis;
      if (
        pending === undefined ||
        pending.expiresAtMs <= now ||
        pending.clientId !== clientId ||
        pending.redirectUri !== redirectUri ||
        pending.resource !== urls.resource ||
        !sameResource(urls, token.resource) ||
        !(yield* pkceVerifies(verifier, pending.codeChallenge)) ||
        (pending.peerLink && linksDisabled !== undefined)
      ) {
        return yield* fail("invalid_grant", "The authorization code is invalid or expired.");
      }
      const issued = yield* environmentAuth
        .issueMcpClientSession({
          label: pending.clientName,
          access: pending.access,
          peerLink: pending.peerLink,
          peerMembership: pending.peerLink ? relayPeerMembershipOf(request) : undefined,
          client: deriveAuthClientMetadata({ request }),
          approvedAtRevocationCount: pending.approvedAtRevocationCount,
        })
        .pipe(
          Effect.catch((cause) =>
            cause._tag === "ServerAuthInvalidCredentialError"
              ? Effect.fail(fail("invalid_grant", "The authorization code is invalid or expired."))
              : Effect.logError("Could not issue an MCP client session.", { cause }).pipe(
                  Effect.andThen(
                    Effect.fail(fail("invalid_grant", "The session could not be issued.")),
                  ),
                ),
          ),
        );
      return {
        access_token: issued.token,
        token_type: "Bearer",
        expires_in: Math.max(0, Math.floor((issued.expiresAt.epochMilliseconds - now) / 1000)),
        scope: encodeOAuthScope(mcpClientScopes(pending.access)),
      };
    },
  );

  const managedPolicy = serverSettings.managedPolicy;
  const maxRuntimeMode = managedPolicy?.limits?.maxRuntimeMode;
  return McpOAuth.of({
    runtimeModeCeiling:
      managedPolicy === undefined || maxRuntimeMode === undefined
        ? undefined
        : { organization: managedPolicy.organization, maxRuntimeMode },
    register,
    validateAuthorization,
    approvingSession,
    approve,
    deny,
    exchangeCode,
  });
});

export const layer = Layer.effect(McpOAuth, make);

export const layerMcpClientAuthenticator = Layer.effect(
  McpHttpServer.McpClientAuthenticator,
  Effect.gen(function* () {
    const environmentAuth = yield* EnvironmentAuth.EnvironmentAuth;
    const environment = yield* ServerEnvironment.ServerEnvironment;
    const environmentId = yield* environment.getEnvironmentId;
    // Outside MCP clients get hosted-app thread links only when a hosted app is configured.
    const hostedAppUrl = yield* optionalHostedAppUrlConfig.pipe(
      Effect.map(Option.getOrUndefined),
      Effect.catch((cause) =>
        Effect.logWarning("Hosted app URL is invalid; outside MCP clients get t3-thread links", {
          cause,
        }).pipe(Effect.as(undefined)),
      ),
    );
    return McpHttpServer.McpClientAuthenticator.of({
      authenticate: Effect.fn("McpHttpServer.McpClientAuthenticator.authenticate")(
        function (request) {
          return environmentAuth.authenticateMcpClient(request).pipe(
            Effect.zipWith(
              Clock.currentTimeMillis,
              (client, issuedAt): McpInvocationContext.McpInvocationScope => ({
                environmentId,
                requestNamespace: `client:${client.sessionId}`,
                thread: undefined,
                client: {
                  sessionId: client.sessionId,
                  label: client.label,
                  access: client.access,
                  linked: client.peerLink,
                  linkExpiresAt: client.linkExpiresAt,
                  ...(client.peerLink ? {} : { hostedAppUrl }),
                },
                capabilities: new Set<McpInvocationContext.McpCapability>([
                  "orchestration",
                  "worktree",
                  "pull-requests",
                ]),
                issuedAt,
              }),
            ),
            Effect.catch((error) =>
              EnvironmentAuth.isServerAuthCredentialError(error)
                ? Effect.undefined
                : Effect.logWarning("MCP client authentication failed.", {
                    reason: error._tag,
                  }).pipe(Effect.as("unavailable" as const)),
            ),
          );
        },
      ),
    });
  }),
);
