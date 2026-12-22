// oxlint-disable-next-line effecttsgo/node-builtin-import -- a short-lived loopback listener for the OAuth return, like the relay's own server.
import * as NodeHttp from "node:http";

import {
  K3RelayDirectory,
  K3RelayAccountError,
  DEFAULT_K3_RELAY_URL,
  ProviderInstanceId,
  ProviderDriverKind,
  isManagedDriverAllowed,
  k3RelaySessionProvider,
  type K3RelayAccountFailure,
  type K3RelayAccountPendingDevice,
  type K3RelayAccountProvider,
  type K3RelayAccountSignInInput,
  type K3RelayAccountState,
  type K3RelayKinocodeUsageResult,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { HttpClient, HttpClientRequest } from "effect/http";

import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { timingSafeEqualBase64Url } from "../../auth/utils.ts";
import {
  ACCOUNT_LOOPBACK_PATH,
  type ApprovalPolicy,
  type HostAccountBinding,
  accountCodeSigningInput,
  accountRequestSigningInput,
  approvalRequired,
  decodeBase64url,
  defaultApprovalPolicy,
  disableApproval,
  encodeBase64url,
  pkceChallenge,
  readAccountSessionToken,
  relayHostId,
} from "@t3tools/shared/relay";

import * as ServerE2eeIdentity from "../../auth/ServerE2eeIdentity.ts";
import * as ServerConfig from "../../config.ts";
import * as ManagedLimits from "../../policy/managedLimits.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import * as ServerSettingsService from "../../serverSettings.ts";
import {
  type RelayAccountFile,
  type WellKnownRelayAccountInfo,
  decodeRelayAccountFile,
  encodeRelayAccountFile,
  fetchWellKnownRelayAccountInfo,
  signedHostBody,
  stepRelayHostEnrollment,
} from "./hostEnrollment.ts";
import {
  isRegistered,
  recordRegistration,
  registerHost,
  relayEndpoints,
  signWithHostSeed,
} from "./hostRegistration.ts";
import { relayStateDirectory } from "./RelayDeviceLedger.ts";

/**
 * This host's account at the K3 relay (spec §20.4). The provider answers a loopback listener on
 * this machine only (RFC 8252), so a sign-in link someone else started cannot add their host to
 * your account. Device tickets are checked against the account key learned here.
 */

const SIGN_IN_TIMEOUT = "10 minutes";
const MAX_RESPONSE_BYTES = 64 * 1024;

const relayFailure = (failure: K3RelayAccountFailure) => new K3RelayAccountError({ failure });

const ApprovalFile = Schema.Struct({
  version: Schema.Literals([1, 2]),
  requireApproval: Schema.Boolean,
  optOutAt: Schema.NullOr(Schema.Number),
  kinocodeAccountId: Schema.optionalKey(Schema.String),
});
const decodeApprovalFile = Schema.decodeUnknownOption(Schema.fromJsonString(ApprovalFile));
const encodeApprovalFile = Schema.encodeSync(Schema.fromJsonString(ApprovalFile));

const toPolicy = (
  file: typeof ApprovalFile.Type | null,
  account: RelayAccountFile | null,
): ApprovalPolicy =>
  file === null ||
  file.requireApproval ||
  file.optOutAt === null ||
  (file.version === 2 &&
    (account?.provider !== "kinocode" ||
      account.relayUrl !== DEFAULT_K3_RELAY_URL.replace(/^wss:/u, "https:") ||
      account.accountId !== file.kinocodeAccountId ||
      account.signedInAt !== file.optOutAt))
    ? defaultApprovalPolicy
    : disableApproval(file.optOutAt);

type RelayAccountInfo = WellKnownRelayAccountInfo;

interface HostSession {
  readonly relayUrl: string;
  readonly token: string;
  readonly expiresAt: number;
}

const random64 = (bytes: number) =>
  Effect.map(SecureRandom.SecureRandom, (random) => random.randomBytes(bytes)).pipe(
    Effect.flatten,
    Effect.map((value) => encodeBase64url(Uint8Array.from(value))),
  );

// この時点ではまだホスト登録が完了していないため、結果はアプリ側で確認する。
function signInPage(language: string | undefined, received: boolean) {
  const locale = language?.toLowerCase().match(/^(ja|zh|en)\b/u)?.[1] ?? "ja";
  const heading =
    locale === "zh"
      ? received
        ? "已收到认证响应"
        : "登录未完成"
      : locale === "en"
        ? received
          ? "Response received"
          : "Sign-in did not finish"
        : received
          ? "認証の応答を受け取りました"
          : "ログインが完了しませんでした";
  const message =
    locale === "zh"
      ? received
        ? "请关闭此标签页，返回 K3 Code 查看登录结果。"
        : "请返回 K3 Code 重试。"
      : locale === "en"
        ? received
          ? "Close this tab and check your sign-in status in K3 Code."
          : "Return to K3 Code and try again."
        : received
          ? "このタブを閉じ、K3 Code でログイン結果を確認してください。"
          : "K3 Code に戻ってもう一度お試しください。";
  const hint =
    locale === "zh"
      ? "您可以安全关闭此窗口"
      : locale === "en"
        ? "You can safely close this tab"
        : "このタブは閉じて問題ありません";
  const icon = received
    ? `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>`
    : `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>`;
  const accent = received ? "var(--ok)" : "var(--warn)";
  const accentBg = received ? "var(--ok-bg)" : "var(--warn-bg)";
  const brand = locale === "ja" ? "K3コネクト" : "K3 Connect";
  return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${brand}</title>
<style>
  :root{color-scheme:light dark;--bg:#f6f7f9;--card:#ffffff;--border:rgba(15,23,42,.1);--fg:#0f172a;--muted:#475569;--subtle:#64748b;--pill-bg:rgba(15,23,42,.05);--ok:#059669;--ok-bg:rgba(5,150,105,.12);--warn:#d97706;--warn-bg:rgba(217,119,6,.12);--shadow:0 20px 45px -24px rgba(15,23,42,.22)}
  @media (prefers-color-scheme:dark){:root{--bg:#0b0d12;--card:#131720;--border:rgba(255,255,255,.1);--fg:#f8fafc;--muted:#cbd5e1;--subtle:#94a3b8;--pill-bg:rgba(255,255,255,.07);--ok:#34d399;--ok-bg:rgba(52,211,153,.14);--warn:#fbbf24;--warn-bg:rgba(251,191,36,.14);--shadow:0 24px 56px -24px rgba(0,0,0,.7)}}
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:radial-gradient(circle at top,rgba(59,130,246,.08),transparent 48%),var(--bg);color:var(--fg);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Hiragino Sans","Noto Sans JP",sans-serif;-webkit-font-smoothing:antialiased}
  main{width:100%;max-width:420px;background:var(--card);border:1px solid var(--border);border-radius:20px;padding:32px 28px;box-shadow:var(--shadow);text-align:center}
  .brand{display:inline-flex;align-items:center;gap:6px;padding:5px 12px;border-radius:999px;background:var(--pill-bg);color:var(--muted);font-size:12px;font-weight:600;letter-spacing:.02em}
  .badge{width:52px;height:52px;margin:20px auto 18px;border-radius:16px;display:grid;place-items:center;background:${accentBg};color:${accent}}
  h1{margin:0;font-size:20px;line-height:1.4;font-weight:700;letter-spacing:-.01em}
  p{margin:10px 0 0;color:var(--muted);font-size:14px;line-height:1.7}
  .hint{margin-top:22px;padding-top:16px;border-top:1px solid var(--border);color:var(--subtle);font-size:12px}
</style>
</head>
<body>
  <main>
    <div class="brand">${brand}</div>
    <div class="badge">${icon}</div>
    <h1>${heading}</h1>
    <p>${message}</p>
    <div class="hint">${hint}</div>
  </main>
</body>
</html>`;
}

const isAllowedAuthorizeUrl = (raw: string): boolean => {
  try {
    const parsed = new URL(raw);
    if (parsed.username || parsed.password) return false;
    if (parsed.protocol === "https:") return true;
    return (
      parsed.protocol === "http:" &&
      (parsed.hostname === "127.0.0.1" ||
        parsed.hostname === "localhost" ||
        parsed.hostname === "[::1]")
    );
  } catch {
    return false;
  }
};

/**
 * A listener on 127.0.0.1 with a port the OS picks, answering one path once. It hands back the
 * query of the first request whose `state` matches, and closes with the scope.
 */
const loopbackListener = Effect.fn("RelayAccount.loopbackListener")(function* (appState: string) {
  const received = yield* Deferred.make<URLSearchParams>();
  const server = yield* Effect.acquireRelease(
    Effect.callback<NodeHttp.Server, K3RelayAccountError>((resume) => {
      const instance = NodeHttp.createServer((req, res) => {
        let url: URL;
        try {
          url = new URL(req.url ?? "/", "http://127.0.0.1");
        } catch {
          res.writeHead(400, {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store",
            "referrer-policy": "no-referrer",
          });
          res.end(signInPage(req.headers["accept-language"], false));
          return;
        }
        const done = url.pathname === ACCOUNT_LOOPBACK_PATH && req.method === "GET";
        const stateParam = url.searchParams.get("state");
        const matches =
          done && stateParam !== null && timingSafeEqualBase64Url(stateParam, appState);
        res.writeHead(matches ? 200 : 400, {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "referrer-policy": "no-referrer",
        });
        res.end(
          signInPage(
            req.headers["accept-language"],
            matches && !url.searchParams.has("error") && !!url.searchParams.get("code"),
          ),
        );
        if (matches) Deferred.doneUnsafe(received, Exit.succeed(url.searchParams));
      });
      instance.on("error", () => resume(Effect.fail(relayFailure("internal"))));
      instance.listen(0, "127.0.0.1", () => resume(Effect.succeed(instance)));
    }),
    (instance) =>
      Effect.sync(() => {
        instance.closeAllConnections();
        instance.close();
      }),
  );
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return { received, redirect: `http://127.0.0.1:${port}${ACCOUNT_LOOPBACK_PATH}` };
});

export function accountForSession(
  state: K3RelayAccountState,
  localAdmin: boolean,
): K3RelayAccountState {
  if (localAdmin) return state;
  const { desktopCode: _code, directory: _directory, ...visible } = state;
  return visible;
}

export class RelayAccount extends Context.Service<
  RelayAccount,
  {
    readonly state: Effect.Effect<K3RelayAccountState>;
    readonly changes: Stream.Stream<K3RelayAccountState>;
    /** Starts a sign-in and returns the provider's URL, to open on this machine. */
    readonly signIn: (
      provider: K3RelayAccountProvider,
      setupApi?: boolean,
      allowAccountDevices?: boolean,
      desktop?: K3RelayAccountSignInInput["desktop"],
    ) => Effect.Effect<{ readonly authorizeUrl: string }, K3RelayAccountError>;
    /** Leaves the account here; devices coming through it are refused from now on. */
    readonly signOut: Effect.Effect<void, K3RelayAccountError>;
    readonly setApproval: (input: {
      readonly requireApproval: boolean;
      readonly acknowledgedRisk: boolean;
    }) => Effect.Effect<K3RelayAccountState, K3RelayAccountError>;
    readonly getKinocodeUsage: Effect.Effect<K3RelayKinocodeUsageResult, K3RelayAccountError>;
    /** The account this host is on at that relay, or null. */
    readonly binding: (relayUrl: string) => Effect.Effect<HostAccountBinding | null>;
    readonly approvalPolicy: Effect.Effect<ApprovalPolicy>;
    /** Set by the connector while an account device waits for approval. */
    readonly setPendingDevice: (
      device: K3RelayAccountPendingDevice | null,
      interrupted?: boolean,
    ) => Effect.Effect<void>;
  }
>()("t3/relay/k3relay/RelayAccount") {}

/** ログインで自動発行したキーの設定を消す。記録と一致しないキーは利用者のものとして残す。 */
export const removeIssuedKinocodeApi = Effect.fn("RelayAccount.removeIssuedKinocodeApi")(
  function* (
    fs: FileSystem.FileSystem,
    settingsService: ServerSettingsService.ServerSettingsService["Service"],
    markerPath: string,
  ) {
    const issued = yield* fs.readFileString(markerPath).pipe(Effect.orElseSucceed(() => ""));
    if (issued === "") return;
    const instanceId = ProviderInstanceId.make("api_kinocode");
    const instance = (yield* settingsService.getSettings).providerInstances[instanceId];
    const key = instance?.environment?.find((v) => v.name === "K3_API_SERVICE_KEY")?.value;
    if (typeof key === "string" && pkceChallenge(key) === issued) {
      yield* settingsService.updateProviderInstance({ operation: "remove", instanceId });
    }
    yield* fs.remove(markerPath);
  },
  // 削除に失敗してもログインやログアウトは続け、記録を残して次の機会に消す。
  Effect.catch((error) => Effect.logWarning("k3relay.account.removeIssuedApi failed", { error })),
);

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const settingsService = yield* ServerSettingsService.ServerSettingsService;
  const managedPolicy = yield* ManagedPolicy.ManagedPolicy;
  const identity = yield* ServerE2eeIdentity.ServerE2eeIdentity;
  const http = yield* HttpClient.HttpClient;
  const services = yield* Effect.context<
    FileSystem.FileSystem | Path.Path | SecureRandom.SecureRandom | HttpClient.HttpClient
  >();
  const layerScope = yield* Effect.scope;
  const policyAllowed = ManagedLimits.allowsRelay(managedPolicy);
  const directory = relayStateDirectory(config.stateDir, path);
  const accountPath = path.join(directory, "account.json");
  const approvalPath = path.join(directory, "approval.json");
  // ログインで自動発行したキーのハッシュ。手で登録した設定と区別して、ログアウトで消す。
  const issuedApiKeyPath = path.join(directory, "issued-api-key");
  const lock = yield* Semaphore.make(1);

  const readAccount = fs.readFileString(accountPath).pipe(
    Effect.map((text) => {
      const file = decodeRelayAccountFile(text);
      return file._tag === "Some" ? file.value : null;
    }),
    Effect.orElseSucceed(() => null),
  );
  const readApproval = fs.readFileString(approvalPath).pipe(
    Effect.map((text) => {
      const file = decodeApprovalFile(text);
      return file._tag === "Some" ? file.value : null;
    }),
    Effect.orElseSucceed(() => null),
  );

  let apiSetup: K3RelayAccountState["apiSetup"];
  let providers: ReadonlyArray<K3RelayAccountProvider> = [];
  let pendingSignIn: Fiber.Fiber<void> | undefined;
  let lastError: K3RelayAccountFailure | null = null;
  let lastPairingInterruptedAt: number | undefined;
  let pendingDevice: K3RelayAccountPendingDevice | null = null;
  let desktopCode: K3RelayAccountState["desktopCode"];
  let hostSession: HostSession | undefined;

  let snapshot: Pick<K3RelayAccountState, "accountId" | "signedInAt" | "directory"> | undefined;
  const buildState = Effect.gen(function* () {
    const account = yield* readAccount;
    const approval = yield* readApproval;
    const policy = toPolicy(approval, account);
    return {
      ...(account &&
      snapshot?.accountId === account.accountId &&
      snapshot.signedInAt === account.signedInAt
        ? { directory: snapshot.directory ?? null }
        : {}),
      ...(account && desktopCode ? { desktopCode } : {}),
      availableProviders: providers,
      ...(account && apiSetup ? { apiSetup } : {}),
      signedIn: account !== null,
      provider: account?.provider ?? null,
      accountId: account?.accountId ?? null,
      signedInAt: account?.signedInAt ?? null,
      signInPending: pendingSignIn !== undefined,
      lastError,
      requireApproval: approvalRequired(policy),
      approvalOptOutAt: policy.optOut?.chosenAt ?? null,
      ...(account && lastPairingInterruptedAt && lastPairingInterruptedAt >= account.signedInAt
        ? { lastPairingInterruptedAt }
        : {}),
      pendingDevice,
    } satisfies K3RelayAccountState;
  });
  const output = yield* SubscriptionRef.make(yield* buildState);
  const publish = Effect.flatMap(buildState, (state) => SubscriptionRef.set(output, state));

  const currentEndpoints = Effect.gen(function* () {
    if (!policyAllowed) return yield* relayFailure("policy-disallowed");
    const settings = yield* settingsService.getSettings.pipe(
      Effect.mapError(() => relayFailure("internal")),
    );
    if (!settings.relay.enabled) return yield* relayFailure("disabled");
    const endpoints = relayEndpoints(settings.relay.url);
    if (endpoints === null) return yield* relayFailure("internal");
    return endpoints;
  });

  const postJson = (url: string, body: unknown) =>
    http.execute(HttpClientRequest.post(url).pipe(HttpClientRequest.bodyJsonUnsafe(body))).pipe(
      Effect.flatMap((response) =>
        Effect.map(
          Effect.orElseSucceed(response.text, () => ""),
          (text) => {
            let json: unknown = null;
            try {
              json = text.length <= MAX_RESPONSE_BYTES ? JSON.parse(text) : null;
            } catch {
              json = null;
            }
            return { status: response.status, json: json as Record<string, unknown> | null };
          },
        ),
      ),
      Effect.mapError(() => relayFailure("relay-unreachable")),
    );

  const leavePath = path.join(directory, "pending-leaves.json");
  const namesPath = path.join(directory, "computer-names.json");
  const Owner = Schema.Struct({ relayUrl: Schema.String, accountId: Schema.String });
  type Owner = typeof Owner.Type;
  const sameOwner = (a: Owner, b: Owner) =>
    a.accountId === b.accountId && a.relayUrl === b.relayUrl;
  const Leaves = Schema.fromJsonString(Schema.Array(Owner));
  const encodeLeaves = Schema.encodeEffect(Leaves);
  const decodeLeaves = Schema.decodeUnknownOption(Leaves);
  const readLeaves = fs.readFileString(leavePath).pipe(
    Effect.map((text) => decodeLeaves(text)),
    Effect.orElseSucceed(() => undefined),
    Effect.map((value) => (value?._tag === "Some" ? value.value : [])),
  );
  const saveLeaves = (jobs: readonly Owner[]) =>
    encodeLeaves(jobs).pipe(
      Effect.flatMap((contents) => writeFileStringAtomically({ filePath: leavePath, contents })),
      Effect.mapError(() => relayFailure("internal")),
    );
  const Names = Schema.fromJsonString(
    Schema.Struct({ owner: Owner, names: Schema.Record(Schema.String, Schema.String) }),
  );
  const encodeNames = Schema.encodeEffect(Names);
  const decodeNames = Schema.decodeUnknownOption(Names);
  const equalDirectory = Schema.toEquivalence(Schema.NullOr(K3RelayDirectory));
  const decodeDirectory = Schema.decodeUnknownOption(K3RelayDirectory);
  const directoryCall = Effect.fn("RelayAccount.directoryCall")(function* (
    path: "/v1/account/directory" | "/v1/account/directory/leave",
    account: Owner,
  ) {
    const endpoints = relayEndpoints(account.relayUrl);
    if (!endpoints || endpoints.http !== account.relayUrl) return null;
    const keys = yield* identity.getKeypair;
    const body = yield* signedHostBody({
      path,
      seed: keys.seed,
      hostKey: keys.publicKey,
      params: [["ownerId", account.accountId]],
    });
    return yield* postJson(endpoints.http + path, body);
  });
  // Retry with a fresh nonce, never replay a leave against a subsequent sign-in.
  const retryLeaves = lock
    .withPermit(
      Effect.gen(function* () {
        if (pendingSignIn) return;
        const jobs = yield* readLeaves;
        if (!jobs.length) return;
        const current = yield* readAccount;
        const remaining: Owner[] = [];
        for (const job of jobs) {
          if (current && sameOwner(current, job)) continue;
          const reply = yield* directoryCall("/v1/account/directory/leave", job).pipe(
            Effect.timeout("5 seconds"),
            Effect.orElseSucceed(() => null),
          );
          if (reply?.status !== 200 && reply?.status !== 403) remaining.push(job);
        }
        if (remaining.length !== jobs.length) yield* saveLeaves(remaining);
      }),
    )
    .pipe(Effect.ignore);
  const fetchDirectory = Effect.gen(function* () {
    const account = yield* readAccount;
    const endpoints = yield* currentEndpoints;
    if (!account || account.relayUrl !== endpoints.http) return null;
    const reply = yield* directoryCall("/v1/account/directory", account);
    if (reply?.status !== 200) return null;
    const decoded = decodeDirectory(reply.json);
    if (decoded._tag !== "Some") return null;
    const cached = decodeNames(
      yield* fs.readFileString(namesPath).pipe(Effect.orElseSucceed(() => "")),
    );
    const names =
      cached._tag === "Some" && sameOwner(cached.value.owner, account) ? cached.value.names : {};
    const hosts = decoded.value.hosts.map((h) => ({
      ...h,
      hostName: h.hostName ?? names[h.hostId] ?? null,
    }));
    const contents = yield* encodeNames({
      owner: { relayUrl: account.relayUrl, accountId: account.accountId },
      names: Object.fromEntries(hosts.flatMap((h) => (h.hostName ? [[h.hostId, h.hostName]] : []))),
    });
    const current = yield* readAccount;
    if (!current || !sameOwner(current, account) || current.signedInAt !== account.signedInAt)
      return null;
    if (cached._tag === "None" || (yield* encodeNames(cached.value)) !== contents)
      yield* writeFileStringAtomically({ filePath: namesPath, contents }).pipe(Effect.ignore);
    return { ...decoded.value, hosts };
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.orElseSucceed(() => null),
  );

  if (policyAllowed) {
    yield* SubscriptionRef.changes(output).pipe(
      Stream.changesWith((a, b) => a.accountId === b.accountId && a.signedInAt === b.signedInAt),
      Stream.switchMap(({ accountId, signedInAt }) => {
        snapshot = undefined;
        if (!accountId) return Stream.empty;
        return Stream.fromEffect(
          Effect.gen(function* () {
            while (true) {
              const directory = yield* fetchDirectory;
              const current = yield* SubscriptionRef.get(output);
              if (current.accountId !== accountId || current.signedInAt !== signedInAt) return;
              if (
                current.directory === undefined ||
                !equalDirectory(current.directory, directory)
              ) {
                snapshot = { accountId, signedInAt, directory };
                yield* publish;
              }
              yield* Effect.sleep("1 minute");
            }
          }),
        );
      }),
      Stream.runDrain,
      Effect.provide(services),
      Effect.forkIn(layerScope),
    );
  }

  /** The relay's account offer: providers, issuer, and the key its tickets are signed with. */
  const fetchRelayInfo = fetchWellKnownRelayAccountInfo;

  const refreshProviders = Effect.gen(function* () {
    const endpoints = yield* Effect.option(currentEndpoints);
    if (endpoints._tag === "None") {
      providers = [];
      return;
    }
    const result = yield* Effect.result(fetchRelayInfo(endpoints.value.http));
    if (result._tag === "Failure") {
      providers = [];
      lastError = result.failure.failure;
      return;
    }
    providers = result.success?.providers ?? [];
    if (lastError === "relay-unreachable") lastError = null;
  });

  /** A call to the relay's account API, signed by `Hk` over the path, token, time and nonce. */
  const accountCall = Effect.fn("RelayAccount.accountCall")(function* (
    relayUrl: string,
    seed: Uint8Array,
    hostKey: Uint8Array,
    token: string,
    path: string,
    params: ReadonlyArray<readonly [string, string]> = [],
  ) {
    const ts = yield* Clock.currentTimeMillis;
    const nonce = yield* random64(18);
    const sig = signWithHostSeed(
      seed,
      accountRequestSigningInput(
        path,
        token,
        ts,
        nonce,
        params.map(([, value]) => value),
      ),
    );
    return yield* postJson(`${relayUrl}${path}`, {
      token,
      alg: "ed25519",
      key: encodeBase64url(hostKey),
      ts,
      nonce,
      sig: encodeBase64url(sig),
      ...Object.fromEntries(params),
    });
  });

  const driver = ProviderDriverKind.make("opencode");
  const baseUrl = "https://ai-runner.kinocode.jp/v1";
  const findApi = Effect.map(settingsService.getSettings, (settings) =>
    Object.values(settings.providerInstances).some((instance) => {
      const api = (
        instance.config as { apiService?: { id?: unknown; baseUrl?: unknown } } | undefined
      )?.apiService;
      return instance.driver === driver && api?.id === "kinocode" && api.baseUrl === baseUrl;
    }),
  );
  const findKinocodeApiKey = Effect.map(settingsService.getSettings, (settings) => {
    for (const instance of Object.values(settings.providerInstances)) {
      if (instance.driver !== driver || instance.enabled === false) continue;
      const api = (
        instance.config as { apiService?: { id?: unknown; baseUrl?: unknown } } | undefined
      )?.apiService;
      const matchesHost = (() => {
        if (typeof api?.baseUrl !== "string") return false;
        try {
          return new URL(api.baseUrl).hostname === "ai-runner.kinocode.jp";
        } catch {
          return false;
        }
      })();
      if (api?.id === "kinocode" || matchesHost) {
        const entry = instance.environment?.find((v) => v.name === "K3_API_SERVICE_KEY");
        const val = typeof entry?.value === "string" ? entry.value.trim() : "";
        if (val) return val;
      }
    }
    return null;
  });

  const KinocodeUsageWire = Schema.Struct({
    plan: Schema.String,
    unlimited: Schema.Boolean,
    monthly: Schema.Struct({
      used_tokens: Schema.Number,
      reserved_tokens: Schema.Number,
      limit_tokens: Schema.NullOr(Schema.Number),
      remaining_tokens: Schema.NullOr(Schema.Number),
      window_start: Schema.String,
      window_end: Schema.String,
    }),
    default_weight: Schema.Number,
    model_weights: Schema.Array(
      Schema.Struct({
        model_key: Schema.String,
        weight: Schema.Number,
        note: Schema.String,
        source: Schema.String,
        updated_at: Schema.String,
      }),
    ),
  });
  const decodeKinocodeUsageWire = Schema.decodeUnknownEffect(KinocodeUsageWire);

  const getKinocodeUsage = Effect.fn("RelayAccount.getKinocodeUsage")(function* () {
    const apiKey = yield* findKinocodeApiKey.pipe(Effect.mapError(() => relayFailure("internal")));
    if (!apiKey) {
      return yield* relayFailure("not-registered");
    }
    const usageUrl = "https://api.kinocode.jp/api/oauth/k3/ai-runner/usage";
    const { status, raw } = yield* Effect.gen(function* () {
      const response = yield* http
        .execute(
          HttpClientRequest.get(usageUrl).pipe(
            HttpClientRequest.setHeader("authorization", `Bearer ${apiKey}`),
            HttpClientRequest.setHeader("accept", "application/json"),
          ),
        )
        .pipe(Effect.mapError(() => relayFailure("relay-unreachable")));
      if (response.status === 401 || response.status === 403) {
        return yield* relayFailure("not-registered");
      }
      if (response.status < 200 || response.status >= 300) {
        return yield* relayFailure("relay-unreachable");
      }
      const json = yield* response.json.pipe(Effect.mapError(() => relayFailure("internal")));
      return { status: response.status, raw: json };
    }).pipe(
      Effect.timeoutOption("10 seconds"),
      Effect.flatMap((option) =>
        option._tag === "Some"
          ? Effect.succeed(option.value)
          : Effect.fail(relayFailure("relay-unreachable")),
      ),
    );
    void status;
    const decoded = yield* decodeKinocodeUsageWire(raw).pipe(
      Effect.mapError(() => relayFailure("internal")),
    );
    const toNonNegInt = (n: number) => Math.max(0, Math.round(n));
    return {
      plan: decoded.plan,
      unlimited: decoded.unlimited,
      monthly: {
        usedTokens: toNonNegInt(decoded.monthly.used_tokens),
        reservedTokens: toNonNegInt(decoded.monthly.reserved_tokens),
        limitTokens:
          decoded.monthly.limit_tokens === null ? null : toNonNegInt(decoded.monthly.limit_tokens),
        remainingTokens:
          decoded.monthly.remaining_tokens === null
            ? null
            : toNonNegInt(decoded.monthly.remaining_tokens),
        windowStart: decoded.monthly.window_start,
        windowEnd: decoded.monthly.window_end,
      },
      defaultWeight: toNonNegInt(decoded.default_weight),
      modelWeights: decoded.model_weights
        .filter((item) => item.model_key.trim().length > 0)
        .map((item) => ({
          modelKey: item.model_key.trim(),
          weight: toNonNegInt(item.weight),
          note: item.note,
          source: item.source === "auto" ? ("auto" as const) : ("manual" as const),
          updatedAt: item.updated_at,
        })),
    };
  });
  const registerApi = Effect.fn("RelayAccount.registerApi")(function* (
    grant: unknown,
    verifier: string,
  ) {
    if (yield* findApi) return true;
    if (typeof grant !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(grant)) {
      yield* Effect.logWarning("k3relay.account.registerApi missing or invalid apiGrant", {
        hasGrant: typeof grant === "string",
        grantLength: typeof grant === "string" ? grant.length : 0,
      });
      return false;
    }
    const settings = yield* settingsService.getSettings;
    if (!settings.relay.enabled || settings.relay.url !== DEFAULT_K3_RELAY_URL) return false;
    const instanceId = ProviderInstanceId.make("api_kinocode");
    if (Object.hasOwn(settings.providerInstances, instanceId)) return false;
    const response = yield* postJson("https://api.kinocode.jp/api/oauth/token/k3/ai-runner", {
      grant,
      code_verifier: verifier,
    }).pipe(Effect.timeout("30 seconds"));
    const key = response.json?.api_key;
    if (response.status !== 200 || typeof key !== "string" || !key.trim()) return false;
    // 保存の途中で止まってもログアウトで消せるよう、先に記録する。
    yield* writeFileStringAtomically({
      filePath: issuedApiKeyPath,
      contents: pkceChallenge(key),
    });
    yield* settingsService.updateProviderInstance({
      operation: "create",
      instanceId,
      instance: {
        driver,
        enabled: true,
        displayName: "キノコード",
        config: { apiService: { id: "kinocode", name: "キノコード", baseUrl } },
        environment: [{ name: "K3_API_SERVICE_KEY", value: key, sensitive: true }],
      },
    });
    const opencodeId = ProviderInstanceId.make("opencode");
    yield* settingsService
      .updateProviderInstance({
        operation: "create",
        instanceId: opencodeId,
        instance: { driver, enabled: true },
      })
      .pipe(Effect.ignore);
    return true;
  });

  const removeIssuedApi = removeIssuedKinocodeApi(fs, settingsService, issuedApiKeyPath);

  /** After the browser came back: code for a session, then put this host on the account. */
  const finishSignIn = Effect.fn("RelayAccount.finishSignIn")(function* (input: {
    readonly relayUrl: string;
    readonly provider: K3RelayAccountProvider;
    readonly info: RelayAccountInfo;
    readonly seed: Uint8Array;
    readonly hostKey: Uint8Array;
    readonly verifier: string;
    readonly desktop?: K3RelayAccountSignInInput["desktop"];
    readonly apiVerifier: string | undefined;
    readonly allowAccountDevices: boolean;
    readonly redirect: string;
    readonly query: URLSearchParams;
  }) {
    if (input.query.get("error") !== null) return yield* relayFailure("sign-in-cancelled");
    const code = input.query.get("code");
    if (code === null || code.length === 0 || code.length > 128) {
      return yield* relayFailure("sign-in-failed");
    }
    const ts = yield* Clock.currentTimeMillis;
    const sig = signWithHostSeed(input.seed, accountCodeSigningInput(code, ts));
    const redeemed = yield* postJson(`${input.relayUrl}/v1/account/token`, {
      code,
      verifier: input.verifier,
      redirect: input.redirect,
      ts,
      sig: encodeBase64url(sig),
    });
    const token = redeemed.json?.token;
    const claims = readAccountSessionToken(token, input.info.key);
    if (
      redeemed.status !== 200 ||
      (input.desktop &&
        (typeof redeemed.json?.desktopCode !== "string" || !redeemed.json.desktopCode)) ||
      typeof token !== "string" ||
      claims === null ||
      claims.use !== "host" ||
      claims.kid !== relayHostId(input.hostKey) ||
      claims.iss !== input.info.issuer
    ) {
      return yield* relayFailure("sign-in-failed");
    }
    const added = yield* accountCall(
      input.relayUrl,
      input.seed,
      input.hostKey,
      token,
      "/v1/account/hosts/add",
    );
    if (added.status !== 200) return yield* relayFailure("sign-in-failed");
    const signedInAt = yield* Clock.currentTimeMillis;
    if (input.allowAccountDevices) {
      yield* writeFileStringAtomically({
        filePath: approvalPath,
        contents:
          encodeApprovalFile({
            version: 2,
            requireApproval: false,
            optOutAt: signedInAt,
            kinocodeAccountId: claims.sub,
          }) + "\n",
      }).pipe(Effect.mapError(() => relayFailure("internal")));
    }
    desktopCode =
      input.desktop && typeof redeemed.json?.desktopCode === "string"
        ? { code: redeemed.json.desktopCode, challenge: input.desktop.challenge }
        : undefined;
    hostSession = { relayUrl: input.relayUrl, token, expiresAt: claims.exp };
    // 別のアカウントや、前回消し残したキーを引き継がない。
    if ((yield* readAccount)?.accountId !== claims.sub) yield* removeIssuedApi;
    yield* writeFileStringAtomically({
      filePath: accountPath,
      contents: `${encodeRelayAccountFile({
        version: 1,
        relayUrl: input.relayUrl,
        issuer: input.info.issuer,
        accountId: claims.sub,
        accountKey: encodeBase64url(input.info.key),
        provider: input.provider,
        signedInAt,
      } satisfies RelayAccountFile)}\n`,
    }).pipe(Effect.mapError(() => relayFailure("internal")));
    if (input.apiVerifier) {
      const ready = yield* registerApi(redeemed.json?.apiGrant, input.apiVerifier).pipe(
        Effect.orElseSucceed(() => false),
      );
      apiSetup = ready ? "ready" : "failed";
    }
  });

  const stopPendingSignIn = Effect.suspend(() => {
    const fiber = pendingSignIn;
    pendingSignIn = undefined;
    return fiber === undefined ? Effect.void : Fiber.interrupt(fiber);
  });

  const signIn = Effect.fn("RelayAccount.signIn")(function* (
    provider: K3RelayAccountProvider,
    setupApi = false,
    allowAccountDevices = false,
    desktop?: K3RelayAccountSignInInput["desktop"],
  ) {
    return yield* lock.withPermit(
      Effect.gen(function* () {
        const endpoints = yield* currentEndpoints;
        const keys = yield* identity.getKeypair.pipe(
          Effect.mapError(() => relayFailure("internal")),
        );
        const hostId = relayHostId(keys.publicKey);
        const registered = yield* isRegistered(directory, endpoints, hostId).pipe(
          Effect.provide(services),
        );
        if (!registered) return yield* relayFailure("not-registered");
        const info = yield* fetchRelayInfo(endpoints.http);
        providers = info?.providers ?? [];
        if (info === null || !info.providers.includes(provider)) {
          yield* publish;
          return yield* relayFailure("provider-unavailable");
        }
        if (desktop && !info.desktopSignIn) return yield* relayFailure("provider-unavailable");
        yield* stopPendingSignIn;
        const verifier = yield* random64(32).pipe(Effect.provide(services));
        apiSetup = undefined;
        const needsApi =
          setupApi &&
          provider === "kinocode" &&
          endpoints.ws === DEFAULT_K3_RELAY_URL &&
          isManagedDriverAllowed(settingsService.managedPolicy, driver) &&
          // 自動発行のキーがある場合は、アカウントが変わったときに発行し直せるようにする。
          (!(yield* findApi.pipe(Effect.orElseSucceed(() => true))) ||
            (yield* fs.exists(issuedApiKeyPath).pipe(Effect.orElseSucceed(() => false))));
        const apiVerifier = needsApi
          ? yield* random64(32).pipe(Effect.provide(services))
          : undefined;
        const appState = yield* random64(24).pipe(Effect.provide(services));
        // The listener lives exactly as long as the wait for the browser, not this call.
        const scope = yield* Scope.make();
        const closeListener = Scope.close(scope, Exit.void);
        const started = yield* Effect.gen(function* () {
          const listener = yield* loopbackListener(appState).pipe(Scope.provide(scope));
          const reply = yield* postJson(`${endpoints.http}/v1/account/oauth/${provider}/start`, {
            ...(desktop && info.desktopSignIn ? { desktop } : {}),
            use: "host",
            alg: "ed25519",
            key: encodeBase64url(keys.publicKey),
            challenge: pkceChallenge(verifier),
            redirect: listener.redirect,
            state: appState,
          });
          const url = reply.json?.authorizeUrl;
          if (reply.status !== 200 || typeof url !== "string" || !isAllowedAuthorizeUrl(url)) {
            return yield* relayFailure(
              reply.status === 404 ? "provider-unavailable" : "sign-in-failed",
            );
          }
          if (apiVerifier) {
            const login = new URL(url);
            if (
              login.origin !== "https://kinocode.jp" ||
              login.pathname !== "/api/oauth/authorize/k3"
            ) {
              return yield* relayFailure("sign-in-failed");
            }
            login.searchParams.set("api_challenge", pkceChallenge(apiVerifier));
            return { listener, authorizeUrl: login.toString() };
          }
          return { listener, authorizeUrl: url };
        }).pipe(Effect.onError(() => closeListener));
        const { listener, authorizeUrl } = started;
        lastError = null;
        desktopCode = undefined;
        pendingSignIn = yield* Deferred.await(listener.received).pipe(
          Effect.timeoutOrElse({
            duration: SIGN_IN_TIMEOUT,
            orElse: () => Effect.fail(relayFailure("sign-in-cancelled")),
          }),
          Effect.flatMap((query) =>
            finishSignIn({
              relayUrl: endpoints.http,
              provider: k3RelaySessionProvider(endpoints.ws, provider),
              info,
              seed: keys.seed,
              hostKey: keys.publicKey,
              verifier,
              desktop,
              apiVerifier,
              allowAccountDevices:
                allowAccountDevices &&
                provider === "kinocode" &&
                endpoints.ws === DEFAULT_K3_RELAY_URL,
              redirect: listener.redirect,
              query,
            }),
          ),
          Effect.catch((error) =>
            Effect.sync(() => {
              lastError = error.failure;
            }),
          ),
          Effect.ensuring(
            Effect.suspend(() => {
              pendingSignIn = undefined;
              return publish;
            }),
          ),
          Effect.ensuring(closeListener),
          Effect.forkIn(layerScope),
        );
        yield* publish;
        return { authorizeUrl };
      }),
    );
  });

  const signOut = lock
    .withPermit(
      Effect.gen(function* () {
        yield* stopPendingSignIn;
        const account = yield* readAccount;
        const session = hostSession;
        desktopCode = undefined;
        hostSession = undefined;
        const now = yield* Clock.currentTimeMillis;
        if (account) {
          const jobs = yield* readLeaves;
          const others = jobs.filter((job) => !sameOwner(job, account));
          // Write ahead so a crash or an offline logout cannot strand a registration.
          yield* saveLeaves([
            ...others,
            { relayUrl: account.relayUrl, accountId: account.accountId },
          ]);
          yield* fs.remove(accountPath).pipe(Effect.mapError(() => relayFailure("internal")));
          yield* fs.remove(namesPath).pipe(Effect.ignore);
          yield* removeIssuedApi;
          const remove = Effect.gen(function* () {
            if (session && session.relayUrl === account.relayUrl && session.expiresAt > now) {
              const keys = yield* identity.getKeypair;
              return yield* accountCall(
                session.relayUrl,
                keys.seed,
                keys.publicKey,
                session.token,
                "/v1/account/hosts/remove",
                [["hostId", relayHostId(keys.publicKey)]],
              );
            }
            return yield* directoryCall("/v1/account/directory/leave", account);
          });
          const reply = yield* remove.pipe(
            Effect.timeout("5 seconds"),
            Effect.orElseSucceed(() => null),
          );
          if (reply?.status === 200) yield* saveLeaves(others).pipe(Effect.ignore);
        }
        lastError = null;
        yield* publish;
      }),
    )
    .pipe(Effect.withSpan("RelayAccount.signOut"));

  const setApproval = Effect.fn("RelayAccount.setApproval")(function* (input: {
    readonly requireApproval: boolean;
    readonly acknowledgedRisk: boolean;
  }) {
    if (!input.requireApproval && !input.acknowledgedRisk) {
      return yield* relayFailure("risk-not-acknowledged");
    }
    const now = yield* Clock.currentTimeMillis;
    yield* writeFileStringAtomically({
      filePath: approvalPath,
      contents: `${encodeApprovalFile({
        version: 1,
        requireApproval: input.requireApproval,
        optOutAt: input.requireApproval ? null : now,
      })}\n`,
    }).pipe(
      Effect.provide(services),
      Effect.mapError(() => relayFailure("internal")),
    );
    yield* publish;
    const { desktopCode: _code, ...state } = yield* SubscriptionRef.get(output);
    return state;
  });

  const binding = (relayUrl: string) =>
    Effect.map(readAccount, (account): HostAccountBinding | null => {
      if (account === null || account.relayUrl !== relayUrl) return null;
      const accountKey = decodeBase64url(account.accountKey, 32);
      return accountKey === null
        ? null
        : { issuer: account.issuer, accountId: account.accountId, accountKey };
    });

  const ensureHostRegistered = Effect.fn("RelayAccount.ensureHostRegistered")(function* (
    endpoints: NonNullable<ReturnType<typeof relayEndpoints>>,
  ) {
    const keys = yield* Effect.option(identity.getKeypair);
    if (keys._tag === "None") return false;
    const hostId = relayHostId(keys.value.publicKey);
    const alreadyRegistered = yield* isRegistered(directory, endpoints, hostId).pipe(
      Effect.orElseSucceed(() => false),
    );
    if (alreadyRegistered) return true;
    const registeredHostId = yield* registerHost(endpoints, keys.value.seed).pipe(
      Effect.orElseSucceed(() => null),
    );
    if (registeredHostId === null) return false;
    const registeredAt = yield* Clock.currentTimeMillis;
    yield* recordRegistration(directory, endpoints, registeredHostId, registeredAt).pipe(
      Effect.ignore,
    );
    return true;
  });

  /**
   * Finishes an unattended `k3 connect --for <ownerId>` request once approved from a signed-in
   * device, persisting `account.json` without storing any user OAuth credentials on disk.
   */
  const reconcilePendingHostRequest = Effect.gen(function* () {
    if (!policyAllowed) return false;
    const beforeState = yield* SubscriptionRef.get(output);
    const existingAccount = yield* readAccount;
    const keys = yield* Effect.option(identity.getKeypair);
    if (keys._tag === "None") return false;
    const result = yield* stepRelayHostEnrollment({
      directory,
      accountPath,
      existingAccount,
      seed: keys.value.seed,
      hostKey: keys.value.publicKey,
      ensureRegistered: ensureHostRegistered,
    }).pipe(Effect.orElseSucceed(() => ({ kind: "waiting" }) as const));
    const afterAccount = yield* readAccount;
    const accountChanged =
      beforeState.signedIn !== (afterAccount !== null) ||
      beforeState.accountId !== (afterAccount?.accountId ?? null) ||
      beforeState.provider !== (afterAccount?.provider ?? null);
    if (result.kind === "linked" || accountChanged) {
      yield* publish;
    }
    return result.kind === "waiting";
  });

  if (policyAllowed) {
    yield* Effect.gen(function* () {
      while (true) {
        yield* retryLeaves;
        const keepFast = yield* reconcilePendingHostRequest.pipe(
          Effect.catchCause((cause) =>
            Cause.hasInterrupts(cause)
              ? Effect.interrupt
              : Effect.logWarning("Relay host enrollment check failed", { cause }).pipe(
                  Effect.as(false),
                ),
          ),
        );
        yield* Effect.sleep(keepFast ? "5 seconds" : "15 seconds");
      }
    }).pipe(Effect.provide(services), Effect.forkIn(layerScope));
  }

  yield* refreshProviders.pipe(Effect.andThen(publish), Effect.forkIn(layerScope));
  const settingsChanges = yield* settingsService.subscribeChanges;
  yield* settingsChanges.pipe(
    Stream.runForEach(() => refreshProviders.pipe(Effect.andThen(publish))),
    Effect.forkIn(layerScope),
  );

  return RelayAccount.of({
    state: SubscriptionRef.get(output),
    changes: SubscriptionRef.changes(output),
    signIn: Effect.fn("RelayAccount.signInFromClient")(
      function* (
        provider: K3RelayAccountProvider,
        setupApi?: boolean,
        allowAccountDevices?: boolean,
        desktop?: K3RelayAccountSignInInput["desktop"],
      ) {
        return yield* signIn(provider, setupApi, allowAccountDevices, desktop);
      },
      Effect.provide(services),
      Effect.tapError((error) =>
        Effect.suspend(() => {
          lastError = error.failure;
          return publish;
        }),
      ),
    ),
    signOut: signOut.pipe(Effect.provide(services)),
    setApproval,
    getKinocodeUsage: getKinocodeUsage().pipe(Effect.provide(services)),
    binding,
    approvalPolicy: Effect.zipWith(readApproval, readAccount, toPolicy),
    setPendingDevice: Effect.fn("RelayAccount.setPendingDevice")(function* (
      device: K3RelayAccountPendingDevice | null,
      interrupted = false,
    ) {
      lastPairingInterruptedAt = interrupted ? yield* Clock.currentTimeMillis : undefined;
      pendingDevice = device;
      yield* publish;
    }),
  });
});

export const layer = Layer.effect(RelayAccount, make);
