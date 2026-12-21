import {
  type K3RelayNotifyKinds,
  K3RelayNotifyKinds as K3RelayNotifyKindsSchema,
  K3RelayQuietCompletionProjects,
  type K3RelayNotifyRegistration,
  type K3RelayNotifyStatus,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientRequest } from "effect/http";

import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as HostProcess from "@t3tools/shared/HostProcess";
import {
  type NotifyActivity,
  type NotifyBot,
  type NotifyKind,
  newNotifyId,
  notifyKeyId,
  sealNotification,
} from "@t3tools/shared/notify";
import {
  decodeBase64url,
  encodeBase64url,
  relayHostId,
  relaySigningInput,
} from "@t3tools/shared/relay";

import * as ServerE2eeIdentity from "../../auth/ServerE2eeIdentity.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as ManagedLimits from "../../policy/managedLimits.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import * as ServerSettingsService from "../../serverSettings.ts";
import { relayEndpoints, signWithHostSeed } from "./hostRegistration.ts";
import * as RelayDeviceLedger from "./RelayDeviceLedger.ts";
import { relayStateDirectory } from "./RelayDeviceLedger.ts";

const PUSH_SEND_LABEL = "k3relay-v1/push-send";
const SEND_TIMEOUT = "10 seconds";
const TEST_MIN_INTERVAL_MS = 10_000;
const OWNER_ONLY = 0o600;

const RegisteredDevice = Schema.Struct({
  deviceId: Schema.String,
  publicKey: Schema.String,
  kinds: K3RelayNotifyKindsSchema,
  /** Projects whose finished runs this device asked not to hear about. Absent in older files. */
  quietCompletionProjects: Schema.optional(K3RelayQuietCompletionProjects),
  updatedAt: Schema.Number,
});
type RegisteredDevice = typeof RegisteredDevice.Type;

const NotifyFile = Schema.Struct({
  version: Schema.Literal(1),
  devices: Schema.Array(RegisteredDevice),
});
const decodeNotifyFile = Schema.decodeUnknownEffect(Schema.fromJsonString(NotifyFile));
const encodeNotifyFile = Schema.encodeEffect(Schema.fromJsonString(NotifyFile));

export class RelayNotifyError extends Schema.TaggedError<RelayNotifyError>()("RelayNotifyError", {
  reason: Schema.Literals(["invalid-key", "inactive-device", "too-many-requests", "storage"]),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return `K3 relay notification registration failed: ${this.reason}.`;
  }
}

/** What a sent notification came to at the relay. Logged by kind only, never with content. */
export type RelayNotifyDelivery =
  | "sent"
  | "relay-disabled"
  | "notifications-off"
  | "not-registered"
  | "kind-off"
  | "project-quiet"
  | "inactive-device"
  | "no-target"
  | "gone"
  | "failed";

/** Tests and security notices (`device`) reach every registered device, whatever it chose. */
const kindAllowed = (kinds: K3RelayNotifyKinds, kind: NotifyKind): boolean =>
  kind === "test" || kind === "device" ? true : kinds[kind];

/**
 * End-to-end encrypted notifications through the K3 relay (spec §13). Devices register their
 * notification key `Nk` here, inside the E2E channel; the host seals each notification to each
 * device's key and hands the envelope to the relay, signed with `Hk`. The relay and APNs / FCM
 * see only the envelope. Nothing happens while the relay or relay notifications are off.
 */
export class RelayNotifier extends Context.Service<
  RelayNotifier,
  {
    readonly register: (
      deviceId: string,
      registration: K3RelayNotifyRegistration,
    ) => Effect.Effect<K3RelayNotifyStatus, RelayNotifyError>;
    readonly status: (deviceId: string) => Effect.Effect<K3RelayNotifyStatus>;
    readonly unregister: (deviceId: string) => Effect.Effect<boolean, RelayNotifyError>;
    readonly registeredDeviceIds: Effect.Effect<ReadonlySet<string>>;
    /** Seals one notification for every active device that wants this kind, and sends them. */
    readonly notify: (input: {
      readonly kind: Exclude<NotifyKind, "test" | "device" | "activity">;
      readonly threadId: string;
      /** The thread's project, so a device that keeps it quiet is not told a run finished. */
      readonly projectId?: string;
      /** Optional E2E-encrypted thread title shown in the notification header. */
      readonly title?: string;
      /** Optional E2E-encrypted summary or question excerpt shown in the notification body. */
      readonly text?: string;
      /** Optional runtime request id for inline reply from notifications. */
      readonly requestId?: string;
      /** Optional primary question id when replying to a structured user_input prompt. */
      readonly questionId?: string;
      /** Optional bot metadata when the thread belongs to a bot. */
      readonly bot?: NotifyBot;
    }) => Effect.Effect<ReadonlyArray<RelayNotifyDelivery>>;
    /** Tells every active, registered device that a device joined by introduction. */
    readonly notifyIntroduction: Effect.Effect<ReadonlyArray<RelayNotifyDelivery>>;
    /** 作業状況を望む、登録済みの端末。ホストで通知が切られていれば空。 */
    readonly activityDeviceIds: Effect.Effect<ReadonlyArray<string>>;
    /** 作業状況を望んで登録した端末の ID。RelayActivityWatcher が、すぐに今の状態を送る。 */
    readonly activityRegistrations: Stream.Stream<string>;
    /** 作業状況の集約を 1 台に送る。間引きは呼ぶ側（RelayActivityWatcher）が受け持つ。 */
    readonly sendActivity: (
      deviceId: string,
      input: { readonly threadId: string | undefined; readonly activity: NotifyActivity },
    ) => Effect.Effect<RelayNotifyDelivery>;
    /** A test notification to the asking device only. */
    readonly sendTest: (deviceId: string) => Effect.Effect<RelayNotifyDelivery, RelayNotifyError>;
  }
>()("t3/relay/k3relay/RelayNotifier") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const settingsService = yield* ServerSettingsService.ServerSettingsService;
  const managedPolicy = yield* ManagedPolicy.ManagedPolicy;
  const identity = yield* ServerE2eeIdentity.ServerE2eeIdentity;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const ledger = yield* RelayDeviceLedger.RelayDeviceLedger;
  const http = yield* HttpClient.HttpClient;
  const platform = yield* HostProcess.Platform;
  const fileContext = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const policyAllowed = ManagedLimits.allowsRelay(managedPolicy);
  const filePath = path.join(relayStateDirectory(config.stateDir, path), "notify.json");
  const lock = yield* Semaphore.make(1);
  const lastTest = new Map<string, number>();
  const activityRegistrations = yield* PubSub.unbounded<string>();

  const load = Effect.gen(function* () {
    if (!(yield* fs.exists(filePath))) return new Map<string, RegisteredDevice>();
    const file = yield* decodeNotifyFile(yield* fs.readFileString(filePath));
    return new Map(file.devices.map((device) => [device.deviceId, device]));
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not read K3 relay notification registrations", cause).pipe(
        Effect.as(new Map<string, RegisteredDevice>()),
      ),
    ),
  );
  let devices = yield* load;
  let pendingRemoval = false;

  const save = Effect.fn("RelayNotifier.save")(
    function* (next: Map<string, RegisteredDevice>) {
      const contents = yield* encodeNotifyFile({ version: 1, devices: [...next.values()] });
      if (platform !== "win32" && (yield* fs.exists(filePath)))
        yield* fs.chmod(filePath, OWNER_ONLY);
      yield* writeFileStringAtomically({ filePath, contents: `${contents}\n` });
      devices = next;
      pendingRemoval = false;
    },
    Effect.provide(fileContext),
    Effect.mapError((cause) => new RelayNotifyError({ reason: "storage", cause })),
    Effect.uninterruptible,
  );

  const hostEnabled = settingsService.getSettings.pipe(
    Effect.map(
      (settings) => policyAllowed && settings.relay.enabled && settings.relay.notifications,
    ),
    Effect.orElseSucceed(() => false),
  );

  const statusOf = (device: RegisteredDevice | undefined) =>
    Effect.map(hostEnabled, (enabled) => ({
      registered: device !== undefined,
      keyId: device === undefined ? null : notifyKeyId(decodeBase64url(device.publicKey, 32)!),
      kinds: device?.kinds ?? null,
      quietCompletionProjects: device?.quietCompletionProjects ?? [],
      hostEnabled: enabled,
    }));

  const isActive = (deviceId: string) =>
    ledger.get(deviceId).pipe(
      Effect.map((device) => device?.status === "active"),
      Effect.orElseSucceed(() => false),
    );

  const register = Effect.fn("RelayNotifier.register")(function* (
    deviceId: string,
    registration: K3RelayNotifyRegistration,
  ) {
    const publicKey = decodeBase64url(registration.publicKey, 32);
    // notifyKeyId refuses keys of the wrong length; a low-order key fails at the first seal.
    if (publicKey === null) return yield* new RelayNotifyError({ reason: "invalid-key" });
    if (!(yield* isActive(deviceId))) {
      return yield* new RelayNotifyError({ reason: "inactive-device" });
    }
    const next: RegisteredDevice = {
      deviceId,
      publicKey: encodeBase64url(publicKey),
      kinds: registration.kinds,
      quietCompletionProjects: registration.quietCompletionProjects ?? [],
      updatedAt: yield* Clock.currentTimeMillis,
    };
    yield* lock.withPermit(Effect.suspend(() => save(new Map(devices).set(deviceId, next))));
    if (next.kinds.activity) yield* PubSub.publish(activityRegistrations, deviceId);
    return yield* statusOf(next);
  });

  const unregister = (deviceId: string) =>
    lock.withPermit(
      Effect.suspend(() => {
        // 解除時は保存に失敗しても配信を止め、次の解除要求で保存を再試行する。
        if (devices.delete(deviceId)) pendingRemoval = true;
        return pendingRemoval ? Effect.as(save(devices), true) : Effect.succeed(false);
      }),
    );

  /** One envelope to one device, signed by `Hk`. */
  const deliver = Effect.fn("RelayNotifier.deliver")(function* (
    device: RegisteredDevice,
    kind: NotifyKind,
    threadId: string | undefined,
    projectId: string | undefined,
    activity?: NotifyActivity,
    content?: {
      readonly title?: string | undefined;
      readonly text?: string | undefined;
      readonly requestId?: string | undefined;
      readonly questionId?: string | undefined;
      readonly bot?: NotifyBot | undefined;
    },
  ) {
    const settings = yield* settingsService.getSettings.pipe(Effect.orElseSucceed(() => null));
    if (settings === null || !policyAllowed || !settings.relay.enabled) {
      return "relay-disabled" as const;
    }
    if (!settings.relay.notifications) return "notifications-off" as const;
    if (!kindAllowed(device.kinds, kind)) return "kind-off" as const;
    // Only a finished run is held back: what the bot cannot go on without still arrives.
    if (
      kind === "completed" &&
      projectId !== undefined &&
      device.quietCompletionProjects?.some((quiet) => quiet === projectId) === true
    ) {
      return "project-quiet" as const;
    }
    if (!(yield* isActive(device.deviceId))) return "inactive-device" as const;
    const endpoints = relayEndpoints(settings.relay.url);
    const publicKey = decodeBase64url(device.publicKey, 32);
    if (endpoints === null || publicKey === null) return "failed" as const;
    const now = yield* Clock.currentTimeMillis;
    const envelope = yield* Effect.try({
      try: () =>
        sealNotification({
          recipientPublicKey: publicKey,
          payload: {
            v: 1,
            id: newNotifyId(),
            ts: now,
            kind,
            env: environmentId,
            ...(threadId === undefined ? {} : { thread: threadId }),
            ...(content?.title === undefined ? {} : { title: content.title }),
            ...(content?.text === undefined ? {} : { text: content.text }),
            ...(content?.requestId === undefined ? {} : { requestId: content.requestId }),
            ...(content?.questionId === undefined ? {} : { questionId: content.questionId }),
            ...(content?.bot === undefined ? {} : { bot: content.bot }),
            ...(activity === undefined ? {} : { activity }),
          },
        }),
      catch: () => "seal-failed" as const,
    }).pipe(Effect.orElseSucceed(() => null));
    if (envelope === null) return "failed" as const;
    const keypair = yield* identity.getKeypair.pipe(Effect.orElseSucceed(() => null));
    if (keypair === null) return "failed" as const;
    const hostId = relayHostId(keypair.publicKey);
    const nonce = newNotifyId();
    const sig = signWithHostSeed(
      keypair.seed,
      relaySigningInput(PUSH_SEND_LABEL, hostId, device.deviceId, String(now), nonce, envelope),
    );
    const response = yield* http
      .execute(
        HttpClientRequest.post(`${endpoints.http}/v1/push/send`).pipe(
          HttpClientRequest.bodyJsonUnsafe({
            hostId,
            deviceId: device.deviceId,
            ts: now,
            nonce,
            envelope: encodeBase64url(envelope),
            sig: encodeBase64url(sig),
          }),
        ),
      )
      .pipe(
        Effect.timeout(SEND_TIMEOUT),
        Effect.orElseSucceed(() => null),
      );
    if (response === null) return "failed" as const;
    if (response.status === 200) return "sent" as const;
    if (response.status === 404) return "no-target" as const;
    if (response.status === 410) return "gone" as const;
    return "failed" as const;
  });

  const environmentId = yield* environment.getEnvironmentId;

  const broadcast = Effect.fn("RelayNotifier.broadcast")(function* (
    kind: Exclude<NotifyKind, "test" | "activity">,
    threadId: string | undefined,
    projectId: string | undefined,
    content?: {
      readonly title?: string | undefined;
      readonly text?: string | undefined;
      readonly requestId?: string | undefined;
      readonly questionId?: string | undefined;
      readonly bot?: NotifyBot | undefined;
    },
  ) {
    if (!(yield* hostEnabled)) return [];
    const targets = [...devices.values()];
    const results = yield* Effect.forEach(
      targets,
      (device) => deliver(device, kind, threadId, projectId, undefined, content),
      { concurrency: 4 },
    );
    yield* Effect.logDebug("K3 relay notifications", { kind, results });
    return results;
  });

  const notify: RelayNotifier["Service"]["notify"] = (input) =>
    broadcast(input.kind, input.threadId, input.projectId, {
      title: input.title,
      text: input.text,
      requestId: input.requestId,
      questionId: input.questionId,
      bot: input.bot,
    });

  const sendTest = Effect.fn("RelayNotifier.sendTest")(function* (deviceId: string) {
    const now = yield* Clock.currentTimeMillis;
    const last = lastTest.get(deviceId);
    if (last !== undefined && now - last < TEST_MIN_INTERVAL_MS) {
      return yield* new RelayNotifyError({ reason: "too-many-requests" });
    }
    lastTest.set(deviceId, now);
    const device = devices.get(deviceId);
    if (device === undefined) return "not-registered" as const;
    return yield* deliver(device, "test", undefined, undefined);
  });

  return RelayNotifier.of({
    register,
    status: Effect.fn("RelayNotifier.status")(function* (deviceId: string) {
      return yield* statusOf(devices.get(deviceId));
    }),
    unregister,
    registeredDeviceIds: Effect.sync(() => new Set(devices.keys())),
    notify,
    notifyIntroduction: broadcast("device", undefined, undefined),
    activityDeviceIds: Effect.gen(function* () {
      if (!(yield* hostEnabled)) return [];
      return [...devices.values()]
        .filter((device) => device.kinds.activity)
        .map((device) => device.deviceId);
    }),
    activityRegistrations: Stream.fromPubSub(activityRegistrations),
    sendActivity: Effect.fn("RelayNotifier.sendActivity")(function* (deviceId, input) {
      const device = devices.get(deviceId);
      if (device === undefined) return "not-registered" as const;
      return yield* deliver(device, "activity", input.threadId, undefined, input.activity);
    }),
    sendTest,
  });
});

export const layer = Layer.effect(RelayNotifier, make).pipe(Layer.provide(RelayDeviceLedger.layer));
