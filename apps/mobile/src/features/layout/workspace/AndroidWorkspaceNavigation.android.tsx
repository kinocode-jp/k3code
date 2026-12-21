import {
  NAVIGATION_TAB_LABELS,
  selectedNavigationTab,
  visibleNavigationTabs,
  type BottomBarTab,
} from "./navigation-tab-order";
import { requireNativeView } from "expo";
import { msg, useGT, useMessages } from "gt-react-native";
import { CommonActions, useNavigation } from "@react-navigation/native";
import {
  Keyboard,
  Pressable,
  processColor,
  ScrollView,
  useWindowDimensions,
  View,
  type NativeSyntheticEvent,
  type ViewProps,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { useAndroidControlSizing } from "../../../components/ui/useAndroidControlSizing";
import { useToolbarLayout } from "../../../components/ui/useToolbarLayout";
import { rootNavigationRef } from "../../../lib/rootNavigation";
import { useWorkspaceConnectionState } from "../../../state/workspace";
import { androidWorkspaceNavigationColors } from "./android-workspace-navigation-colors";
import {
  androidWorkspaceTabNavigationState,
  type AndroidWorkspaceNavigationTab,
} from "./android-workspace-tabs";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
import { useSoftKeyboardShowing } from "../../keyboard/useSoftKeyboardShowing";
import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";
import { useAndroidWorkspaceRoot } from "./AndroidWorkspaceTabsProvider";
import {
  BOTTOM_BAR_TAB_ICONS,
  useHiddenNavigationTabs,
  useNavigationTabOrder,
  useVisibleBottomBarTabs,
} from "./navigation-tabs";
import { useWorkspaceTabs } from "./WorkspaceTabsContext";
import {
  FLOATING_TABS,
  floatingTabsBarWidth,
  floatingTabsMetrics,
} from "./floating-workspace-tabs";
import { TabNotificationBadge } from "./TabNotificationBadge";
import { tabBadgeLabel, workspaceTabBadge } from "./tab-badges";
import { usePendingThreadsSheet } from "./PendingThreadsSheet";
import { useWorkspaceTabBadges } from "./use-workspace-tab-badges";
import { useAppUpdateAvailable } from "../../updates/useAppUpdateAvailable";

// Matches RAIL_WIDTH in the native rail.
export const ANDROID_WORKSPACE_RAIL_WIDTH = 72;

interface NativeNavigationProps extends ViewProps {
  readonly rail: boolean;
  readonly floating: boolean;
  readonly tabs: readonly string[];
  readonly tabTitles: Readonly<Record<string, string>>;
  readonly expandedTabTitles: Readonly<Record<string, string>>;
  readonly newThreadTitle: string;
  readonly selectedTab: AndroidWorkspaceNavigationTab;
  /** Notification counts by tab, such as `{ threads: "2" }`; an absent tab shows none. */
  readonly badges: Readonly<Record<string, string>>;
  readonly dark: boolean;
  readonly textScale: number;
  readonly newEnabled: boolean;
  readonly safeAreaTop: number;
  readonly safeAreaBottom: number;
  readonly headerHeight: number;
  readonly containerColor: number;
  readonly selectedColor: number;
  readonly indicatorColor: number;
  readonly unselectedColor: number;
  readonly actionColor: number;
  readonly actionContentColor: number;
  readonly onTabLongPress: (event: NativeSyntheticEvent<{ tab: string }>) => void;
  readonly onTabSelected: (
    event: NativeSyntheticEvent<{ readonly tab: AndroidWorkspaceNavigationTab }>,
  ) => void;
  readonly onNewThread: () => void;
  readonly onOverlayChange: (event: NativeSyntheticEvent<{ readonly overlay: boolean }>) => void;
}

const TAB_TITLES = {
  ...NAVIGATION_TAB_LABELS,
  threads: msg({ context: "navigation tab, list of chat threads" })`Chats`,
  settings: msg("Settings"),
};

const MAX_VISIBLE_BOTTOM_SLOTS = 4;

const NativeNavigation = requireNativeView<NativeNavigationProps>("T3WorkspaceNavigation");

function nativeColor(value: string) {
  const color = processColor(value);
  return typeof color === "number" ? color : 0;
}

export function AndroidWorkspaceNavigation(props: {
  readonly onNewThread: () => void;
  readonly rail?: boolean;
  readonly floating?: boolean;
  readonly fillWidth?: boolean;
  readonly paneWidth?: number;
  readonly onSelect?: () => void;
  /** The rail needs the whole workspace while it widens over the list. */
  readonly onOverlayChange?: (overlay: boolean) => void;
}) {
  const workspace = useWorkspaceTabs()!;
  const gt = useGT();
  const m = useMessages();
  const order = useNavigationTabOrder();
  const hidden = useHiddenNavigationTabs();
  const bottomTabs = useVisibleBottomBarTabs();
  const tabBadges = useWorkspaceTabBadges();
  const appUpdateAvailable = useAppUpdateAvailable();
  const { showPending, pendingSheet } = usePendingThreadsSheet(tabBadges);
  const badgeForTab = (tab: string, settingsSelected: boolean) =>
    workspaceTabBadge(tabBadges, tab, appUpdateAvailable && !settingsSelected);
  const badgeValues = (tabsForBar: ReadonlyArray<string>, settingsSelected: boolean) => {
    const values: Record<string, string> = {};
    for (const tab of tabsForBar) {
      const badge = badgeForTab(tab, settingsSelected);
      const label = badge === null ? null : tabBadgeLabel(badge);
      if (label !== null) values[tab] = label;
    }
    return values;
  };
  const root = useAndroidWorkspaceRoot();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const toolbar = useToolbarLayout();
  const connectionState = useWorkspaceConnectionState();
  const keyboardVisible = useSoftKeyboardShowing();
  const { layout } = useAdaptiveWorkspaceLayout();
  const { themeAppearance, themeVariables: colors } = useAppearancePreferences();
  const { scale, fabSize } = useAndroidControlSizing();
  const window = useWindowDimensions();
  const rail = Boolean(props.rail);
  const floating = !rail && Boolean(props.floating);
  const { containerColor, indicatorColor, selectedColor, unselectedColor } =
    androidWorkspaceNavigationColors(colors, rail, floating);

  const handleSelectTab = (tab: BottomBarTab) => {
    Keyboard.dismiss();
    if (tab !== "settings") workspace.dispatch({ type: "select", tab });
    // Reset the root stack even when a nested settings navigator has focus.
    // The provider renders inside the root stack's layout, so the container's root state is
    // that stack's current state.
    const rootState = rootNavigationRef.getRootState();
    // Between list tabs over Home alone the reset changes nothing, but its new state object
    // still re-renders every screen that reads focus.
    const alreadyHome =
      tab !== "settings" && rootState?.routes.length === 1 && rootState.routes[0]?.name === "Home";
    if (root && rootState && !alreadyHome) {
      navigation.dispatch({
        ...CommonActions.reset(
          androidWorkspaceTabNavigationState(rootState, tab, layout.usesSplitView),
        ),
        target: root.key,
      });
    }
    props.onSelect?.();
  };

  if (!rail && keyboardVisible) return null;

  if (rail) {
    const railTabs = [...visibleNavigationTabs(order, hidden, 5), "settings" as const];
    const selectedRailTab = selectedNavigationTab(
      order,
      workspace.state.selectedTab,
      root?.settingsOpen ?? false,
      hidden,
      5,
    );
    return (
      <View style={{ flex: 1 }}>
        {pendingSheet}
        <NativeNavigation
          onTabLongPress={({ nativeEvent }) => showPending(nativeEvent.tab)}
          rail
          floating={false}
          tabs={railTabs}
          tabTitles={Object.fromEntries(railTabs.map((tab) => [tab, m(TAB_TITLES[tab])]))}
          expandedTabTitles={{ pullRequests: gt`Pull requests` }}
          newThreadTitle={gt`New thread`}
          selectedTab={selectedRailTab}
          badges={badgeValues(railTabs, selectedRailTab === "settings")}
          dark={themeAppearance === "dark"}
          textScale={scale}
          newEnabled={connectionState.hasConnections}
          safeAreaTop={toolbar.paddingTop}
          safeAreaBottom={insets.bottom}
          headerHeight={toolbar.height}
          containerColor={nativeColor(containerColor)}
          selectedColor={nativeColor(selectedColor)}
          indicatorColor={nativeColor(indicatorColor)}
          unselectedColor={nativeColor(unselectedColor)}
          actionColor={nativeColor(colors["--color-primary"])}
          actionContentColor={nativeColor(colors["--color-primary-foreground"])}
          onTabSelected={(event) => handleSelectTab(event.nativeEvent.tab)}
          onNewThread={() => {
            Keyboard.dismiss();
            props.onNewThread();
          }}
          onOverlayChange={(event) => props.onOverlayChange?.(event.nativeEvent.overlay)}
          style={{ flex: 1 }}
        />
      </View>
    );
  }

  const selectedBottomTab: BottomBarTab =
    (root?.settingsOpen ?? false) || !bottomTabs.includes(workspace.state.selectedTab)
      ? "settings"
      : workspace.state.selectedTab;
  const scrollable = bottomTabs.length > MAX_VISIBLE_BOTTOM_SLOTS;
  const visibleSlots = Math.min(MAX_VISIBLE_BOTTOM_SLOTS, Math.max(1, bottomTabs.length));

  if (floating) {
    // FloatingWorkspaceTabs starts the bar at the left inset, so a cutout narrows the room.
    const barWidth = floatingTabsBarWidth(props.paneWidth ?? window.width, insets.left);
    const metrics = floatingTabsMetrics(visibleSlots, scale, fabSize, barWidth, props.fillWidth);
    const pillPadding = 4;
    const itemWidth = Math.max(44, (metrics.pill - pillPadding * 2) / visibleSlots);
    const itemHeight = Math.max(40, metrics.height - pillPadding * 2);

    return (
      <View
        style={{
          padding: FLOATING_TABS.shadow,
        }}
      >
        <View
          style={{
            width: metrics.pill,
            height: metrics.height,
            borderRadius: metrics.height / 2,
            backgroundColor: containerColor,
            overflow: "hidden",
            elevation: 6,
            shadowColor: "#000000",
            shadowOpacity: themeAppearance === "dark" ? 0.35 : 0.16,
            shadowRadius: 8,
            shadowOffset: { width: 0, height: 3 },
          }}
        >
          {pendingSheet}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            scrollEnabled={scrollable}
            bounces={false}
            overScrollMode="never"
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              paddingHorizontal: pillPadding,
              alignItems: "center",
              height: metrics.height,
            }}
          >
            {bottomTabs.map((tab) => {
              const isSelected = selectedBottomTab === tab;
              const label = m(TAB_TITLES[tab]);
              return (
                <Pressable
                  key={tab}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: isSelected }}
                  accessibilityLabel={label}
                  onLongPress={
                    tab === "bots" || workspaceTabBadge(tabBadges, tab)?.count
                      ? () => showPending(tab)
                      : undefined
                  }
                  onPress={() => handleSelectTab(tab)}
                  style={{
                    width: itemWidth,
                    height: itemHeight,
                    borderRadius: itemHeight / 2,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {isSelected ? (
                    <View
                      pointerEvents="none"
                      style={{
                        position: "absolute",
                        top: 0,
                        right: 0,
                        bottom: 0,
                        left: 0,
                        borderRadius: itemHeight / 2,
                        backgroundColor: indicatorColor,
                      }}
                    />
                  ) : null}
                  <View>
                    <SymbolView
                      name={BOTTOM_BAR_TAB_ICONS[tab]}
                      size={22}
                      tintColor={isSelected ? selectedColor : unselectedColor}
                    />
                    {(() => {
                      const badge = badgeForTab(tab, selectedBottomTab === "settings");
                      return badge === null ? null : <TabNotificationBadge badge={badge} />;
                    })()}
                  </View>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </View>
    );
  }

  const dockWidth = props.paneWidth ?? window.width;
  const dockHeight = 80 * Math.max(1, scale);
  const itemWidth = dockWidth / visibleSlots;

  return (
    <View style={{ backgroundColor: containerColor, paddingBottom: insets.bottom }}>
      {pendingSheet}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        scrollEnabled={scrollable}
        bounces={false}
        overScrollMode="never"
        keyboardShouldPersistTaps="handled"
        style={{ height: dockHeight }}
        contentContainerStyle={{ alignItems: "center" }}
      >
        {bottomTabs.map((tab) => {
          const isSelected = selectedBottomTab === tab;
          const label = m(TAB_TITLES[tab]);
          return (
            <Pressable
              key={tab}
              accessibilityRole="tab"
              accessibilityState={{ selected: isSelected }}
              accessibilityLabel={label}
              onLongPress={
                tab === "bots" || workspaceTabBadge(tabBadges, tab)?.count
                  ? () => showPending(tab)
                  : undefined
              }
              onPress={() => handleSelectTab(tab)}
              style={{
                width: itemWidth,
                height: dockHeight,
                alignItems: "center",
                justifyContent: "center",
                gap: 4,
                paddingHorizontal: 4,
              }}
            >
              <View
                style={{
                  width: 64,
                  height: 32,
                  borderRadius: 16,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {isSelected ? (
                  <View
                    pointerEvents="none"
                    style={{
                      position: "absolute",
                      top: 0,
                      right: 0,
                      bottom: 0,
                      left: 0,
                      borderRadius: 16,
                      backgroundColor: indicatorColor,
                    }}
                  />
                ) : null}
                <View>
                  <SymbolView
                    name={BOTTOM_BAR_TAB_ICONS[tab]}
                    size={22}
                    tintColor={isSelected ? selectedColor : unselectedColor}
                  />
                  {(() => {
                    const badge = badgeForTab(tab, selectedBottomTab === "settings");
                    return badge === null ? null : <TabNotificationBadge badge={badge} />;
                  })()}
                </View>
              </View>
              <Text
                numberOfLines={1}
                style={{
                  fontSize: 12,
                  lineHeight: 16,
                  fontWeight: isSelected ? "600" : "500",
                  color: isSelected ? selectedColor : unselectedColor,
                }}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

export function FloatingWorkspaceTabs(props: {
  readonly fillWidth?: boolean;
  readonly onNewThread: () => void;
  readonly paneWidth?: number;
  readonly onSelect?: () => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        left: Math.max(insets.left, FLOATING_TABS.edge) - FLOATING_TABS.shadow,
        right: 0,
        bottom: insets.bottom + FLOATING_TABS.bottom - FLOATING_TABS.shadow,
        alignItems: "flex-start",
      }}
    >
      <AndroidWorkspaceNavigation {...props} floating />
    </View>
  );
}
