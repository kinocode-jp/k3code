import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderInstanceConfig,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveCommandPath } from "@t3tools/shared/shell";
import { resolveOpenDesignLaunch } from "@t3tools/provider-opendesign/server";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { ServerSettingsService } from "../serverSettings.ts";
import { disallowedDriverReason, providerHostEnvironment } from "../policy/managedProviders.ts";

// 外部の配布情報で起動コマンドが変わらないよう、検出対象と引数を固定する。
const localAgents = [
  ["amp-acp", "amp-acp", "Amp", []],
  ["auggie", "auggie", "Auggie CLI", ["--acp"]],
  ["autohand", "autohand", "Autohand Code", ["--acp"]],
  ["cline", "cline", "Cline", ["--acp"]],
  ["codebuddy-code", "codebuddy", "Codebuddy Code", ["--acp"]],
  ["command-code", "command-code", "Command Code", ["acp"]],
  ["corust-agent", "corust-agent-acp", "Corust Agent", []],
  ["crow-cli", "crow-cli", "crow-cli", ["acp"]],
  ["cursor", "cursor-agent", "Cursor", ["acp"]],
  ["deepagents", "deepagents-acp", "DeepAgents", []],
  ["devin", "devin", "Devin", ["acp"]],
  ["dimcode", "dimcode", "DimCode", ["acp"]],
  ["factory-droid", "droid", "Factory Droid", ["exec", "--output-format", "acp-daemon"]],
  ["fast-agent", "fast-agent-acp", "fast-agent", ["-x"]],
  ["gemini", "gemini", "Gemini CLI", ["--acp"]],
  ["github-copilot-cli", "copilot", "GitHub Copilot", ["--acp"]],
  ["glm-acp-agent", "glm-acp-agent", "GLM Agent", []],
  ["junie", "junie", "Junie", ["--acp=true"]],
  ["k3-agent", "k3-agent", "K3 Agent", ["acp", "--local-tools"]],
  ["kilo", "kilo", "Kilo", ["acp"]],
  ["kimi-code", "kimi", "Kimi Code", ["acp"]],
  ["minimax-code", "code-acp", "MiniMax Code", ["acp"]],
  ["minion-code", "minion-code", "Minion Code", ["acp"]],
  ["mistral-vibe", "vibe-acp", "Mistral Vibe", []],
  ["qoder", "qoder", "Qoder CLI", ["--acp"]],
  ["qwen-code", "qwen", "Qwen Code", ["--acp", "--experimental-skills"]],
  ["stakpak", "stakpak", "Stakpak", ["acp"]],
  ["vtcode", "vtcode", "VT Code", ["acp"]],
] as const;

const candidates = [
  ...Object.entries({
    codex: "codex",
    claudeAgent: "claude",
    antigravity: "agy",
    cursor: "grok",
    opencode: "opencode",
    kiro: "kiro-cli",
    opendesign: "od.cmd",
    pi: "pi",
    muse: "muse",
    fx: "fx",
  }).map(([driver, command]) => ({
    id: driver,
    command,
    driver: ProviderDriverKind.make(driver),
    agent: undefined,
  })),
  ...localAgents.map(([id, command, name, args]) => ({
    id: id === "k3-agent" ? "acpRegistry_k3_agent" : "local-" + id,
    command,
    driver: ProviderDriverKind.make("acpRegistry"),
    agent: { id, name, args },
  })),
];

export const registerInstalledProviders = Effect.fn("registerInstalledProviders")(function* (
  stateDir: string,
) {
  const settings = yield* ServerSettingsService;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const host = providerHostEnvironment(settings.managedPolicy, yield* HostProcess.Environment);
  const windows = (yield* HostProcess.Platform) === "win32";
  const delimiter = windows ? ";" : ":";
  const searchPath = Object.entries(host).find(([key]) =>
    windows ? key.toUpperCase() === "PATH" : key === "PATH",
  )?.[1];
  if (!searchPath) return;
  const env = {
    PATH: searchPath
      .split(delimiter)
      .filter((entry) => path.isAbsolute(entry))
      .join(delimiter),
    PATHEXT: host.PATHEXT,
  };
  const marker = path.join(stateDir, "detected-provider-ids.txt");
  const seen = new Set(
    (yield* fs.exists(marker)) ? (yield* fs.readFileString(marker)).split("\n") : [],
  );
  const initial = seen.size;
  const instances = (yield* settings.getSettings).providerInstances;
  const normalize = (command: string) => {
    const name = command.split(/[\\/]/).at(-1) ?? "";
    return windows ? name.toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, "") : name;
  };
  const configured = Object.values(instances);
  const matches = yield* Effect.forEach(
    candidates,
    (candidate) =>
      Effect.gen(function* () {
        if (
          seen.has(candidate.id) ||
          disallowedDriverReason(settings.managedPolicy, candidate.driver)
        )
          return;
        const commandPath = yield* resolveCommandPath(candidate.command, { env });
        if (
          commandPath &&
          path.isAbsolute(commandPath) &&
          !/(^|[\\/])node_modules[\\/]\.bin[\\/]/i.test(commandPath)
        )
          return { candidate, commandPath };
        // Open Design は od を PATH に置かないため、インストール先から起動できるかで判定する。
        if (candidate.id !== "opendesign") return;
        const launch = yield* resolveOpenDesignLaunch({
          env: host,
          platform: yield* HostProcess.Platform,
        });
        return launch === undefined ? undefined : { candidate, commandPath: launch.command };
      }),
    { concurrency: 4 },
  );
  for (const match of matches) {
    if (!match) continue;
    const {
      candidate: { id, driver, command, agent },
      commandPath,
    } = match;
    const instanceId = ProviderInstanceId.make(id);
    const exists =
      Object.hasOwn(instances, instanceId) ||
      configured.some((instance) => {
        if (!agent && instance.driver === driver) return true;
        const config = instance.config as {
          commandPath?: unknown;
          agentId?: unknown;
          binaryPath?: unknown;
        } | null;
        const executable = config?.commandPath ?? config?.binaryPath;
        return (
          (typeof executable === "string" && normalize(executable) === command) ||
          (agent !== undefined &&
            (config?.agentId === agent.id ||
              (agent.id === "kimi-code" && config?.agentId === "kimi")))
        );
      });
    if (!exists) {
      const instance: ProviderInstanceConfig = agent
        ? {
            driver,
            enabled: true,
            displayName: agent.name,
            config: { source: "local", commandPath, commandArgs: agent.args },
          }
        : { driver, enabled: true };
      const saved = yield* settings
        .updateProviderInstance({ operation: "create", instanceId, instance })
        .pipe(
          Effect.as(true),
          Effect.catch((error) =>
            Effect.logWarning("Provider registration failed", id, error).pipe(Effect.as(false)),
          ),
        );
      if (!saved) continue;
    }
    seen.add(id);
  }
  // 削除したプロバイダを次回起動時に復活させない。
  if (seen.size !== initial) yield* fs.writeFileString(marker, [...seen].join("\n"));
});
