import { T, useGT } from "gt-react-native";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useNavigation } from "@react-navigation/native";
import { useAtomValue } from "@effect/atom-react";
import { managedRelaySessionAtom } from "@t3tools/client-runtime/relay";
import type { EnvironmentId } from "@t3tools/contracts";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ListRow } from "../../components/ui/ListRow";
import { SettingsSection } from "./components/SettingsSection";
import { hasCloudPublicConfig } from "../cloud/publicConfig";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";

import { SettingsScreen } from "./components/SettingsScreen";
import { k3relayAccountScreenAtom } from "../connection/k3relayAccount";
import { CloudEnvironmentRows } from "../connection/CloudEnvironmentRows";
import { LocalEnvironmentList } from "../connection/LocalEnvironmentList";
import { PullRequestRoutingSettings } from "../connection/PullRequestRoutingSettings";
import { K3RelayIntroduceSection } from "../k3relay/K3RelayIntroduceSection";
import { splitEnvironmentSections } from "../connection/environmentSections";

import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import { relayEnvironmentDiscovery } from "../../state/relay";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  applyShowcaseLocalEnvironmentDisplayUrls,
  resolveShowcaseEnvironmentUpdateDisplayUrl,
  SHOWCASE_AVAILABLE_CLOUD_ENVIRONMENTS,
  SHOWCASE_CONNECTED_CLOUD_ENVIRONMENTS,
} from "../showcase/showcaseEnvironmentRows";

const SHOWCASE_ENABLED = process.env.EXPO_PUBLIC_SHOWCASE === "1";

export function SettingsEnvironmentsRouteScreen() {
  const gt = useGT();
  const {
    connectedEnvironments,
    onReconnectEnvironment,
    onRemoveEnvironmentPress,
    onSetEnvironmentEnabled,
    onSetEnvironmentPinned,
    onUpdateEnvironment,
  } = useRemoteConnections();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const environmentSections = splitEnvironmentSections({
    connectedEnvironments,
    cloudEnvironments: null,
  });
  const localEnvironments = SHOWCASE_ENABLED
    ? applyShowcaseLocalEnvironmentDisplayUrls(environmentSections.localEnvironments)
    : environmentSections.localEnvironments;
  const connectedCloudEnvironments = SHOWCASE_ENABLED
    ? SHOWCASE_CONNECTED_CLOUD_ENVIRONMENTS
    : environmentSections.connectedCloudEnvironments;
  const pinnedEnvironments = [
    ...localEnvironments.filter((environment) => environment.isPinned),
    ...connectedCloudEnvironments.filter((environment) => environment.isPinned),
  ];
  const unpinnedLocalEnvironments = localEnvironments.filter(
    (environment) => !environment.isPinned,
  );
  const unpinnedCloudEnvironments = connectedCloudEnvironments.filter(
    (environment) => !environment.isPinned,
  );

  const relaySession = useAtomValue(managedRelaySessionAtom);
  const refreshRelayEnvironments = useAtomCommand(
    relayEnvironmentDiscovery.refresh,
    "relay environment refresh",
  );
  const [isRefreshingCloud, setIsRefreshingCloud] = useState(false);
  const cloudRefreshPendingRef = useRef(false);
  async function refreshCloudEnvironments() {
    if (!relaySession || cloudRefreshPendingRef.current) return;
    cloudRefreshPendingRef.current = true;
    setIsRefreshingCloud(true);
    await refreshRelayEnvironments();
    cloudRefreshPendingRef.current = false;
    setIsRefreshingCloud(false);
  }

  const openEnvironment = (environmentId: EnvironmentId) => {
    navigation.navigate("SettingsEnvironmentDetail", { environmentId });
  };
  const handleUpdateEnvironment = (
    environmentId: EnvironmentId,
    updates: { readonly displayUrl: string },
  ) => {
    if (!SHOWCASE_ENABLED) return onUpdateEnvironment(environmentId, updates);
    const actualEnvironment = environmentSections.localEnvironments.find(
      (environment) => environment.environmentId === environmentId,
    );
    const presentedEnvironment = localEnvironments.find(
      (environment) => environment.environmentId === environmentId,
    );
    return onUpdateEnvironment(environmentId, {
      ...updates,
      displayUrl:
        actualEnvironment && presentedEnvironment
          ? resolveShowcaseEnvironmentUpdateDisplayUrl({
              actualDisplayUrl: actualEnvironment.displayUrl,
              presentedDisplayUrl: presentedEnvironment.displayUrl,
              submittedDisplayUrl: updates.displayUrl,
            })
          : updates.displayUrl,
    });
  };

  return (
    <SettingsScreen
      title={gt`Environments`}
      refresh={
        relaySession
          ? {
              accessibilityLabel: gt`Refresh cloud environments`,
              disabled: isRefreshingCloud,
              onPress: () => void refreshCloudEnvironments(),
            }
          : undefined
      }
    >
      <ScrollView
        alwaysBounceVertical
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="px-5 pt-4"
        contentContainerStyle={{
          paddingBottom: Math.max(insets.bottom, 18) + 18,
        }}
        refreshControl={
          relaySession ? (
            <RefreshControl
              refreshing={isRefreshingCloud}
              onRefresh={() => void refreshCloudEnvironments()}
            />
          ) : undefined
        }
      >
        <HostConnectionMethods />
        {pinnedEnvironments.length > 0 ? (
          <View collapsable={false} className="mb-5 gap-3">
            <View className="px-1">
              <Text className="text-sm font-t3-bold uppercase text-foreground-muted">
                <T context="section heading for pinned environments">Pinned</T>
              </Text>
            </View>
            <LocalEnvironmentList
              environments={pinnedEnvironments}
              expandedId={null}
              onToggle={openEnvironment}
              opensDetails
              onReconnect={onReconnectEnvironment}
              onRemove={onRemoveEnvironmentPress}
              onSetEnabled={onSetEnvironmentEnabled}
              onSetPinned={onSetEnvironmentPinned}
              onUpdate={handleUpdateEnvironment}
            />
          </View>
        ) : null}

        {unpinnedLocalEnvironments.length > 0 ? (
          <View collapsable={false} className={pinnedEnvironments.length > 0 ? "gap-3" : undefined}>
            {pinnedEnvironments.length > 0 ? (
              <View className="px-1">
                <Text className="text-sm font-t3-bold uppercase text-foreground-muted">
                  <T context="section heading for unpinned environments">Other environments</T>
                </Text>
              </View>
            ) : null}
            <LocalEnvironmentList
              environments={unpinnedLocalEnvironments}
              expandedId={null}
              onToggle={openEnvironment}
              opensDetails
              onReconnect={onReconnectEnvironment}
              onRemove={onRemoveEnvironmentPress}
              onSetEnabled={onSetEnvironmentEnabled}
              onSetPinned={onSetEnvironmentPinned}
              onUpdate={handleUpdateEnvironment}
            />
          </View>
        ) : null}

        {/* Keep connected relays visible and removable without cloud config or sign-in; this component gates discovery. */}
        <CloudEnvironmentRows
          connectedCloudEnvironments={unpinnedCloudEnvironments}
          onOpenEnvironment={openEnvironment}
          onSetEnvironmentEnabled={onSetEnvironmentEnabled}
          onSetEnvironmentPinned={onSetEnvironmentPinned}
          onRemoveEnvironment={onRemoveEnvironmentPress}
          {...(SHOWCASE_ENABLED
            ? {
                showcaseAvailableEnvironments: SHOWCASE_AVAILABLE_CLOUD_ENVIRONMENTS,
                showcaseSignedIn: true,
              }
            : {})}
        />
        <PullRequestRoutingSettings />
      </ScrollView>
    </SettingsScreen>
  );
}

function HostConnectionMethods() {
  const gt = useGT();
  const navigation = useNavigation();
  const [expanded, setExpanded] = useState(false);
  const account = useAtomValue(k3relayAccountScreenAtom);
  return (
    <View className="mb-5 gap-3">
      <SettingsSection title={gt`Add environment`}>
        <ListRow
          icon="cloud"
          label={gt`Kinocode Connect`}
          description={
            account.kind === "signed-in" && account.provider === "kinocode"
              ? gt`Signed in. Choose a computer to connect.`
              : gt`Sign in and choose a computer on your account.`
          }
          onPress={() => navigation.navigate("SettingsEnvironmentNew", { mode: "kinocode" })}
        />
        <ListRow
          icon="qrcode.viewfinder"
          label={gt`K3 Relay`}
          description={gt`Scan a QR code or paste a relay link from your computer.`}
          onPress={() => navigation.navigate("SettingsEnvironmentNew", { mode: "relay" })}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded(!expanded)}
          className="min-h-12 flex-row items-center justify-between gap-3 bg-grouped-card px-4 py-3 active:opacity-70"
        >
          <Text className="flex-1 text-base text-foreground">{gt`Other methods`}</Text>
          <SymbolView
            name={expanded ? "chevron.up" : "chevron.down"}
            size={14}
            tintColorClassName="accent-foreground-muted"
            type="monochrome"
          />
        </Pressable>
        {expanded ? (
          <ListRow
            icon="desktopcomputer"
            label={gt`Enter address and pairing code`}
            description={gt`Connect on your local network or through Tailscale.`}
            onPress={() => navigation.navigate("SettingsEnvironmentNew", { mode: "manual" })}
          />
        ) : null}
        {expanded ? (
          <ListRow
            icon="server.rack"
            label={gt`Self-host (k3-relay)`}
            onPress={() => navigation.navigate("SettingsEnvironmentNew", { mode: "self-host" })}
          />
        ) : null}
        {expanded && hasCloudPublicConfig() ? (
          <ListRow
            icon="person.crop.circle"
            label="T3 Connect"
            onPress={() => navigation.navigate("SettingsEnvironmentNew", { mode: "managed" })}
          />
        ) : null}
      </SettingsSection>
      {expanded ? <K3RelayIntroduceSection /> : null}
    </View>
  );
}
