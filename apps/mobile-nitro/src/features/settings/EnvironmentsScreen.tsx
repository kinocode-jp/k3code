import { useAtomValue } from "@effect/atom-react";
import { hasRelayRoute } from "@t3tools/client-runtime/connection";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { Fragment, useState } from "react";
import { useNavigation } from "nitro-ui-navigation";
import type { StackNavigationProp } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";
import { msg } from "gt-i18n";

import { useMessages } from "../../i18n/messages.ts";
import type { SettingsRoutes } from "../../routes.ts";
import { cloudAccountAtom, relayEnvironmentDiscovery } from "../../state/cloud.ts";
import { environmentPresentations } from "../../state/environments.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { GroupedSection, GroupedRow } from "../../ui/Grouped.tsx";
import { T3ConnectSection } from "./AddEnvironmentScreen.tsx";

import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { CloudEnvironmentRows, ConnectionEnvironmentRow } from "./EnvironmentRows.tsx";

/** apps/mobile's Environments page: this device's environments, then T3 Connect's. */
export function EnvironmentsScreen() {
  const theme = useTheme();
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<SettingsRoutes>>();
  const presentations = [...useAtomValue(environmentPresentations.presentationsAtom).values()];
  const signedIn = useAtomValue(cloudAccountAtom) !== null;
  const [expanded, setExpanded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const pinned = presentations.filter((presentation) => presentation.entry.pinned === true);
  const local = presentations.filter(
    (presentation) => presentation.entry.pinned !== true && !hasRelayRoute(presentation.entry),
  );
  const cloud = presentations.filter(
    (presentation) => presentation.entry.pinned !== true && hasRelayRoute(presentation.entry),
  );
  const open = (environmentId: EnvironmentId) => navigation.push("Environment", { environmentId });

  const renderCard = (key: string, items: typeof presentations) => (
    <View
      key={key}
      layout={{ overflow: "hidden" }}
      style={{ background: theme.groupedCard, cornerRadius: 24 }}
    >
      {items.map((presentation, index) => (
        <Fragment key={presentation.entry.target.environmentId}>
          {index === 0 ? null : (
            <View layout={{ height: 1, marginLeft: 16 }} style={{ background: theme.separator }} />
          )}
          <ConnectionEnvironmentRow
            presentation={presentation}
            expanded={false}
            opensDetails
            onToggle={() => open(presentation.entry.target.environmentId)}
          />
        </Fragment>
      ))}
    </View>
  );

  const refresh = () => {
    if (!signedIn || refreshing) return;
    setRefreshing(true);
    void runAtomCommand(appAtomRegistry, relayEnvironmentDiscovery.refresh, undefined).finally(() =>
      setRefreshing(false),
    );
  };

  return (
    <View layout={{ flex: 1 }}>
      <NavigationBar
        itemStyle="standard"
        actions={{
          items: signedIn
            ? [
                {
                  id: "refresh",
                  title: m(msg("Refresh cloud environments")),
                  systemImage: "arrow.clockwise",
                },
              ]
            : [],
          onSelect: refresh,
        }}
      />
      <ScrollPage
        paddingTop={16}
        paddingBottom={24}
        paddingHorizontal={20}
        background={theme.screen}
        {...(signedIn ? { refreshControl: { refreshing, onRefresh: refresh } } : {})}
      >
        <View key="methods" layout={{ gap: 12, paddingBottom: 20 }}>
          <GroupedSection title={m(msg("Add environment"))}>
            <GroupedRow
              icon="qrcode.viewfinder"
              title={m(msg("Scan QR code"))}
              chevron
              onPress={() => navigation.push("AddEnvironment", undefined)}
            />
            <GroupedRow
              title={m(msg("Other methods"))}
              icon={expanded ? "chevron.up" : "chevron.down"}
              onPress={() => setExpanded(!expanded)}
            />
            {expanded ? (
              <GroupedRow
                title={m(msg("Enter address and pairing code"))}
                icon="desktopcomputer"
                chevron
                onPress={() => navigation.push("AddEnvironment", { manual: true })}
              />
            ) : null}
          </GroupedSection>
          {expanded && signedIn ? <T3ConnectSection /> : null}
        </View>
        {pinned.length > 0 ? (
          <View key="pinned" layout={{ gap: 12, paddingBottom: local.length > 0 ? 20 : 0 }}>
            <Text
              fontSize={14}
              fontWeight="bold"
              color={theme.secondary}
              layout={{ paddingLeft: 4 }}
            >
              {m(
                msg({ context: "section heading for pinned environments" })`Pinned`,
              ).toLocaleUpperCase()}
            </Text>
            {renderCard("pinned-card", pinned)}
          </View>
        ) : null}
        {local.length > 0 ? (
          pinned.length > 0 ? (
            <View key="local" layout={{ gap: 12 }}>
              <Text
                fontSize={14}
                fontWeight="bold"
                color={theme.secondary}
                layout={{ paddingLeft: 4 }}
              >
                {m(
                  msg({ context: "section heading for unpinned environments" })`Other environments`,
                ).toLocaleUpperCase()}
              </Text>
              {renderCard("local-card", local)}
            </View>
          ) : (
            renderCard("local", local)
          )
        ) : null}
        <CloudEnvironmentRows key="cloud" connected={cloud} onOpenEnvironment={open} />
      </ScrollPage>
    </View>
  );
}
