// oxlint-disable-next-line effecttsgo/node-builtin-import -- PKCE の検証値と SHA-256 チャレンジを base64url で生成する。
import * as NodeCrypto from "node:crypto";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- OAuth の応答を受ける間だけローカルの空きポートを確保する。
import * as NodeHttp from "node:http";
import { GoogleWorkspaceService, type GoogleUsageRequest } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { ServerConfig } from "../config.ts";
import { ServerSecretStore } from "../auth/ServerSecretStore.ts";
import { ExternalLauncher } from "../process/externalLauncher.ts";
import { GOOGLE_OAUTH_HTML_HEADERS, renderGoogleOAuthHtml } from "./googleOAuthHtml.ts";
import {
  failed,
  googleJson,
  scopes,
  serviceFor,
  workspaceApi,
  WorkspaceFailure,
} from "./googleWorkspaceApi.ts";

const Client = Schema.Struct({
  installed: Schema.Struct({
    client_id: Schema.NonEmptyString,
    client_secret: Schema.NonEmptyString,
  }),
});
const Accounts = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    email: Schema.String,
    services: Schema.Array(GoogleWorkspaceService),
    refresh: Schema.NonEmptyString,
    agent: Schema.Boolean,
  }),
);
const secret = "google-workspace-accounts";
const lock = Semaphore.makeUnsafe(1);
const isFailure = Schema.is(WorkspaceFailure);
const failure = (cause: unknown) =>
  ({ kind: "error", reason: isFailure(cause) ? cause.reason : "failed" }) as const;
const scopeFor = (service: GoogleWorkspaceService) =>
  "https://www.googleapis.com/auth/" + scopes[service];
const random = () => NodeCrypto.randomBytes(32).toString("base64url");
const token = async (
  client: (typeof Client.Type)["installed"],
  params: Record<string, string>,
  signal: AbortSignal,
) => {
  const data = await googleJson(
    "https://oauth2.googleapis.com/token",
    { method: "POST", body: new URLSearchParams({ ...client, ...params }) },
    signal,
  );
  if (typeof data.access_token !== "string") throw failed("auth");
  return { refresh_token: data.refresh_token, scope: data.scope, access_token: data.access_token };
};
async function callback() {
  const state = random();
  const verifier = random();
  const code = Promise.withResolvers<string>();
  const server = NodeHttp.createServer((req, res) => {
    const url = URL.parse(req.url ?? "/", "http://127.0.0.1");
    if (
      req.method !== "GET" ||
      !url ||
      url.pathname !== "/" ||
      url.searchParams.get("state") !== state
    ) {
      res.writeHead(404).end();
      return;
    }
    const authCode = url.searchParams.get("code") ?? "";
    const declined = url.searchParams.has("error") || !authCode;
    res
      .writeHead(declined ? 400 : 200, GOOGLE_OAUTH_HTML_HEADERS)
      .end(
        renderGoogleOAuthHtml(declined ? "declined" : "success", req.headers["accept-language"]),
      );
    code.resolve(declined ? "" : authCode);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw failed("failed");
  }
  return {
    state,
    verifier,
    redirect_uri: "http://127.0.0.1:" + address.port + "/",
    code: code.promise,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}
const decodeAccounts = Schema.decodeEffect(Schema.fromJsonString(Accounts));
const decodeClient = Schema.decodeEffect(Schema.fromJsonString(Client));
const readAccounts = Effect.gen(function* () {
  const store = yield* ServerSecretStore;
  const raw = yield* store.get(secret);
  return Option.isNone(raw) ? [] : yield* decodeAccounts(new TextDecoder().decode(raw.value));
});
declare const __K3CODE_GOOGLE_DESKTOP_CLIENT__: string | undefined;
const bundledClient =
  typeof __K3CODE_GOOGLE_DESKTOP_CLIENT__ === "string" ? __K3CODE_GOOGLE_DESKTOP_CLIENT__ : "";
export const readClient = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig;
  const file = path.join(config.secretsDir, "google-oauth.json");
  if (yield* fs.exists(file)) {
    const custom = yield* fs.readFileString(file).pipe(Effect.flatMap(decodeClient), Effect.option);
    if (Option.isSome(custom)) return custom.value.installed;
  }
  return (yield* decodeClient(bundledClient)).installed;
}).pipe(Effect.option);

type Input = Extract<
  GoogleUsageRequest,
  { action: "accounts" | "connectWorkspace" | "forgetWorkspace" | "workspace" }
>;
export const workspace = Effect.fn("GoogleWorkspace.run")(
  function* (input: Input, agent = false) {
    const client = yield* readClient;
    const store = yield* ServerSecretStore;
    const accounts = yield* readAccounts;
    const summary = (list: typeof Accounts.Type) =>
      ({
        kind: "accounts",
        configured: Option.isSome(client),
        accounts: list
          .filter((a) => !agent || a.agent)
          .map(({ id, email, services, agent }) => ({ id, email, services, agent })),
      }) as const;
    const save = (list: typeof Accounts.Type) =>
      store
        .set(secret, new TextEncoder().encode(JSON.stringify(list)))
        .pipe(Effect.as(summary(list)));
    if (input.action === "accounts") return summary(accounts);
    if (agent && input.action !== "workspace")
      return { kind: "error", reason: "permission" } as const;
    if (input.action === "forgetWorkspace")
      return yield* save(accounts.filter((a) => a.id !== input.account));
    if (Option.isNone(client)) return { kind: "error", reason: "missing" } as const;
    const credentials = client.value;
    if (input.action === "workspace") {
      const account = accounts.find((a) => a.id === input.account);
      if (
        !account ||
        (agent && !account.agent) ||
        !account.services.includes(serviceFor(input.operation))
      )
        return { kind: "error", reason: "permission" } as const;
      return yield* Effect.tryPromise({
        try: async (signal) => {
          const result = await token(
            credentials,
            { grant_type: "refresh_token", refresh_token: account.refresh },
            signal,
          );
          return workspaceApi(result.access_token, input.operation, signal);
        },
        catch: (cause) => (isFailure(cause) ? cause : failed("failed")),
      });
    }
    const launcher = yield* ExternalLauncher;
    return yield* Effect.acquireUseRelease(
      Effect.tryPromise({ try: callback, catch: () => failed("failed") }),
      (flow) =>
        Effect.gen(function* () {
          const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
          url.search = new URLSearchParams({
            client_id: credentials.client_id,
            redirect_uri: flow.redirect_uri,
            response_type: "code",
            scope: ["openid", "email", ...input.services.map(scopeFor)].join(" "),
            access_type: "offline",
            prompt: "consent select_account",
            state: flow.state,
            code_challenge: NodeCrypto.createHash("sha256")
              .update(flow.verifier)
              .digest("base64url"),
            code_challenge_method: "S256",
            ...(input.email ? { login_hint: input.email } : {}),
          }).toString();
          yield* launcher.launchBrowser(url.href);
          const code = yield* Effect.promise(() => flow.code).pipe(Effect.timeout("150 seconds"));
          if (!code) return { kind: "error", reason: "auth" } as const;
          const account = yield* Effect.tryPromise({
            try: async (signal) => {
              const grant = await token(
                credentials,
                {
                  grant_type: "authorization_code",
                  redirect_uri: flow.redirect_uri,
                  code_verifier: flow.verifier,
                  code,
                },
                signal,
              );
              const user = await googleJson(
                "https://openidconnect.googleapis.com/v1/userinfo",
                { headers: { Authorization: "Bearer " + grant.access_token } },
                signal,
              );
              if (
                typeof user.sub !== "string" ||
                !/^\d{1,64}$/.test(user.sub) ||
                typeof user.email !== "string" ||
                user.email_verified !== true ||
                typeof grant.refresh_token !== "string" ||
                !grant.refresh_token ||
                typeof grant.scope !== "string" ||
                (input.email && input.email.toLowerCase() !== user.email.toLowerCase())
              )
                throw failed("auth");
              const granted = new Set(grant.scope.split(" "));
              const services = input.services.filter((s) => granted.has(scopeFor(s)));
              if (!services.length) throw failed("permission");
              return {
                id: user.sub,
                email: user.email,
                services,
                refresh: grant.refresh_token,
                agent: input.agent,
              };
            },
            catch: (cause) => (isFailure(cause) ? cause : failed("failed")),
          });
          return yield* save([account, ...accounts.filter((a) => a.id !== account.id)]);
        }),
      (flow) => Effect.sync(flow.close),
    );
  },
  Effect.catch((cause) => Effect.succeed(failure(cause))),
  lock.withPermits(1),
);
