import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { type K3RelayHostState, ProjectId, ThreadId } from "@t3tools/contracts";
import { assert, describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import { botNotificationImageTag, hpkeGenerateKeyPair } from "@t3tools/shared/notify";
import { encodeBase64url, relayDeviceId } from "@t3tools/shared/relay";
import { generateDeviceKeypair, layerE2eeCrypto } from "@t3tools/shared/socketE2ee";

import { ServerConfig } from "../../config.ts";
import type { AgentAwarenessThread } from "../../orchestration-v2/ProjectionStore.ts";
import * as ServerSettings from "../../serverSettings.ts";
import {
  layerK3RelayTestHost as layerHost,
  startK3RelayTestRelay as startRelay,
} from "./k3relayHost.testkit.ts";
import * as RelayConnector from "./RelayConnector.ts";
import * as RelayDeviceLedger from "./RelayDeviceLedger.ts";
import * as RelayNotifier from "./RelayNotifier.ts";
import { alertKeyOf, buildNotifyBot, notifyKindOfPhase } from "./RelayNotifyWatcher.ts";

const layerTest = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, layerE2eeCrypto);

const awaitState = (predicate: (state: K3RelayHostState) => boolean) =>
  Effect.flatMap(RelayConnector.RelayConnector, (connector) =>
    connector.changes.pipe(
      Stream.filter(predicate),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
      Effect.timeout("20 seconds"),
    ),
  );

const ALL = { approval: true, input: true, completed: true, failed: true, activity: true };

/** A device the ledger approved, as pairing leaves it. */
const approvedDevice = Effect.gen(function* () {
  const ledger = yield* RelayDeviceLedger.RelayDeviceLedger;
  const keypair = yield* generateDeviceKeypair("ed25519");
  yield* ledger.add({
    alg: "ed25519",
    publicKey: keypair.publicKey,
    name: "Test phone",
    now: yield* Clock.currentTimeMillis,
  });
  return relayDeviceId("ed25519", keypair.publicKey);
});

describe("RelayNotifier", () => {
  it.live("保存に失敗した登録を残さず、解除失敗時は配信を止めて再試行できる", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig;
      const target = path.join(
        RelayDeviceLedger.relayStateDirectory(config.stateDir, path),
        "notify.json",
      );
      const notifier = yield* RelayNotifier.RelayNotifier;
      const first = yield* approvedDevice;
      const second = yield* approvedDevice;
      const registration = {
        publicKey: encodeBase64url(hpkeGenerateKeyPair().publicKey),
        kinds: ALL,
      };

      yield* fs.makeDirectory(target);
      expect((yield* Effect.flip(notifier.register(first, registration))).reason).toBe("storage");
      expect((yield* notifier.status(first)).registered).toBe(false);
      yield* fs.remove(target);
      yield* notifier.register(second, registration);
      expect(yield* fs.readFileString(target)).not.toContain(first);
      expect(yield* notifier.registeredDeviceIds).toEqual(new Set([second]));

      yield* fs.rename(target, target + ".saved");
      yield* fs.makeDirectory(target);
      expect((yield* Effect.flip(notifier.unregister(second))).reason).toBe("storage");
      expect((yield* notifier.status(second)).registered).toBe(false);
      yield* fs.remove(target);
      yield* fs.rename(target + ".saved", target);
      expect(yield* notifier.unregister(second)).toBe(true);
      expect(yield* fs.readFileString(target)).not.toContain(second);
      expect(yield* notifier.unregister(second)).toBe(false);
    }).pipe(
      Effect.provide(
        layerHost({ relayUrl: "ws://127.0.0.1:1", enabled: false }).pipe(Layer.provide(layerTest)),
      ),
    ),
  );

  it.live("registers only active devices and only valid keys", () =>
    Effect.gen(function* () {
      const { url } = yield* startRelay;
      yield* Effect.gen(function* () {
        yield* awaitState((state) => state.status === "connected");
        const notifier = yield* RelayNotifier.RelayNotifier;
        const deviceId = yield* approvedDevice;
        const nk = hpkeGenerateKeyPair();
        const status = yield* notifier.register(deviceId, {
          publicKey: encodeBase64url(nk.publicKey),
          kinds: ALL,
        });
        expect(status).toMatchObject({ registered: true, hostEnabled: true, kinds: ALL });
        expect(yield* notifier.registeredDeviceIds).toEqual(new Set([deviceId]));

        const badKey = yield* Effect.flip(
          notifier.register(deviceId, { publicKey: "too-short", kinds: ALL }),
        );
        expect(badKey.reason).toBe("invalid-key");
        const stranger = yield* Effect.flip(
          notifier.register("a".repeat(32), {
            publicKey: encodeBase64url(nk.publicKey),
            kinds: ALL,
          }),
        );
        expect(stranger.reason).toBe("inactive-device");

        // Revoking forgets the key, and its device is not notified again.
        yield* (yield* RelayConnector.RelayConnector).revokeDevice(deviceId);
        expect((yield* notifier.status(deviceId)).registered).toBe(false);
        expect(
          (yield* (yield* RelayConnector.RelayConnector).state).devices.find(
            (device) => device.deviceId === deviceId,
          ),
        ).toMatchObject({ status: "revoked", notifications: false });
        expect(yield* notifier.notify({ kind: "approval", threadId: "t-1" })).toEqual([]);
      }).pipe(Effect.provide(layerHost({ relayUrl: url })));
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("sends nothing while relay notifications are off, and respects each device's kinds", () =>
    Effect.gen(function* () {
      const { url } = yield* startRelay;
      yield* Effect.gen(function* () {
        yield* awaitState((state) => state.status === "connected");
        const notifier = yield* RelayNotifier.RelayNotifier;
        const settings = yield* ServerSettings.ServerSettingsService;
        const deviceId = yield* approvedDevice;
        yield* notifier.register(deviceId, {
          publicKey: encodeBase64url(hpkeGenerateKeyPair().publicKey),
          kinds: { ...ALL, completed: false },
        });
        // Registered with the host, but no push token at the relay yet.
        expect(yield* notifier.notify({ kind: "approval", threadId: "t-1" })).toEqual([
          "no-target",
        ]);
        expect(yield* notifier.notify({ kind: "completed", threadId: "t-1" })).toEqual([
          "kind-off",
        ]);
        expect(yield* notifier.activityDeviceIds).toEqual([deviceId]);
        expect(
          yield* notifier.sendActivity(deviceId, {
            threadId: "t-1",
            activity: { active: 1, attention: 0, rows: [{ thread: "t-1", phase: "running" }] },
          }),
        ).toBe("no-target");
        // A device joining by introduction is told to every device, whatever it chose.
        yield* notifier.register(deviceId, {
          publicKey: encodeBase64url(hpkeGenerateKeyPair().publicKey),
          kinds: {
            approval: false,
            input: false,
            completed: false,
            failed: false,
            activity: false,
          },
        });
        expect(yield* notifier.notifyIntroduction).toEqual(["no-target"]);
        expect(yield* notifier.activityDeviceIds).toEqual([]);

        yield* settings.updateSettings({ relay: { notifications: false } });
        expect(yield* notifier.notify({ kind: "approval", threadId: "t-1" })).toEqual([]);
        expect(yield* notifier.activityDeviceIds).toEqual([]);
        expect((yield* notifier.status(deviceId)).hostEnabled).toBe(false);
        // Turning notifications off does not drop the relay connection.
        expect((yield* (yield* RelayConnector.RelayConnector).state).status).toBe("connected");

        yield* settings.updateSettings({ relay: { notifications: true, enabled: false } });
        expect(yield* notifier.notify({ kind: "approval", threadId: "t-1" })).toEqual([]);
      }).pipe(Effect.provide(layerHost({ relayUrl: url })));
    }).pipe(Effect.provide(layerTest)),
  );
});

describe("a project a device keeps quiet", () => {
  it.live("is not told that a run finished, but still hears of what it cannot go on without", () =>
    Effect.gen(function* () {
      const { url } = yield* startRelay;
      yield* Effect.gen(function* () {
        yield* awaitState((state) => state.status === "connected");
        const notifier = yield* RelayNotifier.RelayNotifier;
        const deviceId = yield* approvedDevice;
        const quiet = ProjectId.make("project-quiet");
        const publicKey = encodeBase64url(hpkeGenerateKeyPair().publicKey);
        const status = yield* notifier.register(deviceId, {
          publicKey,
          kinds: ALL,
          quietCompletionProjects: [quiet],
        });
        expect(status.quietCompletionProjects).toEqual([quiet]);

        // Registered with the host, but no push token at the relay yet, so "no-target" is
        // what a notification that is not held back comes to.
        expect(
          yield* notifier.notify({ kind: "completed", threadId: "t-1", projectId: quiet }),
        ).toEqual(["project-quiet"]);
        expect(
          yield* notifier.notify({ kind: "completed", threadId: "t-1", projectId: "other" }),
        ).toEqual(["no-target"]);
        expect(yield* notifier.notify({ kind: "completed", threadId: "t-1" })).toEqual([
          "no-target",
        ]);
        for (const kind of ["approval", "input", "failed"] as const) {
          expect(yield* notifier.notify({ kind, threadId: "t-1", projectId: quiet })).toEqual([
            "no-target",
          ]);
        }

        // Registering again without the list, as an older device does, ends the quiet.
        const again = yield* notifier.register(deviceId, { publicKey, kinds: ALL });
        expect(again.quietCompletionProjects).toEqual([]);
        expect(
          yield* notifier.notify({ kind: "completed", threadId: "t-1", projectId: quiet }),
        ).toEqual(["no-target"]);
      }).pipe(Effect.provide(layerHost({ relayUrl: url })));
    }).pipe(Effect.provide(layerTest)),
  );
});

describe("which thread changes notify", () => {
  const thread = (overrides: Partial<AgentAwarenessThread>) =>
    ({
      id: ThreadId.make("thread-1"),
      updatedAt: DateTime.makeUnsafe("2026-11-25T00:00:00.000Z"),
      pendingRuntimeRequest: null,
      latestRunId: "run-1",
      ...overrides,
    }) as unknown as AgentAwarenessThread;

  it("maps waiting and finished phases, and nothing else", () => {
    expect(notifyKindOfPhase("waiting_for_approval")).toBe("approval");
    expect(notifyKindOfPhase("waiting_for_input")).toBe("input");
    expect(notifyKindOfPhase("completed")).toBe("completed");
    expect(notifyKindOfPhase("failed")).toBe("failed");
    for (const phase of ["starting", "running", "stale"] as const) {
      expect(notifyKindOfPhase(phase)).toBeNull();
    }
  });

  it("keys an alert by its request or its run, so one wait is one notification", () => {
    const waiting = thread({
      pendingRuntimeRequest: { id: "req-1", kind: "command" },
    } as unknown as Partial<AgentAwarenessThread>);
    expect(alertKeyOf("approval", waiting)).toBe("approval:req-1");
    const next = thread({
      pendingRuntimeRequest: { id: "req-2", kind: "command" },
    } as unknown as Partial<AgentAwarenessThread>);
    assert.notStrictEqual(alertKeyOf("approval", next), alertKeyOf("approval", waiting));
    expect(alertKeyOf("completed", thread({}))).toBe("completed:run-1");
    expect(alertKeyOf("completed", thread({ latestRunId: "run-2" } as never))).toBe(
      "completed:run-2",
    );
  });

  it("builds bot notification metadata from custom icons or deterministic defaults", () => {
    expect(
      buildNotifyBot(
        { id: "bot_neko" as never, name: "Neko Bot" },
        {
          projectIcon: {
            kind: "lucide",
            name: "bot-orb",
            color: "violet",
            eyeColor: "#00e5ff",
            bodyColor: "gray",
          },
          faviconPath: ".t3/bot-icon-old.png" as never,
        },
      ),
    ).toEqual({
      id: "bot_neko",
      name: "Neko Bot",
      icon: "bot-orb",
      color: "violet",
      eyeColor: "#00e5ff",
      bodyColor: "gray",
    });

    const uploaded = buildNotifyBot(
      { id: "bot_custom" as never, name: "Custom" },
      { projectIcon: null, faviconPath: ".t3/bot-icon-42.png" as never },
    );
    expect(uploaded.imageTag).toBe(botNotificationImageTag(".t3/bot-icon-42.png"));

    const svgUploaded = buildNotifyBot(
      { id: "bot_svg" as never, name: "Vector" },
      { projectIcon: null, faviconPath: ".t3/bot-icon-42.svg" as never },
    );
    expect(svgUploaded.imageTag).toBeUndefined();

    expect(
      buildNotifyBot(
        { id: "bot_rocket" as never, name: "Rocket" },
        { projectIcon: { kind: "emoji", emoji: "🚀" }, faviconPath: null },
      ),
    ).toEqual({ id: "bot_rocket", name: "Rocket", emoji: "🚀" });

    expect(
      buildNotifyBot(
        { id: "bot_mono" as never, name: "Ops Bot" },
        { projectIcon: { kind: "monogram", text: "OP", color: "emerald" }, faviconPath: null },
      ),
    ).toEqual({ id: "bot_mono", name: "Ops Bot", monogram: "OP", color: "emerald" });

    const fallback = buildNotifyBot({ id: "bot_default" as never, name: "Helper" }, null);
    expect(fallback.id).toBe("bot_default");
    expect(fallback.name).toBe("Helper");
    expect(fallback.icon).toMatch(/^bot-/);
    expect(fallback.color).toBeTruthy();
    expect(fallback.imageTag).toBeUndefined();
  });
});
