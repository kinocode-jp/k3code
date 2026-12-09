import { DEFAULT_K3_RELAY_URL } from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { relayHostId } from "@t3tools/shared/relay";
import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { Command, Flag, GlobalFlag } from "effect/cli";
import * as CliError from "effect/cli/CliError";
import { FetchHttpClient, HttpClient } from "effect/http";

import packageJson from "../../package.json" with { type: "json" };
import * as ServerE2eeIdentity from "../auth/ServerE2eeIdentity.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as BootService from "../cloud/bootService.ts";
import * as ServerConfig from "../config.ts";
import * as ManagedLimits from "../policy/managedLimits.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import { readServerSettingsFromDisk } from "../serverSettings.ts";
import {
  cancelRelayHostRequest,
  claimRelayHostRequest,
  createRelayHostRequest,
  isActiveRelayHostRequestStatus,
  isRelayAccountId,
  type LocalRelayHostRequest,
  pollRelayHostRequest,
  readHostRequestHint,
  readLocalRelayHostRequest,
  writeLocalRelayHostRequest,
} from "../relay/k3relay/hostEnrollment.ts";
import {
  isRegistered,
  recordRegistration,
  registerHost,
  relayEndpoints,
} from "../relay/k3relay/hostRegistration.ts";
import { relayStateDirectory } from "../relay/k3relay/RelayDeviceLedger.ts";
import { projectLocationFlags, resolveCliAuthConfig } from "./config.ts";
import { resolveHostCliHint } from "./invocation.ts";
import * as CliService from "./service.ts";

const jsonFlag = Flag.Boolean("json").pipe(
  Flag.withDescription("Print one JSON object for scripts and agents."),
  Flag.withDefault(false),
);

const forFlag = Flag.String("for").pipe(
  Flag.withDescription(
    "Ask to link this headless host to the K3 Connect account ID. Approve from a signed-in device without storing account credentials here.",
  ),
  Flag.optional,
);

const relayFlag = Flag.String("relay").pipe(
  Flag.withDescription(
    "K3 Connect relay URL (defaults to saved settings or the official Kinocode relay).",
  ),
  Flag.optional,
);

const waitFlag = Flag.Boolean("wait").pipe(
  Flag.withDescription("Wait for approval in this terminal before exiting."),
  Flag.withDefault(false),
);

const fail = (message: string) =>
  Effect.fail(new CliError.UserError({ cause: "k3connect", userMessage: message }));

const AccountFileSchema = Schema.Struct({
  version: Schema.Literal(1),
  relayUrl: Schema.String,
  issuer: Schema.String,
  accountId: Schema.String,
  accountKey: Schema.String,
  provider: Schema.String,
  signedInAt: Schema.Number,
});
const decodeAccountFile = Schema.decodeUnknownOption(Schema.fromJsonString(AccountFileSchema));
const encodeAccountFile = Schema.encodeSync(Schema.fromJsonString(AccountFileSchema));

const formatIsoMillis = (ms: number): string => DateTime.formatIso(DateTime.makeUnsafe(ms));

const mergeRelaySettingsJson = (raw: string, relayUrl: string): string => {
  let parsed: Record<string, unknown> = {};
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      parsed = value as Record<string, unknown>;
    }
  } catch {
    parsed = {};
  }
  const currentRelay =
    typeof parsed.relay === "object" && parsed.relay !== null && !Array.isArray(parsed.relay)
      ? (parsed.relay as Record<string, unknown>)
      : {};
  return `${JSON.stringify({ ...parsed, relay: { ...currentRelay, enabled: true, url: relayUrl } }, null, 2)}\n`;
};

const formatJson = (value: unknown): string => JSON.stringify(value, null, 2);

const runRelayCli = Effect.fn("cli.k3connect.run")(function* <A, E>(
  flags: { readonly baseDir: Option.Option<string> },
  effect: Effect.Effect<
    A,
    E,
    | ServerConfig.ServerConfig
    | ManagedPolicy.ManagedPolicy
    | ServerSecretStore.ServerSecretStore
    | ServerE2eeIdentity.ServerE2eeIdentity
    | BootService.BootService
    | HttpClient.HttpClient
    | FileSystem.FileSystem
    | Path.Path
    | SecureRandom.SecureRandom
  >,
  options?: { readonly quietLogs?: boolean },
) {
  const logLevel = yield* GlobalFlag.LogLevel;
  const config = yield* resolveCliAuthConfig(flags, logLevel, options);
  const minimumLogLevel = options?.quietLogs ? "Error" : config.logLevel;
  const identityLayer = ServerE2eeIdentity.layer.pipe(Layer.provide(ServerSecretStore.layer));
  const runtime = Layer.mergeAll(
    ManagedPolicy.layer,
    ServerSecretStore.layer,
    identityLayer,
    CliService.layer(config),
    FetchHttpClient.layer,
  ).pipe(
    Layer.provideMerge(ServerConfig.layer(config)),
    Layer.provide(Layer.succeed(References.MinimumLogLevel, minimumLogLevel)),
  );
  return yield* effect.pipe(Effect.provide(runtime));
});

const readExistingAccount = Effect.fn("cli.k3connect.read_account")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const text = yield* fs
    .readFileString(path.join(directory, "account.json"))
    .pipe(Effect.orElseSucceed(() => ""));
  const parsed = decodeAccountFile(text);
  return parsed._tag === "Some" ? parsed.value : null;
});

const ensureRelayEnabledInSettings = Effect.fn("cli.k3connect.enable_settings")(function* (
  relayUrl: string,
) {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const raw = yield* fs.readFileString(config.settingsPath).pipe(Effect.orElseSucceed(() => "{}"));
  yield* writeFileStringAtomically({
    filePath: config.settingsPath,
    contents: mergeRelaySettingsJson(raw, relayUrl),
  });
});

const ensureBackgroundServer = Effect.fn("cli.k3connect.ensure_service")(function* (
  baseDir: Option.Option<string>,
) {
  const serveCommand = yield* resolveHostCliHint("serve", baseDir);
  return yield* (yield* BootService.BootService).status.pipe(
    Effect.flatMap((service) =>
      service.supported
        ? CliService.reconcileService().pipe(
            Effect.map((result) =>
              result.changed
                ? CliService.formatServiceChange(result)
                : "Background service running.",
            ),
          )
        : Effect.succeed(
            `No background service on this machine. Keep \`${serveCommand}\` running so it completes linking after approval.`,
          ),
    ),
    Effect.catch((error) =>
      Effect.succeed(
        `Background service not ready: ${error.message} Start \`${serveCommand}\` to finish linking.`,
      ),
    ),
  );
});

const toJson = (record: LocalRelayHostRequest, extra?: Record<string, unknown>) =>
  formatJson({
    requestId: record.requestId,
    status: record.status,
    code: record.confirmationCode,
    for: record.ownerId,
    relayUrl: record.relayUrl,
    expiresAt: formatIsoMillis(record.expiresAt),
    lastError: record.lastError,
    ...extra,
  });

const runRequestEnrollment = Effect.fn("cli.k3connect.request")(function* (flags: {
  readonly baseDir: Option.Option<string>;
  readonly ownerId: string;
  readonly relay: Option.Option<string>;
  readonly wait: boolean;
  readonly json: boolean;
}) {
  const policy = yield* ManagedPolicy.ManagedPolicy;
  if (!ManagedLimits.allowsRelay(policy)) {
    return yield* fail("K3 Connect is disallowed by organization policy.");
  }

  const ownerId = flags.ownerId.trim();
  if (!isRelayAccountId(ownerId)) {
    return yield* fail(
      "Enter a valid K3 Connect account ID (32-character lowercase ID shown in K3 Connect settings).",
    );
  }

  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  const directory = relayStateDirectory(config.stateDir, path);
  const diskSettings = yield* readServerSettingsFromDisk;
  const rawRelayUrl =
    Option.getOrUndefined(flags.relay)?.trim() || diskSettings.relay.url || DEFAULT_K3_RELAY_URL;
  const endpoints = relayEndpoints(rawRelayUrl);
  if (endpoints === null) {
    return yield* fail(
      `Invalid K3 Connect relay URL: ${rawRelayUrl}. Use wss://... (or ws://localhost for local dev).`,
    );
  }

  const existing = yield* readExistingAccount(directory);
  if (existing !== null && existing.relayUrl === endpoints.http && existing.accountId === ownerId) {
    const message = "This machine is already linked to that K3 Connect account.";
    yield* Console.log(
      flags.json ? formatJson({ status: "already_linked", accountId: ownerId, message }) : message,
    );
    return;
  }

  yield* ensureRelayEnabledInSettings(endpoints.ws);

  const identity = yield* ServerE2eeIdentity.ServerE2eeIdentity;
  const keys = yield* identity.getKeypair.pipe(
    Effect.mapError(
      (error) => new CliError.UserError({ cause: error, userMessage: error.message }),
    ),
  );
  const hostId = relayHostId(keys.publicKey);
  const alreadyRegistered = yield* isRegistered(directory, endpoints, hostId).pipe(
    Effect.orElseSucceed(() => false),
  );
  if (!alreadyRegistered) {
    yield* registerHost(endpoints, keys.seed).pipe(
      Effect.mapError(
        (error) => new CliError.UserError({ cause: error, userMessage: error.message }),
      ),
    );
    const now = yield* Clock.currentTimeMillis;
    yield* recordRegistration(directory, endpoints, hostId, now).pipe(
      Effect.mapError(
        (error) => new CliError.UserError({ cause: error, userMessage: error.message }),
      ),
    );
  }

  let record = yield* createRelayHostRequest({
    directory,
    relayUrl: endpoints.http,
    ownerId,
    seed: keys.seed,
    hostKey: keys.publicKey,
    hint: yield* readHostRequestHint(packageJson.version),
  }).pipe(
    Effect.mapError(
      (error) => new CliError.UserError({ cause: error, userMessage: error.message }),
    ),
  );

  if (flags.wait) {
    if (!flags.json) {
      yield* Console.log(
        [
          `Waiting for approval from K3 Connect account ${ownerId}`,
          `  Verification code  ${record.confirmationCode}`,
          `  Expires            ${formatIsoMillis(record.expiresAt)}`,
        ].join("\n"),
      );
    }
    while (isActiveRelayHostRequestStatus(record.status)) {
      if (record.status === "pending") {
        const polled = yield* pollRelayHostRequest({
          relayUrl: endpoints.http,
          requestId: record.requestId,
          seed: keys.seed,
          hostKey: keys.publicKey,
        }).pipe(Effect.orElseSucceed(() => null));
        const remoteStatus = polled?.status === 200 ? polled.json?.status : undefined;
        if (
          remoteStatus === "approved" ||
          remoteStatus === "rejected" ||
          remoteStatus === "expired" ||
          remoteStatus === "cancelled" ||
          remoteStatus === "linked"
        ) {
          record = Object.assign({}, record, { status: remoteStatus });
          yield* writeLocalRelayHostRequest(directory, record).pipe(Effect.ignore);
        }
      }
      if (record.status === "approved") {
        const claimed = yield* claimRelayHostRequest({
          relayUrl: endpoints.http,
          requestId: record.requestId,
          seed: keys.seed,
          hostKey: keys.publicKey,
        }).pipe(Effect.orElseSucceed(() => null));
        if (
          claimed !== null &&
          claimed.status === 200 &&
          claimed.json !== null &&
          typeof claimed.json.accountId === "string" &&
          typeof claimed.json.issuer === "string" &&
          typeof claimed.json.accountKey === "string"
        ) {
          const signedInAt = yield* Clock.currentTimeMillis;
          yield* writeFileStringAtomically({
            filePath: path.join(directory, "account.json"),
            contents: `${encodeAccountFile({
              version: 1,
              relayUrl: endpoints.http,
              issuer: claimed.json.issuer,
              accountId: claimed.json.accountId,
              accountKey: claimed.json.accountKey,
              provider: "kinocode",
              signedInAt,
            })}\n`,
          });
          record = Object.assign({}, record, { status: "linked" as const, decidedAt: signedInAt });
          yield* writeLocalRelayHostRequest(directory, record).pipe(Effect.ignore);
          break;
        }
      }
      if (!isActiveRelayHostRequestStatus(record.status)) break;
      yield* Effect.sleep("3 seconds");
    }
  }

  const service = yield* ensureBackgroundServer(flags.baseDir);
  const statusCommand = yield* resolveHostCliHint("connect request status", flags.baseDir);
  yield* Console.log(
    flags.json
      ? toJson(record, { service })
      : [
          record.status === "linked"
            ? `Linked this machine to K3 Connect account ${ownerId}.`
            : `Asked to add this machine to K3 Connect account ${ownerId}.`,
          "",
          `  Relay              ${endpoints.http}`,
          `  Verification code  ${record.confirmationCode}`,
          `  Expires            ${formatIsoMillis(record.expiresAt)}`,
          "",
          ...(record.status === "linked"
            ? [service]
            : [
                "On a signed-in device, open K3 Connect settings, check that the code matches, and approve this host.",
                "It completes linking automatically once approved. This command can exit now.",
                service,
                `Check: \`${statusCommand}\``,
              ]),
        ].join("\n"),
  );
});

const requestStatusCommand = Command.make("status", {
  ...projectLocationFlags,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Show this machine's pending K3 Connect host request."),
  Command.withHandler((flags) =>
    runRelayCli(
      flags,
      Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const path = yield* Path.Path;
        const directory = relayStateDirectory(config.stateDir, path);
        const saved = yield* readLocalRelayHostRequest(directory);
        if (saved === null) {
          return yield* fail("No K3 Connect host request on this machine.");
        }
        const now = yield* Clock.currentTimeMillis;
        const record: LocalRelayHostRequest =
          isActiveRelayHostRequestStatus(saved.status) && saved.expiresAt <= now
            ? { ...saved, status: "expired" }
            : saved;
        yield* Console.log(
          flags.json
            ? toJson(record)
            : [
                `K3 Connect request for account ${record.ownerId}`,
                `  Status             ${record.status}`,
                `  Verification code  ${record.confirmationCode}`,
                `  Relay              ${record.relayUrl}`,
                `  Expires            ${formatIsoMillis(record.expiresAt)}`,
              ].join("\n"),
        );
      }),
      { quietLogs: true },
    ),
  ),
);

const requestCancelCommand = Command.make("cancel", {
  ...projectLocationFlags,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Cancel this machine's pending K3 Connect host request."),
  Command.withHandler((flags) =>
    runRelayCli(
      flags,
      Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const path = yield* Path.Path;
        const directory = relayStateDirectory(config.stateDir, path);
        const saved = yield* readLocalRelayHostRequest(directory);
        if (saved === null) {
          return yield* fail("No K3 Connect host request on this machine.");
        }
        let next = saved;
        if (isActiveRelayHostRequestStatus(saved.status)) {
          const identity = yield* ServerE2eeIdentity.ServerE2eeIdentity;
          const keys = yield* identity.getKeypair.pipe(
            Effect.mapError(
              (error) => new CliError.UserError({ cause: error, userMessage: error.message }),
            ),
          );
          const reply = yield* cancelRelayHostRequest({
            relayUrl: saved.relayUrl,
            requestId: saved.requestId,
            seed: keys.seed,
            hostKey: keys.publicKey,
          }).pipe(Effect.orElseSucceed(() => null));
          const now = yield* Clock.currentTimeMillis;
          const status = reply?.status === 200 ? "cancelled" : saved.status;
          next = { ...saved, status, decidedAt: now };
          yield* writeLocalRelayHostRequest(directory, next).pipe(Effect.ignore);
        }
        yield* Console.log(
          flags.json
            ? toJson(next)
            : next.status === "cancelled"
              ? "Request cancelled."
              : `The request is already ${next.status}.`,
        );
      }),
      { quietLogs: true },
    ),
  ),
);

const requestCommand = Command.make("request").pipe(
  Command.withDescription("Check or cancel a request made with `t3 connect --for`."),
  Command.withSubcommands([requestStatusCommand, requestCancelCommand]),
);

const relayConnectStatusCommand = Command.make("status", {
  ...projectLocationFlags,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Show K3 Connect status for this machine."),
  Command.withHandler((flags) =>
    runRelayCli(
      flags,
      Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const path = yield* Path.Path;
        const directory = relayStateDirectory(config.stateDir, path);
        const settings = yield* readServerSettingsFromDisk;
        const account = yield* readExistingAccount(directory);
        const pending = yield* readLocalRelayHostRequest(directory);
        if (flags.json) {
          yield* Console.log(
            formatJson({
              enabled: settings.relay.enabled,
              relayUrl: settings.relay.url,
              accountId: account?.accountId ?? null,
              provider: account?.provider ?? null,
              pendingRequest: pending,
            }),
          );
          return;
        }
        yield* Console.log(
          [
            "K3 Connect",
            `  Enabled   ${settings.relay.enabled ? "yes" : "no"}`,
            `  Relay     ${settings.relay.url}`,
            `  Account   ${account ? `${account.accountId} (${account.provider})` : "not linked"}`,
            ...(pending ? [`  Request   ${pending.status} (${pending.confirmationCode})`] : []),
          ].join("\n"),
        );
      }),
      { quietLogs: true },
    ),
  ),
);

export const k3ConnectCommand = Command.make("connect", {
  ...projectLocationFlags,
  for: forFlag,
  relay: relayFlag,
  wait: waitFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription(
    "Set up K3 Connect for this machine. Pass --for <accountId> on a headless server to request approval from a signed-in device.",
  ),
  Command.withExamples([
    {
      command: "t3 connect --for abcdef... --json",
      description:
        "Enroll a headless server into your K3 Connect account without storing credentials on the server.",
    },
    { command: "t3 connect request status", description: "Check pending enrollment status." },
    {
      command: "t3 connect status",
      description: "Show K3 Connect settings and account link state.",
    },
  ]),
  Command.withHandler((flags) =>
    runRelayCli(
      flags,
      Effect.gen(function* () {
        if (Option.isSome(flags.for)) {
          yield* runRequestEnrollment({
            baseDir: flags.baseDir,
            ownerId: flags.for.value,
            relay: flags.relay,
            wait: flags.wait,
            json: flags.json,
          });
          return;
        }
        const statusCommand = yield* resolveHostCliHint("connect status", flags.baseDir);
        const pairCommand = yield* resolveHostCliHint("pair", flags.baseDir);
        yield* Console.log(
          [
            "Open K3 Code desktop or web Settings → K3 Connect to sign in with Kinocode Cloud or configure a self-hosted k3-relay server.",
            `On a headless server, run \`t3 connect --for <accountId>\`, or \`${pairCommand}\` for direct pairing.`,
            `Check status: \`${statusCommand}\``,
          ].join("\n"),
        );
      }),
      { quietLogs: flags.json },
    ),
  ),
  Command.withSubcommands([relayConnectStatusCommand, requestCommand]),
);
