import { globalIdleCompaction } from "@t3tools/contracts/settings";
import { useGT } from "gt-react-native";
import * as Duration from "effect/Duration";
import { type ServerSettings, type ServerSettingsPatch } from "@t3tools/contracts";
import { fallbackModelChoices } from "@t3tools/shared/projectSettings";
import { useState } from "react";
import { ListChoiceRow as Choice } from "../../components/ui/ListChoiceRow";
import * as Dialog from "../../components/ui/Dialog";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { uniformMobileSetting, type ScopedMobileSettingsTarget } from "./settings-scoped-server";
import type { SettingsTopic } from "./settings-topics";

const sharedTopics = [
  "suggestions",
  "models",
  "automation",
  "gitAdvanced",
  "connections",
  "hostSpeech",
] as const;
export function isSharedTopic(topic: SettingsTopic): topic is (typeof sharedTopics)[number] {
  return sharedTopics.some((key) => key === topic);
}
type ToggleKey = {
  [K in keyof ServerSettings]-?: ServerSettings[K] extends boolean ? K : never;
}[keyof ServerSettings] &
  keyof ServerSettingsPatch;

export function SharedHostSections({
  topic,
  targets,
  disabledFor,
  write,
  providers,
}: {
  readonly topic: (typeof sharedTopics)[number];
  readonly targets: readonly ScopedMobileSettingsTarget[];
  readonly disabledFor: (key: string) => boolean;
  readonly write: (patch: ServerSettingsPatch) => void;
  readonly providers: Parameters<typeof fallbackModelChoices>[0];
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState<string | null>(null);
  const first = targets[0]?.settings;
  if (!first) return null;
  const uniform = <K extends keyof ServerSettings>(key: K) => uniformMobileSetting(targets, key);
  const mixed = gt`Different values`;
  const save = gt`Save`;
  const confirm = (label: string, patch: ServerSettingsPatch) =>
    Dialog.confirm({
      title: label,
      message: gt`This changes access on all shared hosts and may disconnect you. Continue?`,
      confirmText: gt`Apply`,
      onConfirm: () => write(patch),
    });
  const toggle = (key: ToggleKey, label: string, sensitive = false) => (
    <SettingsSwitchRow
      key={key}
      icon="gearshape"
      label={label}
      disabled={disabledFor(key)}
      value={uniform(key)}
      onValueChange={(value) =>
        sensitive ? confirm(label, { [key]: value }) : write({ [key]: value })
      }
    />
  );
  const choices = <V extends string | number | null>(
    key: keyof ServerSettings,
    label: string,
    options: ReadonlyArray<readonly [V, string]>,
    get: (s: ServerSettings) => V,
    apply: (v: V) => void,
    footer?: string,
  ) => (
    <SettingsSection title={label} footer={footer}>
      {options.map(([v, text], i) => (
        <Choice
          key={String(v)}
          label={text}
          selected={targets.every((t) => get(t.settings) === v)}
          disabled={
            disabledFor(key) ||
            (key === "promptSuggestionsEnabled" && disabledFor("promptSuggestionMode"))
          }
          separated={i > 0}
          onPress={() => apply(v)}
        />
      ))}
    </SettingsSection>
  );
  const field = (
    key: keyof ServerSettings,
    label: string,
    get: (s: ServerSettings) => string,
    apply: (v: string) => void,
  ) => {
    const value = get(first);
    const same = targets.every((t) => get(t.settings) === value);
    return (
      <SettingsRow
        icon="text.bubble"
        label={label}
        value={same ? value || gt`Default` : mixed}
        valuePosition="below"
        disabled={disabledFor(key)}
        onPress={() =>
          Dialog.prompt({
            title: label,
            initialValue: same ? value : "",
            confirmText: save,
            onConfirm: (text) => apply(text.trim()),
          })
        }
      />
    );
  };
  const interval = (
    key: "automaticGitFetchInterval" | "providerHealthRefreshInterval",
    label: string,
  ) =>
    choices<number>(
      key,
      label,
      [0, 30, 60, 300, 900, 3600].map((seconds) => [
        seconds,
        seconds === 0
          ? gt`Off`
          : seconds < 60
            ? gt`30 seconds`
            : gt`${{ minutes: seconds / 60 }} minutes`,
      ]),
      (s) => Duration.toSeconds(s[key]),
      (seconds) => write({ [key]: Duration.seconds(seconds) }),
    );
  switch (topic) {
    case "suggestions":
      return (
        <>
          {choices<"off" | "inline" | "separate">(
            "promptSuggestionsEnabled",
            gt`Suggest next prompt`,
            [
              ["off", gt`Off`],
              ["inline", gt`With reply`],
              ["separate", gt`Separate request`],
            ],
            (s) => (s.promptSuggestionsEnabled ? s.promptSuggestionMode : "off"),
            (v) => {
              if (!disabledFor("promptSuggestionMode"))
                write(
                  v === "off"
                    ? { promptSuggestionsEnabled: false }
                    : { promptSuggestionsEnabled: true, promptSuggestionMode: v },
                );
            },
            gt`Suggests what to ask next. With reply works with every provider and uses one request. Separate request works only with Claude, Codex, Pi, and supporting ACP agents, and uses extra quota for one suggestion. Restart open threads after switching to Separate request.`,
          )}
          {uniform("promptSuggestionsEnabled") === true &&
          uniform("promptSuggestionMode") === "inline"
            ? choices<1 | 2 | 3>(
                "promptSuggestionCount",
                gt`Maximum suggestions`,
                [
                  [1, gt`1 (default)`],
                  [2, "2"],
                  [3, "3"],
                ],
                (s) => s.promptSuggestionCount,
                (v) => write({ promptSuggestionCount: v }),
              )
            : null}
        </>
      );
    case "models": {
      const models = fallbackModelChoices(providers);
      const model = (
        key:
          | "auxiliaryModelSelection"
          | "textGenerationModelSelection"
          | "reviewGuideModelSelection"
          | "sourceControlWriterModelSelection"
          | "speechPostProcessingModelSelection",
        label: string,
      ) => {
        const current = first[key];
        const currentModel = current?.model;
        const currentInstance = current?.instanceId;
        const same = targets.every((t) => {
          const selection = t.settings[key];
          const model = selection?.model;
          const instance = selection?.instanceId;
          return model === currentModel && instance === currentInstance;
        });
        return (
          <SettingsSection title={label}>
            <SettingsRow
              icon="robot"
              label={same ? (current?.model ?? gt`Automatic`) : mixed}
              value={same ? current?.instanceId : undefined}
              disabled={disabledFor(key)}
              onPress={() => setExpanded(expanded === key ? null : key)}
            />
            {expanded === key && !disabledFor(key) ? (
              <>
                {key !== "textGenerationModelSelection" ? (
                  <Choice
                    separated
                    label={gt`Automatic`}
                    selected={same && !current}
                    onPress={() => {
                      write({ [key]: null });
                      setExpanded(null);
                    }}
                  />
                ) : null}
                {models.map((item) => (
                  <Choice
                    key={item.key}
                    separated
                    label={item.label}
                    selected={
                      same &&
                      currentInstance === item.selection.instanceId &&
                      currentModel === item.selection.model
                    }
                    onPress={() => {
                      write({ [key]: item.selection });
                      setExpanded(null);
                    }}
                  />
                ))}
              </>
            ) : null}
          </SettingsSection>
        );
      };
      return (
        <>
          {model("textGenerationModelSelection", gt`Text generation model`)}
          {model("auxiliaryModelSelection", gt`Auxiliary model`)}
          {model("sourceControlWriterModelSelection", gt`Commit and pull request model`)}
          {model("reviewGuideModelSelection", gt`Review guide model`)}
          {model("speechPostProcessingModelSelection", gt`Speech post-processing model`)}
          <SettingsSection title={gt`Instructions`}>
            {field(
              "threadTitleInstructions",
              gt`Thread title instructions`,
              (s) => s.threadTitleInstructions,
              (v) => write({ threadTitleInstructions: v }),
            )}
            {toggle("reviewGuidesEnabled", gt`Review guides`)}
            {field(
              "reviewGuideInstructions",
              gt`Review guide instructions`,
              (s) => s.reviewGuideInstructions,
              (v) => write({ reviewGuideInstructions: v }),
            )}
          </SettingsSection>
        </>
      );
    }
    case "automation":
      return (
        <>
          {choices(
            "idleCompaction",
            gt`Compact idle threads`,
            [
              ["onReturn", gt`When you return`],
              ["beforeCacheExpires", gt`Before the cache expires`],
              ["off", gt`Off`],
            ],
            (s) => globalIdleCompaction(s),
            (v) => write({ idleCompaction: v }),
          )}
          <SettingsSection title={gt`Automation`}>
            {toggle("workflowsEnabled", gt`Run workflows`, true)}
            {field(
              "workflowSkippedRunsKept",
              gt`Skipped runs to keep (0–10000)`,
              (s) => String(s.workflowSkippedRunsKept),
              (v) =>
                /^\d+$/.test(v) && Number(v) <= 10000
                  ? write({ workflowSkippedRunsKept: Number(v) })
                  : Dialog.alert(gt`Enter a number from 0 to 10000.`),
            )}
            {toggle("sidebarAutoSettleKeepPullRequests", gt`Keep threads with open pull requests`)}
          </SettingsSection>
          {choices(
            "backgroundActivityProfile",
            gt`Background activity`,
            [
              ["balanced", gt`Balanced`],
              ["performance", gt`Performance`],
              ["battery-saver", gt`Battery saver`],
            ],
            (s) => s.backgroundActivityProfile,
            (v) => write({ backgroundActivityProfile: v }),
          )}
          {interval("automaticGitFetchInterval", gt`Automatic Git fetch`)}
          {interval("providerHealthRefreshInterval", gt`Provider health checks`)}
        </>
      );
    case "gitAdvanced":
      return (
        <>
          {choices(
            "pullRequestMergeMethod",
            gt`Merge method`,
            [
              [null, gt`Default`],
              ["merge", "Merge"],
              ["squash", "Squash"],
              ["rebase", "Rebase"],
            ],
            (s) => s.pullRequestMergeMethod,
            (v) => write({ pullRequestMergeMethod: v }),
          )}
          {choices(
            "sourceControlWritingStyle",
            gt`Commit and pull request style`,
            [
              ["repo_conventions", gt`Repository conventions`],
              ["conventional_commits", "Conventional Commits"],
              ["custom", gt`Custom`],
            ],
            (s) => s.sourceControlWritingStyle.mode,
            (v) => write({ sourceControlWritingStyle: { mode: v } }),
          )}
          <SettingsSection title={gt`Pull requests`}>
            {field(
              "sourceControlWritingStyle",
              gt`Custom instructions`,
              (s) => s.sourceControlWritingStyle.customInstructions,
              (v) => write({ sourceControlWritingStyle: { customInstructions: v } }),
            )}
            <SettingsSwitchRow
              icon="gearshape"
              label={gt`Follow pull request templates`}
              disabled={disabledFor("sourceControlWritingStyle")}
              value={
                targets.every(
                  (t) =>
                    t.settings.sourceControlWritingStyle.followChangeRequestTemplates ===
                    first.sourceControlWritingStyle.followChangeRequestTemplates,
                )
                  ? first.sourceControlWritingStyle.followChangeRequestTemplates
                  : null
              }
              onValueChange={(v) =>
                write({ sourceControlWritingStyle: { followChangeRequestTemplates: v } })
              }
            />
          </SettingsSection>
          {choices(
            "worktreeCleanup",
            gt`Automatic worktree cleanup`,
            [
              [null, gt`Use storage settings`],
              ["off", gt`Off`],
              ["custom", gt`Custom`],
            ],
            (s) => s.worktreeCleanup?.mode ?? null,
            (v) =>
              Dialog.confirm({
                title: gt`Automatic worktree cleanup`,
                message: gt`Changing cleanup rules may delete eligible worktrees on all shared hosts.`,
                confirmText: gt`Apply`,
                onConfirm: () =>
                  write({
                    worktreeCleanup:
                      v === "custom"
                        ? { mode: v, rules: {} }
                        : v === "off"
                          ? { mode: "off" }
                          : null,
                  }),
              }),
          )}
          {targets.every((t) => t.settings.worktreeCleanup?.mode === "custom") ? (
            <SettingsSection title={gt`Cleanup rules`}>
              {(
                [
                  ["worktreeOnMerge", gt`After merge`],
                  ["worktreeOnDelete", gt`After deletion`],
                  ["worktreeUnchanged", gt`Unchanged worktrees`],
                ] as const
              ).map(([key, label]) => {
                const states = targets.map((t) =>
                  t.settings.worktreeCleanup?.mode === "custom"
                    ? t.settings.worktreeCleanup.rules[key]
                    : false,
                );
                return (
                  <SettingsSwitchRow
                    key={key}
                    icon="gearshape"
                    label={label}
                    disabled={disabledFor("worktreeCleanup")}
                    value={states.every((s) => s === states[0]) ? (states[0] ?? false) : null}
                    onValueChange={(value) =>
                      Dialog.confirm({
                        title: label,
                        message: gt`Changing cleanup rules may delete eligible worktrees on all shared hosts.`,
                        confirmText: gt`Apply`,
                        onConfirm: () =>
                          write({ worktreeCleanup: { mode: "custom", rules: { [key]: value } } }),
                      })
                    }
                  />
                );
              })}
            </SettingsSection>
          ) : null}
          <SettingsSection title={gt`Worktrees`}>
            {field(
              "worktreesDirectory",
              gt`Worktree directory`,
              (s) => s.worktreesDirectory,
              (v) => write({ worktreesDirectory: v }),
            )}
            {field(
              "addProjectBaseDirectory",
              gt`Base directory for new projects`,
              (s) => s.addProjectBaseDirectory,
              (v) => write({ addProjectBaseDirectory: v }),
            )}
          </SettingsSection>
        </>
      );
    case "connections":
      return (
        <>
          <SettingsSection title={gt`Device access`}>
            {toggle("enableDeviceSupport", gt`Device hub`, true)}
            {toggle("enableAgentDeviceAccess", gt`Agent device access`, true)}
            {toggle("enableComputerUse", gt`Computer use`, true)}
            {toggle("enablePreviewTunnel", gt`Preview tunnel`, true)}
            {toggle("guestSharingEnabled", gt`Guest sharing`, true)}
            {toggle("requireConnectDeviceApproval", gt`Require device approval`, true)}
            {toggle("mcpGatewayEnabled", gt`MCP gateway`, true)}
            {field(
              "disabledAgentMcpServers",
              gt`Blocked MCP servers, comma-separated`,
              (s) => s.disabledAgentMcpServers.join(", "),
              (v) =>
                confirm("MCP", {
                  disabledAgentMcpServers: v
                    .split(",")
                    .map((x) => x.trim())
                    .filter(Boolean),
                }),
            )}
          </SettingsSection>
          {choices(
            "remoteTransportPolicy",
            gt`Remote connections`,
            [
              ["any", gt`All routes`],
              ["private-e2ee-only", gt`Tailscale and SSH only (blocks K3 Connect)`],
            ],
            (s) => s.remoteTransportPolicy,
            (v) => confirm(gt`Remote connections`, { remoteTransportPolicy: v }),
          )}
          {choices(
            "e2eeMode",
            gt`End-to-end encryption`,
            [
              ["off", gt`Off`],
              ["prefer", gt`Prefer encryption`],
              ["require", gt`Require encryption`],
            ],
            (s) => s.e2eeMode,
            (v) => confirm(gt`End-to-end encryption`, { e2eeMode: v }),
          )}
        </>
      );
    case "hostSpeech":
      return (
        <>
          {choices(
            "speechAcceleration",
            gt`Speech acceleration`,
            [
              ["auto", gt`Automatic`],
              ["cpu", "CPU"],
            ],
            (s) => s.speechAcceleration,
            (v) => write({ speechAcceleration: v }),
          )}
          {choices(
            "speechModelUnloadTimeout",
            gt`Unload speech model`,
            [
              ["immediately", gt`Immediately`],
              ["min_2", "2 min"],
              ["min_5", "5 min"],
              ["min_10", "10 min"],
              ["min_15", "15 min"],
              ["hour_1", "1 h"],
              ["never", gt`Never`],
            ],
            (s) => s.speechModelUnloadTimeout,
            (v) => write({ speechModelUnloadTimeout: v }),
          )}
          <SettingsSection title={gt`Speech dictionary`}>
            {field(
              "speechProjectCustomWords",
              gt`Words and aliases (word=alias, word)`,
              (s) =>
                s.speechProjectCustomWords.map((w) => [w.term, ...w.aliases].join("=")).join(", "),
              (v) =>
                write({
                  speechProjectCustomWords: v
                    .split(",")
                    .filter((x) => x.trim())
                    .map((x) => {
                      const [term = "", ...aliases] = x.split("=").map((a) => a.trim());
                      return { term, aliases };
                    }),
                }),
            )}
          </SettingsSection>
        </>
      );
  }
}
