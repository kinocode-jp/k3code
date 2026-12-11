import {
  AuthAccessWriteScope,
  AuthSettingsWriteScope,
  type EnvironmentId,
  requiredScopesForServerSettingsPatch,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { readEnvironmentScope } from "../../state/session";
import {
  type K3RelayHostCall,
  useK3RelayHostActions,
  useK3RelayHostState,
} from "../k3relay/hostApi";
import { relayMcpProblem } from "../k3relay/relayWebhookProblem";
import { ExternalCodeMcpMobileSection } from "./components/ExternalCodeMcpMobileSection";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";
import {
  planMobileScopedSettingsPatch,
  resolveMobileSettingsTargets,
} from "./settings-scoped-server";
import { useSettingsWriter } from "./useSettingsWriter";

interface HostMcpPanelProps {
  readonly environmentId: EnvironmentId;
  readonly hostLabel: string;
}

function HostMcpExposureSection(props: HostMcpPanelProps) {
  const gt = useGT();
  const { state, error } = useK3RelayHostState(props.environmentId);
  const host = useK3RelayHostActions(props.environmentId);
  const [busy, setBusy] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const canWrite = readEnvironmentScope(props.environmentId, AuthSettingsWriteScope);

  if (state === null) {
    return (
      <SettingsSection title={gt`External MCP endpoint`}>
        <View className="px-4 py-3">
          <Text className="text-sm leading-normal text-foreground-muted">
            {error ?? gt`Loading K3 Connect status for ${{ host: props.hostLabel }}…`}
          </Text>
        </View>
      </SettingsSection>
    );
  }

  const disabled = !canWrite || busy;
  const mcpProblem = state.mcp ? relayMcpProblem(state.mcpIngress.status, gt) : null;
  const mcpStatus =
    !state.mcp || mcpProblem !== null
      ? null
      : state.mcpIngress.status === "open"
        ? gt({ context: "relay mcp status" })`Open`
        : state.mcpIngress.status === "waiting"
          ? gt({ context: "relay mcp status" })`Waiting`
          : null;
  const mcpUrl = state.mcp ? state.mcpIngress.mcpUrl : null;

  const run = <A,>(title: string, action: K3RelayHostCall<A>) => {
    setBusy(true);
    void action
      .then((result) => {
        if (!result.ok && result.error !== null) {
          Dialog.alert(title, result.error);
        }
      })
      .finally(() => setBusy(false));
  };

  const enableRelayAndMcp = () => {
    setBusy(true);
    void host
      .setEnabled(true)
      .then((enabledResult) => {
        if (!enabledResult.ok) {
          if (enabledResult.error !== null) {
            Dialog.alert(gt`Could not turn on K3 Connect`, enabledResult.error);
          }
          return;
        }
        return host.setMcp(true).then((mcpResult) => {
          if (!mcpResult.ok && mcpResult.error !== null) {
            Dialog.alert(gt`Could not expose external MCP endpoint`, mcpResult.error);
          }
        });
      })
      .finally(() => setBusy(false));
  };

  const copyMcpUrl = () => {
    if (mcpUrl === null) return;
    void tryCopyTextWithHaptic(mcpUrl, { target: "MCP URL" }).then((copied) => {
      if (copied) {
        setCopiedUrl(mcpUrl);
      }
    });
  };

  return (
    <SettingsSection
      title={gt`External MCP endpoint`}
      footer={gt`This phone does not run an MCP server. External AI apps connect directly to the selected host through K3 Connect over TLS.`}
    >
      {!state.policyAllowed ? (
        <View className="px-4 py-3">
          <Text className="text-sm leading-normal text-foreground-muted">
            {gt`K3 Connect is disabled by managed policy on ${{ host: props.hostLabel }}.`}
          </Text>
        </View>
      ) : !state.enabled ? (
        <>
          <View className="px-4 py-3">
            <Text className="text-sm leading-normal text-foreground-muted">
              {gt`K3 Connect is currently off on ${{ host: props.hostLabel }}. Turn it on to expose a public HTTPS /mcp URL for external AI apps.`}
            </Text>
          </View>
          <ListActionRow
            label={gt`Enable K3 Connect and expose /mcp`}
            disabled={disabled}
            onPress={enableRelayAndMcp}
          />
        </>
      ) : (
        <>
          <SettingsSwitchRow
            label={gt`External MCP endpoint (/mcp)`}
            subtitle={mcpStatus ?? undefined}
            value={state.mcp}
            disabled={disabled}
            onValueChange={(mcp) =>
              run(gt`Could not change external MCP endpoint`, host.setMcp(mcp))
            }
          />
          <View className="gap-3 px-4 pb-3">
            <Text selectable className="text-sm leading-normal text-foreground-muted">
              {mcpProblem ??
                (mcpUrl !== null
                  ? gt`Public MCP URL: ${{ url: mcpUrl }}`
                  : gt`Turn on the switch above to generate a public HTTPS /mcp URL for ${{ host: props.hostLabel }}.`)}
            </Text>
            {mcpUrl !== null ? (
              <Pressable
                accessibilityRole="button"
                onPress={copyMcpUrl}
                className="min-h-10 items-center justify-center rounded-xl bg-primary px-4"
              >
                <Text className="text-sm font-t3-medium text-primary-foreground">
                  {copiedUrl === mcpUrl ? gt`Copied MCP URL` : gt`Copy MCP URL`}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </>
      )}
    </SettingsSection>
  );
}

/**
 * Mobile "Use in another app (MCP)" screen.
 * The phone never hosts an MCP server itself; the user picks one connected host
 * to expose via K3 Connect (/mcp), copy its public URL, and manage code tool permissions.
 */
export function SettingsExternalMcpRouteScreen(props: {
  readonly route?: { readonly params?: { readonly environmentId?: string } };
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { availableTargets } = useSettingsEnvironmentFilter();
  const writeSettings = useSettingsWriter();
  const initialParamId = props.route?.params?.environmentId ?? null;
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(
    () =>
      availableTargets.find((entry) => entry.environmentId === initialParamId)?.environmentId ??
      availableTargets[0]?.environmentId ??
      null,
  );
  const [saving, setSaving] = useState(false);

  const selectedHost =
    availableTargets.find((entry) => entry.environmentId === selectedEnvironmentId) ??
    availableTargets[0] ??
    null;

  const canWriteExternalCode =
    selectedHost !== null &&
    readEnvironmentScope(selectedHost.environmentId, AuthSettingsWriteScope) &&
    readEnvironmentScope(selectedHost.environmentId, AuthAccessWriteScope);

  const updateHostSettings = (patch: ServerSettingsPatch) => {
    if (selectedHost === null || saving) return;
    const neededScopes = requiredScopesForServerSettingsPatch(patch);
    if (!neededScopes.every((scope) => readEnvironmentScope(selectedHost.environmentId, scope))) {
      return;
    }
    const targets = resolveMobileSettingsTargets([selectedHost], null);
    const writes = planMobileScopedSettingsPatch(targets, false, patch);
    if (writes.length === 0) return;
    setSaving(true);
    void writeSettings(targets, writes).finally(() => setSaving(false));
  };

  return (
    <SettingsScreen title={gt`Use in another app (MCP)`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{
          paddingBottom: Math.max(insets.bottom, 18) + 18,
        }}
      >
        {availableTargets.length === 0 ? (
          <EmptyState
            variant="plain"
            title={gt`No connected hosts`}
            detail={gt`Connect to a host computer first. This phone does not run an MCP server; external AI apps connect to a host you choose here.`}
          />
        ) : (
          <>
            <SettingsSection
              title={gt`Host`}
              footer={gt`Choose which host computer exposes its /mcp endpoint and repositories.`}
            >
              {availableTargets.map((entry, index) => (
                <ListChoiceRow
                  key={entry.environmentId}
                  label={entry.label}
                  description={entry.displayUrl ?? undefined}
                  selected={selectedHost?.environmentId === entry.environmentId}
                  separated={index > 0}
                  onPress={() => setSelectedEnvironmentId(entry.environmentId)}
                />
              ))}
            </SettingsSection>

            {selectedHost !== null ? (
              <>
                <HostMcpExposureSection
                  key={selectedHost.environmentId}
                  environmentId={selectedHost.environmentId}
                  hostLabel={selectedHost.label}
                />

                <SettingsSection
                  title={gt`Connect from external apps`}
                  footer={gt`Keep the selected host running while external apps are connected.`}
                >
                  <View className="gap-2 px-4 py-3">
                    <Text className="text-sm font-t3-medium text-foreground">
                      {gt`Claude, ChatGPT, Gemini Web, or any remote MCP client`}
                    </Text>
                    <Text className="text-sm leading-normal text-foreground-muted">
                      {gt`1. Turn on “External MCP endpoint (/mcp)” above and copy the public MCP URL.`}
                    </Text>
                    <Text className="text-sm leading-normal text-foreground-muted">
                      {gt`2. Choose the access level and allowed projects below (Standard or Power for code edits and commands).`}
                    </Text>
                    <Text className="text-sm leading-normal text-foreground-muted">
                      {gt`3. Add the copied URL as a remote MCP server in your external app and complete OAuth sign-in when prompted.`}
                    </Text>
                  </View>
                </SettingsSection>

                <ExternalCodeMcpMobileSection
                  environmentId={selectedHost.environmentId}
                  settings={selectedHost.serverConfig.settings}
                  disabled={saving || !canWriteExternalCode}
                  onChange={updateHostSettings}
                />
              </>
            ) : null}
          </>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}
