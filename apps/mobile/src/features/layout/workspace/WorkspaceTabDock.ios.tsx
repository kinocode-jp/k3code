import {
  BOTTOM_BAR_TAB_LABELS,
  selectedNavigationTab,
  visibleNavigationTabs,
} from "./navigation-tab-order";
import { useMessages } from "gt-react-native";
import { requireNativeView } from "expo";
import { View, useWindowDimensions, type NativeSyntheticEvent, type ViewProps } from "react-native";
import { useControlTheme } from "../../../components/ui/useControlTheme";
import { nativeSidebarColumnWidth } from "../../../lib/layout";
import { useDeviceType } from "../../../native/native-layout-metrics";
import { useNavigationTabOrder, useHiddenNavigationTabs } from "./navigation-tabs";
import { useWorkspaceTabs } from "./WorkspaceTabsContext";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";
import { useFloatingWorkspaceTabs, useSidebarWorkspaceTabs } from "./useSystemWorkspaceTabBar";
import { useWorkspaceCompose } from "./useWorkspaceCompose";
import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";
import { tabBadgeLabel, workspaceTabBadge } from "./tab-badges";
import { usePendingThreadsSheet } from "./PendingThreadsSheet";
import { useWorkspaceTabBadges } from "./use-workspace-tab-badges";
import { useAppUpdateAvailable } from "../../updates/useAppUpdateAvailable";

const NativeSidebarTabBar = requireNativeView<
  ViewProps & {
    tabs: readonly string[];
    tabLabels: Readonly<Record<string, string>>;
    selectedTab: string;
    selectedColor: string;
    appearance: string;
    /** Notification counts by tab, such as `{ threads: "2" }`; an absent tab shows none. */
    badges: Readonly<Record<string, string>>;
    showsCompose: boolean;
    composeLabel: string;
    compact?: boolean;
    onTabLongPress: (event: NativeSyntheticEvent<{ tab: string }>) => void;
    onSelectionChange: (event: NativeSyntheticEvent<{ tab: string }>) => void;
    onCompose: () => void;
  }
>("T3NativeControls", "SidebarTabBar");

/**
 * The workspace tab bar wherever it's drawn. A sidebar column hosts it so it slides with the
 * column; over a page the window hosts it at the column's width, so both draw the same bar.
 */
export function WorkspaceTabDock(props: { readonly placement: "column" | "window" }) {
  const workspace = useWorkspaceTabs()!;
  const m = useMessages();
  const { layout } = useAdaptiveWorkspaceLayout();
  const deviceType = useDeviceType();
  const { width: windowWidth } = useWindowDimensions();
  const order = useNavigationTabOrder();
  const hidden = useHiddenNavigationTabs();
  const tabs = [...visibleNavigationTabs(order, hidden), "settings" as const];
  const selectTab = useSelectWorkspaceTab();
  const { colors, colorScheme } = useControlTheme();
  const tabBadges = useWorkspaceTabBadges();
  const appUpdateAvailable = useAppUpdateAvailable();
  const { showPending, pendingSheet } = usePendingThreadsSheet(tabBadges);
  const selected = selectedNavigationTab(
    order,
    workspace.state.selectedTab,
    workspace.settingsOpen,
    hidden,
  );
  const badges: Record<string, string> = {};
  for (const tab of tabs) {
    const badge = workspaceTabBadge(tabBadges, tab, appUpdateAvailable && selected !== "settings");
    const label = badge === null ? null : tabBadgeLabel(badge);
    if (label !== null) badges[tab] = label;
  }
  const compose = useWorkspaceCompose();
  // Floating tabs carry compose beside them, and keep its room when it's gone so the tabs hold still.
  const compact = useFloatingWorkspaceTabs();
  // A split view keeps compose in its sidebar, beside the tabs, and never in the detail column.
  const sidebarPicker = useSidebarWorkspaceTabs() === "picker";
  const sidebarCompose = sidebarPicker || (deviceType === "pad" && layout.usesSplitView);
  const onCompose = compact || sidebarCompose ? compose?.onPress : undefined;
  const width =
    props.placement === "column"
      ? undefined
      : deviceType === "pad" && compact
        ? Math.min(280, windowWidth)
        : layout.usesSplitView
          ? nativeSidebarColumnWidth(layout)
          : windowWidth;
  // UIKit loses accessible names when updating nil-titled items in place.
  const tabBarKey = tabs.join(":");
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        left: 0,
        bottom: 0,
        height: 128,
        ...(width === undefined ? { right: 0 } : { width }),
      }}
    >
      {pendingSheet}
      <NativeSidebarTabBar
        onTabLongPress={({ nativeEvent }) => showPending(nativeEvent.tab)}
        key={tabBarKey}
        tabs={tabs}
        tabLabels={Object.fromEntries(tabs.map((tab) => [tab, m(BOTTOM_BAR_TAB_LABELS[tab])]))}
        selectedTab={selected}
        selectedColor={colors["--color-primary"]}
        appearance={colorScheme}
        badges={badges}
        showsCompose={onCompose !== undefined}
        composeLabel={compose?.label ?? ""}
        compact={compact}
        onCompose={() => onCompose?.()}
        onSelectionChange={({ nativeEvent }) => {
          const tab = tabs.find((candidate) => candidate === nativeEvent.tab);
          if (tab) selectTab(tab);
        }}
        // Keep the host stable while UIKit updates the bars' intrinsic size and safe area together.
        style={{
          position: "absolute",
          bottom: 0,
          left: compact ? 8 : 0,
          maxWidth: layout.variant === "medium" && !sidebarCompose ? 280 : undefined,
          right: compact ? 12 + (onCompose ? 0 : 64) : sidebarCompose && !onCompose ? 74 : 0,
          height: 128,
        }}
      />
    </View>
  );
}
