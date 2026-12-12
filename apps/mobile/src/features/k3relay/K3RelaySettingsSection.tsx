import { QrCode } from "@t3tools/shared/qrCode";
import {
  DEFAULT_K3_RELAY_URL,
  type EnvironmentId,
  type K3RelayPairingOffer,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";

import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { useEnvironmentQuery } from "../../state/query";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";
import {
  k3RelayEnvironment,
  type K3RelayHostCall,
  useK3RelayHostActions,
  useK3RelayHostState,
} from "./hostApi";
import { relayMcpProblem, relayWebhookProblem } from "./relayWebhookProblem";

const QR_MARGIN = 2;

/** The offer link as a QR code for the new device's camera; the secret stays on this screen. */
export function OfferQrCode(props: { readonly link: string; readonly title: string }) {
  const qr = QrCode.encodeText(props.link, QrCode.Ecc.MEDIUM);
  const size = qr.size + QR_MARGIN * 2;
  let path = "";
  for (let y = 0; y < qr.size; y += 1) {
    for (let x = 0; x < qr.size; x += 1) {
      if (qr.getModule(x, y)) path += `M${x + QR_MARGIN} ${y + QR_MARGIN}h1v1h-1z`;
    }
  }
  return (
    <View accessible accessibilityLabel={props.title} className="items-center p-4">
      <Svg width={180} height={180} viewBox={`0 0 ${size} ${size}`}>
        <Rect width={size} height={size} fill="#fff" />
        <Path d={path} fill="#000" />
      </Svg>
    </View>
  );
}

/**
 * The host's K3 Relay settings from a phone (spec §18.2: an approved device can approve the
 * next one). Shown once the host streams its relay state.
 */
export function K3RelaySettingsSection(props: {
  readonly environmentId: EnvironmentId;
  readonly canWrite: boolean;
  readonly networkAccessEnabled: boolean;
}) {
  const gt = useGT();
  const { state, error } = useK3RelayHostState(props.environmentId);
  const host = useK3RelayHostActions(props.environmentId);
  const account = useEnvironmentQuery(
    state?.enabled && state.relayUrl === DEFAULT_K3_RELAY_URL && state.status === "connected"
      ? k3RelayEnvironment.accountState({ environmentId: props.environmentId, input: {} })
      : null,
  );
  const [busy, setBusy] = useState(false);
  const [offer, setOffer] = useState<K3RelayPairingOffer | null>(null);
  const [relayUrlDraft, setRelayUrlDraft] = useState<string | null>(null);
  const [copiedMcpUrl, setCopiedMcpUrl] = useState<string | null>(null);
  if (state === null) {
    return error === null ? null : (
      <Text selectable className="px-2 text-sm text-danger-foreground">
        {error}
      </Text>
    );
  }
  const disabled = !props.canWrite || busy;
  const run = <A,>(title: string, action: K3RelayHostCall<A>, onSuccess?: (value: A) => void) => {
    setBusy(true);
    void action
      .then((result) => {
        if (result.ok) onSuccess?.(result.value);
        else if (result.error !== null) Dialog.alert(title, result.error);
      })
      .finally(() => setBusy(false));
  };
  const status =
    state.status === "connected"
      ? gt({ context: "relay connection status" })`Online`
      : state.status === "disconnected"
        ? gt({ context: "relay connection status" })`Offline`
        : state.status === "connecting"
          ? gt({ context: "relay connection status" })`Connecting`
          : state.status === "error"
            ? gt({ context: "relay connection status" })`Error`
            : gt({ context: "relay connection status" })`Off`;
  const pending = state.pairing.phase === "awaiting-approval" ? state.pairing : null;
  const openOffer =
    state.pairing.phase === "open" && offer !== null && offer.expiresAt === state.pairing.expiresAt
      ? offer
      : null;
  const relayUrl = relayUrlDraft ?? state.relayUrl;
  const nameOf = (deviceId: string | null) =>
    state.devices.find((device) => device.deviceId === deviceId)?.name ?? null;
  const introduction = state.introduction.phase === "idle" ? null : state.introduction;
  const webhookProblem = state.webhooks ? relayWebhookProblem(state.hookIngress.status, gt) : null;
  const webhookStatus =
    !state.webhooks || webhookProblem !== null
      ? null
      : state.hookIngress.status === "open"
        ? gt({ context: "relay webhook status" })`Receiving`
        : state.hookIngress.status === "waiting"
          ? gt({ context: "relay webhook status" })`Waiting`
          : null;
  const mcpProblem = state.mcp ? relayMcpProblem(state.mcpIngress.status, gt) : null;
  const mcpStatus =
    !state.mcp || mcpProblem !== null
      ? null
      : state.mcpIngress.status === "open"
        ? gt({ context: "relay mcp status" })`Open`
        : state.mcpIngress.status === "waiting"
          ? gt({ context: "relay mcp status" })`Waiting`
          : null;

  return (
    // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
    <SettingsSection title="K3 Connect">
      <SettingsSwitchRow
        label={gt`Connect safely from any network`}
        subtitle={status}
        value={state.enabled}
        disabled={disabled || !state.policyAllowed}
        onValueChange={(enabled) => run(gt`Could not change K3 Connect`, host.setEnabled(enabled))}
      />
      <View className="px-4 pb-3">
        <Text className="text-sm leading-normal text-foreground-muted">
          <T>
            Connect safely to K3 Code on your home PC or server from your phone or a browser
            anywhere. Regular actions, chats, and notifications are end-to-end encrypted and cannot
            be read by the relay server.
          </T>
        </Text>
      </View>
      {account.data && !account.data.signedIn ? (
        <Text className="px-4 pb-3 text-sm leading-normal text-foreground-muted">
          {account.data.availableProviders.length === 0
            ? gt`This relay does not offer sign-in. Pair with a QR code instead.`
            : gt`The browser comes back to this machine only, so sign in on the computer that runs K3 Code.`}
        </Text>
      ) : null}
      {state.enabled && state.policyAllowed ? (
        <SettingsSwitchRow
          label={gt`Webhooks through the relay`}
          subtitle={webhookStatus ?? undefined}
          value={state.webhooks}
          disabled={disabled}
          onValueChange={(webhooks) =>
            run(gt`Could not change relay webhooks`, host.setWebhooks(webhooks))
          }
        />
      ) : null}
      {state.enabled && state.policyAllowed ? (
        <View className="px-4 pb-3">
          <Text className="text-sm leading-normal text-foreground-muted">
            {webhookProblem ??
              gt`Gives automation webhooks a public URL on the relay. Unlike connections from your devices, webhooks are not end-to-end encrypted: the relay can read what senders post, though it neither stores nor logs it. While this machine is offline, senders get 503 and retry on their own.`}
          </Text>
        </View>
      ) : null}
      {state.enabled && state.policyAllowed ? (
        <SettingsSwitchRow
          label={gt`External MCP endpoint (/mcp)`}
          subtitle={mcpStatus ?? undefined}
          value={state.mcp}
          disabled={disabled}
          onValueChange={(mcp) => run(gt`Could not change external MCP endpoint`, host.setMcp(mcp))}
        />
      ) : null}
      {state.enabled && state.policyAllowed ? (
        <View className="gap-2 px-4 pb-3">
          <Text selectable className="text-sm leading-normal text-foreground-muted">
            {mcpProblem ??
              (state.mcp && state.mcpIngress.mcpUrl !== null
                ? gt`Public MCP URL: ${{ url: state.mcpIngress.mcpUrl }}`
                : gt`Exposes a public HTTPS URL for external AI apps (such as Gemini Web or Claude Web). Off by default; forwards OAuth and MCP traffic over TLS without storing or logging requests or tokens.`)}
          </Text>
          {state.mcp && state.mcpIngress.mcpUrl !== null ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                const url = state.mcpIngress.mcpUrl;
                if (url === null) return;
                void tryCopyTextWithHaptic(url, { target: "MCP URL" }).then((copied) => {
                  if (copied) setCopiedMcpUrl(url);
                });
              }}
              className="min-h-9 self-start justify-center rounded-lg border border-border px-3"
            >
              <Text className="text-xs font-t3-medium text-foreground">
                {copiedMcpUrl === state.mcpIngress.mcpUrl ? gt`Copied MCP URL` : gt`Copy MCP URL`}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {state.reachableWhenNetworkAccessOff && !props.networkAccessEnabled ? (
        <View className="p-4">
          <Text className="text-sm leading-normal text-foreground-muted">
            <T>
              Network access is off, but devices paired through the relay can still reach this
              machine.
            </T>
          </Text>
        </View>
      ) : null}
      <View className="gap-2 px-4 py-3">
        <Text className="text-sm font-t3-medium text-foreground">
          <T>Connection server</T>
        </Text>
        <View className="flex-row flex-wrap gap-2">
          <Pressable
            accessibilityRole="button"
            disabled={disabled}
            onPress={() => {
              setRelayUrlDraft(null);
              if (state.relayUrl !== DEFAULT_K3_RELAY_URL) {
                run(gt`Could not switch to Kinocode Cloud`, host.setRelayUrl(DEFAULT_K3_RELAY_URL));
              }
            }}
            className={
              state.relayUrl === DEFAULT_K3_RELAY_URL && relayUrlDraft === null
                ? "min-h-10 justify-center rounded-full bg-primary px-4"
                : "min-h-10 justify-center rounded-full border border-border px-4"
            }
          >
            <Text
              className={
                state.relayUrl === DEFAULT_K3_RELAY_URL && relayUrlDraft === null
                  ? "text-sm font-t3-medium text-primary-foreground"
                  : "text-sm font-t3-medium text-foreground"
              }
            >
              <T>Kinocode Cloud</T>
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            disabled={disabled}
            onPress={() =>
              setRelayUrlDraft(state.relayUrl === DEFAULT_K3_RELAY_URL ? "wss://" : state.relayUrl)
            }
            className={
              state.relayUrl !== DEFAULT_K3_RELAY_URL || relayUrlDraft !== null
                ? "min-h-10 justify-center rounded-full bg-primary px-4"
                : "min-h-10 justify-center rounded-full border border-border px-4"
            }
          >
            <Text
              className={
                state.relayUrl !== DEFAULT_K3_RELAY_URL || relayUrlDraft !== null
                  ? "text-sm font-t3-medium text-primary-foreground"
                  : "text-sm font-t3-medium text-foreground"
              }
            >
              <T>Self-host (k3-relay)</T>
            </Text>
          </Pressable>
        </View>
        <Text className="text-xs leading-normal text-foreground-muted">
          {state.relayUrl === DEFAULT_K3_RELAY_URL
            ? gt`Optional. Devices signed in to the same account see this machine and can ask to connect. They still need your approval. Pairing with a QR code works without an account.`
            : gt`Self-host (No account needed · Full parity): Specify your own k3-relay server URL.`}
        </Text>
      </View>
      {state.relayUrl !== DEFAULT_K3_RELAY_URL || relayUrlDraft !== null ? (
        <>
          <View className="gap-2 px-4 py-3">
            <Text className="text-sm text-foreground-muted">
              <T>Self-host k3-relay address</T>
            </Text>
            <AppTextInput
              accessibilityLabel={gt`Relay server address`}
              value={relayUrl}
              onChangeText={setRelayUrlDraft}
              editable={!disabled}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              className="min-h-10 rounded-xl px-3 py-2 text-base text-foreground"
            />
          </View>
          {relayUrlDraft !== null && relayUrlDraft.trim() !== state.relayUrl ? (
            <ListActionRow
              label={gt`Save`}
              disabled={disabled || relayUrlDraft.trim() === ""}
              onPress={() =>
                run(
                  gt`Could not save the relay address`,
                  host.setRelayUrl(relayUrlDraft.trim()),
                  () => setRelayUrlDraft(null),
                )
              }
            />
          ) : null}
        </>
      ) : null}
      {pending !== null ? (
        <View className="gap-2 p-4">
          <Text className="text-base text-foreground">
            {gt`${{ name: pending.deviceName }} wants to connect`}
          </Text>
          {pending.approval === "one-tap" ? (
            <Text className="text-sm leading-normal text-foreground-muted">
              <T>
                It arrived while Add device was open, so one tap approves it. Approve only if the
                new device is in your hands.
              </T>
            </Text>
          ) : (
            <>
              <Text
                selectable
                className="font-mono text-2xl font-t3-semibold tracking-widest text-foreground"
              >
                {pending.confirmationCode}
              </Text>
              <Text className="text-sm leading-normal text-foreground-muted">
                <T>
                  Approve only if the new device is in your hands and shows this exact code. A
                  different code means someone else is pairing: reject it.
                </T>
              </Text>
            </>
          )}
        </View>
      ) : null}
      {pending !== null ? (
        <ListActionRow
          label={gt`Approve`}
          disabled={disabled}
          onPress={() =>
            run(
              gt`Could not approve the device`,
              host.approve(
                pending.deviceId,
                pending.approval === "one-tap" ? undefined : pending.confirmationCode,
              ),
            )
          }
        />
      ) : null}
      {pending !== null ? (
        <ListActionRow
          tone="danger"
          label={gt`Reject`}
          disabled={disabled}
          onPress={() => run(gt`Could not reject the device`, host.reject())}
        />
      ) : null}
      {state.enabled && pending === null && openOffer !== null ? (
        <View className="gap-1 p-4">
          <Text className="text-base text-foreground">
            <T>Scan with the new device</T>
          </Text>
          <OfferQrCode
            link={openOffer.link}
            title={gt`Relay pairing code. Scan it with the new device`}
          />
        </View>
      ) : null}
      {state.enabled && pending === null && openOffer !== null ? (
        <ListActionRow
          label={gt`Cancel`}
          disabled={disabled}
          onPress={() =>
            run(gt`Could not cancel pairing`, host.cancelOffer(), () => setOffer(null))
          }
        />
      ) : null}
      {state.enabled && pending === null && openOffer === null ? (
        <ListActionRow
          label={gt`Add device`}
          disabled={disabled}
          onPress={() => run(gt`Could not create a pairing code`, host.createOffer(), setOffer)}
        />
      ) : null}
      {introduction !== null ? (
        <View className="gap-1 p-4">
          <Text className="text-base text-foreground">
            {introduction.deviceName === null
              ? gt`${{ introducer: nameOf(introduction.introducerDeviceId) ?? "?" }} is introducing a new device`
              : gt`${{ introducer: nameOf(introduction.introducerDeviceId) ?? "?" }} is introducing ${{ name: introduction.deviceName }}`}
          </Text>
          <Text className="text-sm leading-normal text-foreground-muted">
            <T>
              Devices that can introduce add new devices after comparing a code on both screens.
              Revoke the device here if you did not expect this.
            </T>
          </Text>
        </View>
      ) : null}
      {state.devices
        .filter((device) => device.status === "active")
        .map((device) =>
          device.approvedVia === "introduction" ? (
            <View key={`${device.deviceId}-introduced`} className="px-4 py-2">
              <Text className="text-sm text-foreground-muted">
                {nameOf(device.introducedBy) === null
                  ? gt`${{ name: device.name }}: added by introduction from another device`
                  : gt`${{ name: device.name }}: added by introduction from ${{ introducer: nameOf(device.introducedBy) ?? "" }}`}
              </Text>
            </View>
          ) : (
            <SettingsSwitchRow
              key={`${device.deviceId}-invite`}
              label={gt`Let ${{ name: device.name }} introduce devices`}
              subtitle={gt`Adds your other devices after one code comparison, and can revoke ordinary devices if one is lost.`}
              value={device.permissions.includes("devices:invite")}
              disabled={disabled}
              onValueChange={(invite) =>
                run(
                  gt`Could not change what the device may do`,
                  host.setInvite(device.deviceId, invite),
                )
              }
            />
          ),
        )}
      {state.devices
        .filter((device) => device.status === "active")
        .map((device) => (
          <ListActionRow
            key={device.deviceId}
            tone="danger"
            label={gt`Revoke ${{ name: device.name }}`}
            disabled={disabled}
            onPress={() =>
              Dialog.alert(
                gt`Revoke ${{ name: device.name }}?`,
                gt`It disconnects now and must be paired again to come back.`,
                [
                  { text: gt`Cancel`, style: "cancel" },
                  {
                    text: gt`Revoke`,
                    style: "destructive",
                    onPress: () =>
                      run(gt`Could not revoke the device`, host.revoke(device.deviceId)),
                  },
                ],
              )
            }
          />
        ))}
    </SettingsSection>
  );
}
