import {
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  SecretProviderId,
  SecretProviderKind,
  type ServerSettings,
} from "@t3tools/contracts";
import { it as effectIt } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { registerBundledK3Agent } from "./bundledK3Agent.ts";
import { registerInstalledProviders } from "./installedProviders.ts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { describe, expect, it } from "vite-plus/test";
import { ServerSettingsService } from "../serverSettings.ts";
import {
  deriveProviderInstanceConfigMap,
  layerSettingsWatcher,
} from "./ProviderInstanceRegistryHydration.ts";
import { ProviderInstanceRegistryMutator } from "./ProviderInstanceRegistryMutator.ts";

const projectId = ProjectId.make("project-a");
const instanceId = ProviderInstanceId.make("codex_work");

effectIt.effect("インストール済みのCLIだけを登録し、無効化・削除・別名登録を維持する", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = yield* fs.makeTempDirectoryScoped();
    const settings = yield* ServerSettingsService;
    const windows = (yield* HostProcess.Platform) === "win32";
    for (const name of ["k3-agent", "qwen", "opencode", "agy", "gemini", "command-code", "od"]) {
      const file = path.join(dir, windows ? name + ".cmd" : name);
      yield* fs.writeFileString(file, "");
      yield* fs.chmod(file, 0o755);
    }
    const scan = registerInstalledProviders(dir).pipe(
      Effect.provideService(HostProcess.Environment, { PATH: dir }),
    );
    yield* scan;
    const all = (yield* settings.getSettings).providerInstances;
    expect(Object.keys(all).sort()).toEqual([
      "acpRegistry_k3_agent",
      "antigravity",
      "local-command-code",
      "local-qwen-code",
      "opencode",
      ...(windows ? ["opendesign"] : []),
      "work",
    ]);
    expect(all[ProviderInstanceId.make("local-command-code")]?.config).toMatchObject({
      source: "local",
      commandArgs: ["acp"],
    });
    expect(all[ProviderInstanceId.make("antigravity")]?.enabled).toBe(false);
    expect(all[ProviderInstanceId.make("opencode")]?.enabled).toBe(true);
    const k3 = ProviderInstanceId.make("acpRegistry_k3_agent");
    expect(all[k3]).toMatchObject({
      displayName: "K3 Agent",
      driver: "acpRegistry",
      enabled: true,
      config: { source: "local", commandArgs: ["acp", "--local-tools"] },
    });
    const qwen = ProviderInstanceId.make("local-qwen-code");
    expect(all[qwen]?.config).toMatchObject({
      source: "local",
      commandArgs: ["--acp", "--experimental-skills"],
    });
    yield* settings.updateProviderInstance({ operation: "remove", instanceId: qwen });
    yield* scan;
    expect((yield* settings.getSettings).providerInstances[qwen]).toBeUndefined();
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Layer.merge(
        NodeServices.layer,
        ServerSettingsService.layerTest({
          providerInstances: {
            [ProviderInstanceId.make("antigravity")]: {
              driver: ProviderDriverKind.make("antigravity"),
              enabled: false,
            },
            [ProviderInstanceId.make("work")]: {
              driver: ProviderDriverKind.make("acpRegistry"),
              config: { agentId: "gemini" },
            },
          },
        }),
      ),
    ),
  ),
);

function settingsWith(overrides: Partial<ServerSettings>): ServerSettings {
  return { ...DEFAULT_SERVER_SETTINGS, ...overrides };
}

effectIt.effect("会員キーがあるときだけ同梱の K3 Agent を登録し、削除は維持する", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped();
    const settings = yield* ServerSettingsService;
    const id = ProviderInstanceId.make("acpRegistry_k3_agent");
    const read = Effect.map(settings.getSettings, (all) => all.providerInstances[id]);
    const register = (version: string) =>
      registerBundledK3Agent(dir, `/app/${version}/dist/k3-bundled-agent.mjs`);

    yield* register("1");
    expect(yield* read).toBeUndefined();

    yield* settings.updateProviderInstance({
      operation: "create",
      instanceId: ProviderInstanceId.make("api_kinocode"),
      instance: {
        driver: ProviderDriverKind.make("opencode"),
        enabled: true,
        environment: [{ name: "K3_API_SERVICE_KEY", value: "member-key", sensitive: true }],
      },
    });
    yield* register("1");
    yield* register("2");
    expect((yield* read)?.config).toMatchObject({
      commandArgs: ["/app/2/dist/k3-bundled-agent.mjs", "acp", "--local-tools"],
    });

    yield* settings.updateProviderInstance({ operation: "remove", instanceId: id });
    yield* register("2");
    expect(yield* read).toBeUndefined();
  }).pipe(
    Effect.scoped,
    Effect.provide(ServerSettingsService.layerTest().pipe(Layer.provideMerge(NodeServices.layer))),
  ),
);

describe("deriveProviderInstanceConfigMap", () => {
  it("K3 Connect の会員キーを、安全に渡せるときだけ K3 Agent に渡す", () => {
    const agentId = ProviderInstanceId.make("acpRegistry_k3_agent");
    const apiId = ProviderInstanceId.make("api_kinocode");
    const api = {
      driver: ProviderDriverKind.make("opencode"),
      enabled: true,
      config: { apiService: { id: "kinocode", baseUrl: "https://ai-runner.kinocode.jp/v1" } },
      environment: [{ name: "K3_API_SERVICE_KEY", value: "member-key", sensitive: true }],
    };
    const derive = ({
      commandPath = "C:\\npm\\k3-agent.cmd",
      apiInstance = api,
      host = {},
      projectEnabled = false,
    } = {}) =>
      deriveProviderInstanceConfigMap(
        {
          ...DEFAULT_SERVER_SETTINGS,
          providerInstances: {
            [agentId]: {
              driver: ProviderDriverKind.make("acpRegistry"),
              config: { source: "local", commandPath },
            },
            [apiId]: apiInstance,
          },
          projectSettingsOverrides: projectEnabled
            ? { [projectId]: { providerInstances: { [apiId]: { enabled: true } } } }
            : {},
        },
        host,
      )[agentId]?.environment;

    expect(derive()).toEqual([{ name: "K3_AGENT_KEY", value: "member-key", sensitive: true }]);
    expect(derive({ commandPath: "/usr/local/bin/other-agent" })).toBeUndefined();
    expect(derive({ host: { K3_AGENT_KEY: "own-key" } })).toBeUndefined();
    expect(derive({ apiInstance: { ...api, enabled: false } })).toBeUndefined();
    expect(
      derive({ apiInstance: { ...api, enabled: false }, projectEnabled: true }),
    ).toBeUndefined();
    expect(
      derive({
        apiInstance: {
          ...api,
          config: { apiService: { id: "kinocode", baseUrl: "https://example.com/v1" } },
        },
      }),
    ).toBeUndefined();
  });

  it("turns a machine-disabled instance on when a project enables it", () => {
    const settings = settingsWith({
      providerInstances: {
        [instanceId]: { driver: ProviderDriverKind.make("codex"), enabled: false },
      },
      projectSettingsOverrides: {
        [projectId]: { providerInstances: { [instanceId]: { enabled: true } } },
      },
    });

    const merged = deriveProviderInstanceConfigMap(settings);

    expect(merged[instanceId]).toEqual({ driver: ProviderDriverKind.make("codex"), enabled: true });
  });

  it("ignores a project override that disables an instance, leaving the machine's config in charge", () => {
    const settings = settingsWith({
      providerInstances: {
        [instanceId]: { driver: ProviderDriverKind.make("codex"), enabled: true },
      },
      projectSettingsOverrides: {
        [projectId]: { providerInstances: { [instanceId]: { enabled: false } } },
      },
    });

    const merged = deriveProviderInstanceConfigMap(settings);

    expect(merged[instanceId]).toBe(settings.providerInstances[instanceId]);
  });
});

describe("layerSettingsWatcher", () => {
  const provider = (label: string) => ({
    [SecretProviderId.make("personal")]: {
      kind: SecretProviderKind.make("one_password"),
      label,
      config: { account: "my" },
    },
  });

  const watch = (initial: ServerSettings | undefined) =>
    Effect.gen(function* () {
      const changes = yield* Queue.unbounded<ServerSettings>();
      const reconciled = yield* Queue.unbounded<void>();
      let reloads = 0;
      const mutator = Layer.succeed(ProviderInstanceRegistryMutator, {
        reconcile: () => Queue.offer(reconciled, undefined),
        reloadSecrets: () => Effect.sync(() => void reloads++),
        rebuild: () => Effect.void,
        applySecret: () => Effect.succeed([]),
      });
      yield* Layer.build(
        layerSettingsWatcher(Stream.fromQueue(changes), initial).pipe(Layer.provide(mutator)),
      );
      return {
        reloads: () => reloads,
        // Changes run one at a time, so the repeat's reconcile means the first one's reload decision is done.
        change: (settings: ServerSettings) =>
          Queue.offerAll(changes, [settings, settings]).pipe(
            Effect.andThen(Queue.take(reconciled)),
            Effect.andThen(Queue.take(reconciled)),
          ),
      };
    });

  effectIt.effect(
    "retries unreadable secrets when a secret provider changes, not when it is renamed",
    () =>
      Effect.gen(function* () {
        const settings = yield* ServerSettingsService;
        const { reloads, change } = yield* watch(yield* settings.getSettings);

        yield* change(yield* settings.updateSettings({ secretProviders: provider("Personal") }));
        expect(reloads()).toBe(1);

        // A label is not read by any vault, so renaming a provider retries nothing.
        yield* change(yield* settings.updateSettings({ secretProviders: provider("Renamed") }));
        expect(reloads()).toBe(1);
      }).pipe(Effect.scoped, Effect.provide(ServerSettingsService.layerTest())),
  );
});
