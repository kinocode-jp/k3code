import type { EnvironmentCloudLinkStateResult } from "@t3tools/contracts";
import {
  allowedMcpClientAccess,
  AuthMcpApprovalError,
  AuthMcpAuthorizationRequest,
  AuthMcpClientAccess,
  AuthMcpClientRegistration,
  AuthMcpRegistrationError,
  EnvironmentHttpApi,
  EnvironmentMcpOAuthTransportPolicy,
  mcpClientScopes,
  parseMcpApprovalCode,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import * as HttpEffect from "effect/http/HttpEffect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import * as CloudLink from "../cloud/CloudLink.ts";
import { optionalHostedAppUrlConfig } from "../cloud/publicConfig.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as EnvironmentAuth from "./EnvironmentAuth.ts";
import * as McpOAuth from "./McpOAuth.ts";
import {
  negotiateMcpHtmlLocale,
  renderErrorPage,
  renderMcpIngressConsentPage,
} from "./mcpOAuthHtml.ts";
import {
  classifyRequestTransport,
  relayMcpIngressBaseUrl,
  transportAllowedByPolicy,
} from "./transportSecurity.ts";

const APPROVAL_PAGE_PATH = "/connect-agent";
const MCP_CONSENT_PAGE_PATH = "/oauth/mcp/consent";
const HOSTED_APPROVAL_PATH = "/approve-agent";
const decodeClientAccess = Schema.decodeUnknownOption(AuthMcpClientAccess);

const PAGE_HEADERS = {
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
  "x-frame-options": "DENY",
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  vary: "accept-language",
};

// OAuth responses contain credentials and must not be cached.
const noStore = HttpEffect.appendPreResponseHandler((_request, response) =>
  Effect.succeed(
    HttpServerResponse.setHeaders(response, { "cache-control": "no-store", pragma: "no-cache" }),
  ),
);

const requestUrls = Effect.map(HttpServerRequest.HttpServerRequest, McpOAuth.requestUrls);
const decodeAuthorizationRequest = Schema.decodeEffect(AuthMcpAuthorizationRequest);
// Decoded by the handler so malformed metadata gets the RFC 7591 error, not HttpApi's empty 400.
const decodeClientRegistration = Schema.decodeUnknownEffect(
  Schema.fromJsonString(AuthMcpClientRegistration),
);

/**
 * An unverified client or redirect is reported, never redirected; any other problem goes back to
 * the agent through its (verified) redirect URI.
 */
const forwardedAuthorization =
  /* Request instrumentation already owns the span; keep this helper in that context. */
  Effect.fnUntraced(function* (
    oauth: McpOAuth.McpOAuth["Service"],
    request: AuthMcpAuthorizationRequest,
  ) {
    const urls = yield* requestUrls;
    return yield* oauth.validateAuthorization({ urls, request }).pipe(
      Effect.catchTags({
        McpOAuthPageError: (error) =>
          Effect.fail(new AuthMcpApprovalError({ message: error.description })),
        McpOAuthRedirectError: (error) =>
          Effect.succeed({ redirectTo: McpOAuth.redirectForError(error, urls.issuer) }),
      }),
    );
  });

export const layerTransportPolicy = Layer.effect(
  EnvironmentMcpOAuthTransportPolicy,
  Effect.gen(function* () {
    const settingsService = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
    return (httpEffect) =>
      Effect.gen(function* () {
        if (Option.isSome(settingsService)) {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const settings = yield* settingsService.value.getSettings.pipe(Effect.orDie);
          if (
            !transportAllowedByPolicy(
              classifyRequestTransport(request),
              settings.remoteTransportPolicy,
            )
          ) {
            return HttpServerResponse.jsonUnsafe(
              {
                code: "REMOTE_TRANSPORT_NOT_ALLOWED",
                message:
                  "This host only accepts remote connections over private end-to-end-encrypted transports (Tailscale or SSH). Connect over one of those, or change the policy on the host.",
              },
              { status: 403 },
            );
          }
        }
        return yield* httpEffect;
      });
  }),
);

type McpOAuthCloudLinkState = Pick<
  EnvironmentCloudLinkStateResult,
  "linked" | "linkRevoked" | "tunnelHostname"
>;

export const layerWithLinkState = <E = never>(
  readLinkState: () => Effect.Effect<McpOAuthCloudLinkState, E>,
) =>
  HttpApiBuilder.group(
    EnvironmentHttpApi,
    "mcpOAuth",
    Effect.fnUntraced(function* (handlers) {
      const oauth = yield* McpOAuth.McpOAuth;
      const allowedLevels = allowedMcpClientAccess(oauth.runtimeModeCeiling?.maxRuntimeMode);
      const defaultAccess = allowedLevels.includes("full-access")
        ? ("full-access" as const)
        : (allowedLevels.at(-1) ?? ("read-only" as const));
      const environmentAuth = yield* EnvironmentAuth.EnvironmentAuth;
      const serverEnvironment = yield* ServerEnvironment.ServerEnvironmentIdentity;
      // Without a configured hosted app (or with an invalid one) approval always stays on this
      // environment's own page.
      const hostedAppUrl = yield* optionalHostedAppUrlConfig.pipe(
        Effect.map(Option.getOrUndefined),
        Effect.orElseSucceed(() => undefined),
      );
      // T3 Connect serves this host, so the owner can approve on the hosted app by signing in there.
      const hostedApprovalUrl = (issuer: string, search: string) =>
        hostedAppUrl === undefined
          ? Effect.succeedNone
          : readLinkState().pipe(
              Effect.flatMap((state) =>
                state.linked &&
                !state.linkRevoked &&
                state.tunnelHostname === new URL(issuer).hostname
                  ? serverEnvironment.getEnvironmentId.pipe(
                      Effect.map((environmentId) => {
                        const url = new URL(HOSTED_APPROVAL_PATH, hostedAppUrl);
                        url.search = search;
                        url.searchParams.set("environment", environmentId);
                        return Option.some(url.toString());
                      }),
                    )
                  : Effect.succeedNone,
              ),
              Effect.orElseSucceed(Option.none),
            );
      const protectedResource = () =>
        requestUrls.pipe(Effect.map(McpOAuth.protectedResourceMetadata));

      return handlers
        .handle("protectedResource", protectedResource)
        .handle("mcpProtectedResource", protectedResource)
        .handle("authorizationServer", () =>
          requestUrls.pipe(Effect.map(McpOAuth.authorizationServerMetadata)),
        )
        .handleRaw("register", ({ request }) =>
          request.text.pipe(
            Effect.orDie,
            Effect.flatMap(decodeClientRegistration),
            Effect.mapError(
              (cause) =>
                new AuthMcpRegistrationError({
                  error: "invalid_client_metadata",
                  error_description: `Invalid client metadata: ${cause.message}`,
                }),
            ),
            Effect.flatMap(oauth.register),
            Effect.map((client) => ({
              client_id: client.clientId,
              ...(client.clientSecret === undefined
                ? {}
                : { client_secret: client.clientSecret, client_secret_expires_at: 0 }),
              client_name: client.name,
              redirect_uris: client.redirectUris,
              grant_types: ["authorization_code" as const],
              response_types: ["code" as const],
              token_endpoint_auth_method: client.authMethod,
            })),
            Effect.tap(() => noStore),
          ),
        )
        .handleRaw("authorize", ({ request }) =>
          Effect.gen(function* () {
            const urls = yield* requestUrls;
            const url = new URL(request.url, urls.issuer);
            const authorizationRequest = yield* decodeAuthorizationRequest(
              Object.fromEntries(url.searchParams),
            ).pipe(Effect.orDie);
            const authorization = yield* oauth
              .validateAuthorization({ urls, request: authorizationRequest })
              .pipe(Effect.result);
            const headers = { "cache-control": "no-store", "referrer-policy": "no-referrer" };
            if (Result.isSuccess(authorization)) {
              // A link needs a plain pairing code, so it stays on this environment's own page.
              const ingress = relayMcpIngressBaseUrl(request);
              const approvalPath =
                ingress !== undefined
                  ? `${new URL(ingress).pathname}${MCP_CONSENT_PAGE_PATH}`
                  : APPROVAL_PAGE_PATH;
              const hosted = authorization.success.client.peerLink
                ? Option.none()
                : ingress !== undefined
                  ? Option.none()
                  : yield* hostedApprovalUrl(urls.issuer, url.search);
              return HttpServerResponse.redirect(
                Option.getOrElse(hosted, () => `${approvalPath}${url.search}`),
                { headers },
              );
            }
            const locale = negotiateMcpHtmlLocale(request.headers["accept-language"]);
            const error = authorization.failure;
            return error._tag === "McpOAuthPageError"
              ? HttpServerResponse.text(renderErrorPage(error.description, locale), {
                  status: 400,
                  contentType: "text/html; charset=utf-8",
                  headers: PAGE_HEADERS,
                })
              : HttpServerResponse.redirect(McpOAuth.redirectForError(error, urls.issuer), {
                  headers,
                });
          }),
        )
        .handleRaw("consentPage", ({ request }) =>
          Effect.gen(function* () {
            const ingress = relayMcpIngressBaseUrl(request);
            if (ingress === undefined) {
              return HttpServerResponse.empty({
                status: 404,
                headers: { "cache-control": "no-store" },
              });
            }
            const locale = negotiateMcpHtmlLocale(request.headers["accept-language"]);
            const urls = yield* requestUrls;
            const url = new URL(request.url, urls.issuer);
            const authorizationRequest = yield* decodeAuthorizationRequest(
              Object.fromEntries(url.searchParams),
            ).pipe(Effect.orDie);
            const authorization = yield* oauth
              .validateAuthorization({ urls, request: authorizationRequest })
              .pipe(Effect.result);
            if (Result.isFailure(authorization)) {
              const error = authorization.failure;
              return error._tag === "McpOAuthPageError"
                ? HttpServerResponse.text(renderErrorPage(error.description, locale), {
                    status: 400,
                    contentType: "text/html; charset=utf-8",
                    headers: PAGE_HEADERS,
                  })
                : HttpServerResponse.redirect(McpOAuth.redirectForError(error, urls.issuer), {
                    headers: { "cache-control": "no-store", "referrer-policy": "no-referrer" },
                  });
            }
            const hiddenFields: Array<readonly [string, string]> = [];
            for (const [k, v] of url.searchParams.entries()) {
              hiddenFields.push([k, v]);
            }
            const html = renderMcpIngressConsentPage({
              actionPath: `${new URL(ingress).pathname}${MCP_CONSENT_PAGE_PATH}`,
              clientName: authorization.success.client.name,
              redirectHost: new URL(authorization.success.redirectUri).host,
              hiddenFields,
              levels: allowedLevels,
              selectedAccess: defaultAccess,
              locale,
            });
            return HttpServerResponse.text(html, {
              status: 200,
              contentType: "text/html; charset=utf-8",
              headers: PAGE_HEADERS,
            });
          }),
        )
        .handleRaw("consentSubmit", ({ request }) =>
          Effect.gen(function* () {
            const ingress = relayMcpIngressBaseUrl(request);
            if (ingress === undefined) {
              return HttpServerResponse.empty({
                status: 404,
                headers: { "cache-control": "no-store" },
              });
            }
            const locale = negotiateMcpHtmlLocale(request.headers["accept-language"]);
            const urls = yield* requestUrls;
            const bodyText = yield* request.text.pipe(Effect.orElseSucceed(() => ""));
            const form = new URLSearchParams(bodyText);
            const authEntries: Array<[string, string]> = [];
            for (const key of [
              "client_id",
              "redirect_uri",
              "code_challenge",
              "code_challenge_method",
              "response_type",
              "state",
              "resource",
            ]) {
              const value = form.get(key);
              if (value !== null) authEntries.push([key, value]);
            }
            const authorizationRequest = yield* decodeAuthorizationRequest(
              Object.fromEntries(authEntries),
            ).pipe(Effect.orDie);
            const authorization = yield* oauth
              .validateAuthorization({ urls, request: authorizationRequest })
              .pipe(Effect.result);
            const redirectHeaders = {
              "cache-control": "no-store",
              "referrer-policy": "no-referrer",
            };
            if (Result.isFailure(authorization)) {
              const error = authorization.failure;
              return error._tag === "McpOAuthPageError"
                ? HttpServerResponse.text(renderErrorPage(error.description, locale), {
                    status: 400,
                    contentType: "text/html; charset=utf-8",
                    headers: PAGE_HEADERS,
                  })
                : HttpServerResponse.redirect(McpOAuth.redirectForError(error, urls.issuer), {
                    headers: redirectHeaders,
                  });
            }
            if (form.get("decision") === "deny") {
              return HttpServerResponse.redirect(oauth.deny(authorization.success), {
                status: 303,
                headers: redirectHeaders,
              });
            }
            const accessOption = decodeClientAccess(form.get("access"));
            const selectedAccess = Option.isSome(accessOption)
              ? accessOption.value
              : ("read-only" as const);
            const code = form.get("code")?.trim() ?? "";
            if (code === "") {
              const html = renderMcpIngressConsentPage({
                actionPath: `${new URL(ingress).pathname}${MCP_CONSENT_PAGE_PATH}`,
                clientName: authorization.success.client.name,
                redirectHost: new URL(authorization.success.redirectUri).host,
                hiddenFields: authEntries,
                levels: allowedLevels,
                selectedAccess,
                errorMessage: "Enter an approval code from K3 Code.",
                locale,
              });
              return HttpServerResponse.text(html, {
                status: 400,
                contentType: "text/html; charset=utf-8",
                headers: PAGE_HEADERS,
              });
            }
            const effectiveAccess = parseMcpApprovalCode(code)?.access ?? selectedAccess;
            const approved = yield* oauth
              .approve({
                request,
                authorization: authorization.success,
                decision: { _tag: "pairing-code", access: effectiveAccess, code },
              })
              .pipe(Effect.result);
            if (Result.isFailure(approved)) {
              const html = renderMcpIngressConsentPage({
                actionPath: `${new URL(ingress).pathname}${MCP_CONSENT_PAGE_PATH}`,
                clientName: authorization.success.client.name,
                redirectHost: new URL(authorization.success.redirectUri).host,
                hiddenFields: authEntries,
                levels: allowedLevels,
                selectedAccess: allowedLevels.includes(effectiveAccess)
                  ? effectiveAccess
                  : selectedAccess,
                errorMessage: approved.failure.message,
                locale,
              });
              return HttpServerResponse.text(html, {
                status: 400,
                contentType: "text/html; charset=utf-8",
                headers: PAGE_HEADERS,
              });
            }
            return HttpServerResponse.redirect(approved.success, {
              status: 303,
              headers: redirectHeaders,
            });
          }),
        )
        .handle("approval", ({ payload, request }) =>
          Effect.gen(function* () {
            const resolved = yield* forwardedAuthorization(oauth, payload);
            if ("redirectTo" in resolved) return resolved;
            const urls = yield* requestUrls;
            const session = yield* oauth.approvingSession(request, resolved);
            yield* noStore;
            return {
              clientName: resolved.client.name,
              redirectHost: new URL(resolved.redirectUri).host,
              environmentHost: new URL(urls.issuer).host,
              ...(oauth.runtimeModeCeiling === undefined
                ? {}
                : { runtimeModeCeiling: oauth.runtimeModeCeiling }),
              ...(session === undefined
                ? {}
                : {
                    csrfToken: session.csrfToken,
                    oneClickAccess: AuthMcpClientAccess.literals.filter((access) =>
                      mcpClientScopes(access).every((scope) => session.scopes.includes(scope)),
                    ),
                  }),
            };
          }),
        )
        .handle("decision", ({ payload, request }) =>
          Effect.gen(function* () {
            const resolved = yield* forwardedAuthorization(oauth, payload.authorization);
            if ("redirectTo" in resolved) return resolved;
            yield* noStore;
            const { decision } = payload;
            if (decision._tag === "deny") return { redirectTo: oauth.deny(resolved) };
            return yield* oauth.approve({ request, authorization: resolved, decision }).pipe(
              Effect.map((redirectTo) => ({ redirectTo })),
              Effect.mapError((error) => new AuthMcpApprovalError({ message: error.message })),
            );
          }),
        )
        .handle("token", ({ payload, request }) =>
          Effect.gen(function* () {
            yield* noStore;
            return yield* oauth.exchangeCode({ request, urls: yield* requestUrls, token: payload });
          }),
        )
        .handle("revoke", ({ payload }) =>
          Effect.gen(function* () {
            yield* noStore;
            // RFC 7009 §2.2: an unknown or already revoked token gets the same 200 as a revoked one.
            if (payload.token === undefined) return;
            yield* environmentAuth
              .revokeMcpClientToken(Redacted.value(payload.token))
              .pipe(Effect.orDie);
          }),
        );
    }),
  );

export const layer = Layer.unwrap(
  Effect.map(CloudLink.CloudLink, (cloudLink) => layerWithLinkState(cloudLink.linkState)),
);
