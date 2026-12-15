import { overflowNavigationTabs } from "../layout/workspace/navigation-tab-order";
import {
  NAVIGATION_TAB_ICONS,
  WORKSPACE_TAB_LABELS,
  useNavigationTabOrder,
  useHiddenNavigationTabs,
} from "../layout/workspace/navigation-tabs";
import { currentWorkspaceSelections } from "../layout/workspace/workspace-selection-store";
import { rememberedSettingsPage } from "../layout/workspace/workspace-tab-navigation";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../layout/workspace/WorkspaceTabsContext";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { EmptyState } from "../../components/ui/EmptyState";
import { useCloudAuth as useAuth, useCloudUser as useUser } from "../cloud/CloudAuthProvider";
import { useNavigation, useNavigationState } from "@react-navigation/native";
import * as Application from "expo-application";
import Constants from "expo-constants";
import { use, useState, type ComponentProps } from "react";
import { Platform, Pressable, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useK3ReleaseUpdate } from "../updates/k3ReleaseUpdate";
import { useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { deriveProjectGroupLabel } from "@t3tools/client-runtime/state/project-grouping";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { hasCloudPublicConfig } from "../cloud/publicConfig";
import { useSavedRemoteConnections } from "../../state/use-remote-environment-registry";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsSection, SettingsSidebarContext } from "./components/SettingsSection";
import { SettingsScreen } from "./components/SettingsScreen";
import type { SettingsPageTarget } from "./components/settings-page-targets";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";
import { useK3RelayAccountState } from "../k3relay/hostApi";
import { filterSettingsSections } from "./settings-search";
import { usePaneRole } from "../../components/ui/Pane";
import { useGT, useMessages } from "gt-react-native";

export function SettingsRouteScreen() {
  const list = useSettingsListPlacement();
  return <SettingsListScreen sidebar={list.sidebar} selected={list.selected} />;
}

/** The Settings list inside a workspace shell that draws its bar, title and search itself. */
export function WorkspaceSettingsList() {
  const list = useSettingsListPlacement();
  return (
    <SettingsSidebarContext value={list.sidebar ? { selected: list.selected } : null}>
      <View className="flex-1 bg-screen">
        <SettingsListContent />
      </View>
    </SettingsSidebarContext>
  );
}

function useSettingsListPlacement() {
  const sidebar = usePaneRole() === "sidebar";
  // The page open beside the list: the route right above the Settings tab's route. While
  // another tab is open this list stays mounted, hidden, and must keep showing the page Settings
  // reopens on; otherwise returning shows it unselected for a frame before the page arrives.
  const selected = useNavigationState((state) => {
    const list = state.routes.findIndex((route) => route.name === "Settings");
    return list < 0
      ? rememberedSettingsPage(currentWorkspaceSelections())
      : (state.routes[list + 1]?.name ?? null);
  });
  return { sidebar, selected };
}

function SettingsListContent() {
  return hasCloudPublicConfig() ? <ConfiguredSettingsRouteScreen /> : <LocalSettingsRouteScreen />;
}

export function SettingsListScreen(props: {
  readonly sidebar: boolean;
  readonly selected: string | null;
}) {
  const gt = useGT();
  const workspace = useWorkspaceTabControls();
  const settingsQuery = useWorkspaceTabsSelector((state) => state.tabs.settings.query);
  const environmentMenu = useSettingsEnvironmentMenu();
  return (
    <SettingsSidebarContext value={props.sidebar ? { selected: props.selected } : null}>
      <View className="flex-1 bg-screen">
        <SettingsScreen
          title={gt`Settings`}
          workspaceRoot={props.sidebar}
          menus={[environmentMenu]}
          search={
            workspace
              ? {
                  value: settingsQuery ?? "",
                  onChangeText: (query) =>
                    workspace.dispatch({ type: "query", tab: "settings", query }),
                  placeholder: gt`Search settings`,
                }
              : undefined
          }
        >
          <SettingsListContent />
        </SettingsScreen>
      </View>
    </SettingsSidebarContext>
  );
}

type SettingsListRow = ComponentProps<typeof SettingsRow> & { readonly id: string };

interface SettingsListSection {
  readonly title?: string;
  readonly rows: readonly SettingsListRow[];
}

function ConfiguredSettingsRouteScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const { isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const { user } = useUser();
  const { savedConnectionsById } = useSavedRemoteConnections();
  const accountLabel = !isLoaded
    ? gt`Checking`
    : !isSignedIn
      ? gt`Sign in`
      : (user?.primaryEmailAddress?.emailAddress ?? gt`Signed in`);

  return (
    <SettingsList
      connections={[
        {
          id: "account",
          icon: "person.crop.circle",
          label: gt`K3 Account`,
          value: accountLabel,
          disabled: !isLoaded,
          onPress: () => navigation.navigate("SettingsAuth"),
        },
        environmentsRow(gt`Environments`, Object.keys(savedConnectionsById).length),
        {
          id: "SettingsNotifications",
          icon: "bell.badge",
          label: gt`Notifications`,
          target: "SettingsNotifications",
        },
      ]}
    />
  );
}

function LocalSettingsRouteScreen() {
  const gt = useGT();
  const { savedConnectionsById } = useSavedRemoteConnections();
  return (
    <SettingsList
      connections={[environmentsRow(gt`Environments`, Object.keys(savedConnectionsById).length)]}
    />
  );
}

function environmentsRow(
  label: string,
  count: number,
  extra?: Partial<Pick<SettingsListRow, "id" | "showSelection">>,
): SettingsListRow {
  return {
    id: extra?.id ?? "SettingsEnvironments",
    icon: "desktopcomputer",
    label,
    value: `${count}`,
    valuePosition: "trailing",
    target: "SettingsEnvironments",
    showSelection: extra?.showSelection,
  };
}

function SettingsList(props: { readonly connections: readonly SettingsListRow[] }) {
  const gt = useGT();
  const m = useMessages();
  // UIKit's scroll-edge material takes the scroll view's own color; like the chat list, match
  // the sidebar's surface so the bar doesn't darken over content at rest.
  // Grouped cards only lift off the screen surface; the drawer is as dark as they are.
  const listSurface = use(SettingsSidebarContext) ? "bg-drawer" : "bg-screen";
  const insets = useSafeAreaInsets();
  // UIKit insets the scroll view by its column's safe area, which this context can report as 0.
  const bottomSafeArea = useNativeColumnLayoutMetrics()?.safeArea.bottom ?? insets.bottom;
  const workspace = useWorkspaceTabControls();
  const query = useWorkspaceTabsSelector((state) => state.tabs.settings.query) ?? "";
  const isSearching = query.trim().length > 0;
  const [quickMenuOpen, setQuickMenuOpen] = useState(true);
  const overflowRows = useOverflowRows();
  const appVersion =
    Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? "0.0.0";
  const { state: releaseUpdate } = useK3ReleaseUpdate(appVersion, Platform.OS);
  const {
    shortcuts,
    extraConnections,
    sections: indexSections,
  } = useSettingsIndexSections(
    releaseUpdate.status === "available" ? releaseUpdate.latestVersion : null,
  );
  const connectionRows = [...props.connections, ...extraConnections];
  const primaryTargets = new Set(
    [...connectionRows, ...indexSections.flatMap((section) => section.rows)]
      .map((row) => row.target)
      .filter((target): target is SettingsPageTarget => target !== undefined),
  );
  const quickRows = !isSearching
    ? shortcuts
    : shortcuts.filter((row) => !row.target || !primaryTargets.has(row.target));
  const sections = filterSettingsSections(
    [
      ...(isSearching && quickRows.length > 0 ? [{ title: gt`Quick menu`, rows: quickRows }] : []),
      ...(overflowRows.length > 0 ? [{ rows: overflowRows }] : []),
      { title: gt`Connections`, rows: connectionRows },
      ...indexSections,
    ],
    query,
    m,
  );

  return (
    <View collapsable={false} className="flex-1">
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className={`flex-1 ${listSurface}`}
        contentContainerClassName="gap-4 px-5 pt-4"
        contentContainerStyle={{
          // The workspace's clearance keeps the last row above its search field and keyboard.
          paddingBottom:
            Platform.OS === "ios"
              ? Math.max(Math.max(bottomSafeArea, 18) + 18, workspace?.bottomClearance ?? 0) -
                bottomSafeArea
              : Math.max(Math.max(insets.bottom, 18) + 18, workspace?.bottomClearance ?? 0),
        }}
      >
        {releaseUpdate.status === "available" && query.trim().length === 0 ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void tryOpenExternalUrl(releaseUpdate.downloadUrl);
            }}
            className="flex-row items-center gap-3 rounded-2xl border border-primary/35 bg-primary/12 px-4 py-3 active:opacity-80"
          >
            <View className="size-2.5 rounded-full bg-info" />
            <View className="flex-1">
              <Text className="text-sm font-semibold text-foreground">
                {gt`K3 Code v${{ version: releaseUpdate.latestVersion }} is available`}
              </Text>
              <Text className="text-xs text-foreground-muted">
                {gt`Tap to download the latest update`}
              </Text>
            </View>
            <Text className="text-xs font-semibold text-primary">{gt`Download`}</Text>
          </Pressable>
        ) : null}
        {!isSearching && quickRows.length > 0 ? (
          <View className="gap-2">
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: quickMenuOpen }}
              onPress={() => setQuickMenuOpen((open) => !open)}
              className="flex-row items-center justify-between gap-2 px-2 py-0.5 active:opacity-70"
            >
              <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
                {gt`Quick menu`}
              </Text>
              <SymbolView
                name={quickMenuOpen ? "chevron.down" : "chevron.right"}
                size={13}
                tintColorClassName="accent-foreground-muted"
              />
            </Pressable>
            {quickMenuOpen ? (
              <SettingsSection>
                {quickRows.map(({ id, ...row }) => (
                  <SettingsRow key={id} {...row} />
                ))}
              </SettingsSection>
            ) : null}
          </View>
        ) : null}
        {sections.length ? (
          sections.map((section, index) => (
            <SettingsSection key={section.title ?? `untitled-${index}`} title={section.title}>
              {section.rows.map(({ id, ...row }) => (
                <SettingsRow key={id} {...row} />
              ))}
            </SettingsSection>
          ))
        ) : (
          <EmptyState
            variant="plain"
            title={gt`No results`}
            detail={gt`No settings match “${{ query: query.trim() }}”.`}
          />
        )}
      </ScrollView>
    </View>
  );
}

function useSettingsIndexSections(availableAppVersion: string | null): {
  readonly shortcuts: SettingsListRow[];
  readonly extraConnections: SettingsListRow[];
  readonly sections: SettingsListSection[];
} {
  const gt = useGT();
  const { selectedTargets, projectGroups, selectedProjectKey } = useSettingsEnvironmentFilter();
  const primaryEnvironmentId = selectedTargets[0]?.environmentId ?? null;
  const { state: k3RelayAccount } = useK3RelayAccountState(primaryEnvironmentId);
  const hasKinocodeAccount =
    k3RelayAccount?.signedIn === true && k3RelayAccount.provider === "kinocode";
  const { savedConnectionsById } = useSavedRemoteConnections();
  const noServerTargets = selectedTargets.length === 0;
  const selectedProject = projectGroups.find((group) => group.key === selectedProjectKey);
  const scopedProjectMembers =
    selectedProject?.members
      .map((member) => member.project)
      .filter((project) =>
        selectedTargets.some((target) => target.environmentId === project.environmentId),
      ) ?? [];
  const projectLabel =
    selectedProject && scopedProjectMembers.length > 0
      ? deriveProjectGroupLabel({
          groupKey: selectedProject.key,
          representative: scopedProjectMembers[0]!,
          members: scopedProjectMembers,
        })
      : (selectedProject?.label ?? gt`Unavailable project`);
  const page = (
    target: SettingsPageTarget,
    icon: SettingsListRow["icon"],
    label: string,
    extra?: Partial<
      Pick<SettingsListRow, "id" | "disabled" | "value" | "valuePosition" | "showSelection">
    >,
  ): SettingsListRow => ({ id: extra?.id ?? target, icon, label, target, ...extra });
  const serverPage = (
    target: SettingsPageTarget,
    icon: SettingsListRow["icon"],
    label: string,
    extra?: Partial<Pick<SettingsListRow, "id" | "showSelection">>,
  ) => page(target, icon, label, { disabled: noServerTargets, ...extra });
  const quickPage = (
    target: SettingsPageTarget,
    icon: SettingsListRow["icon"],
    label: string,
    disabled = false,
  ) => page(target, icon, label, { id: `quick:${target}`, disabled, showSelection: false });
  // The same pages and groups as Settings on web, minus what mobile has no setting for.
  return {
    shortcuts: [
      environmentsRow(gt`Environments`, Object.keys(savedConnectionsById).length, {
        id: "quick:SettingsEnvironments",
        showSelection: false,
      }),
      quickPage("SettingsProviderAccounts", "person.crop.circle", gt`Providers`, noServerTargets),
      quickPage("SettingsBots", "robot", gt`Bots`, noServerTargets),
      quickPage("SettingsScheduledTasks", "clock", gt`Scheduled tasks`),
      quickPage("SettingsQuickPrompts", "bubble.left.and.bubble.right", gt`Quick prompts`),
      quickPage("SettingsNavigation", "line.3.horizontal", gt`Navigation tabs`),
    ],
    extraConnections: hasKinocodeAccount
      ? [serverPage("SettingsKinocode", "chart.bar.xaxis", gt`Kinocode`)]
      : [],
    sections: [
      {
        rows: [
          page("SettingsOrganization", "gearshape", gt`General`),
          page("SettingsAppearance", "paintbrush", gt`Appearance`),
          page("SettingsThreadRows", "text.alignleft", gt`Thread rows`),
          page("SettingsFollowUp", "bubble.left.and.bubble.right", gt`Chat`),
          page("SettingsQuickPrompts", "bubble.left.and.bubble.right", gt`Quick prompts`),
          page("SettingsNavigation", "line.3.horizontal", gt`Navigation tabs`),
          page("SettingsKeyboard", "keyboard", gt`Keyboard`),
          page("SettingsVoice", "mic", gt`Voice`),
        ],
      },
      {
        title: gt`Agents`,
        rows: [
          serverPage("SettingsProviderAccounts", "person.crop.circle", gt`Providers`),
          serverPage("SettingsThreads", "text.bubble", gt`Threads`),
          page("SettingsScheduledTasks", "clock", gt`Scheduled tasks`),
          serverPage("SettingsBots", "robot", gt`Bots`),
          serverPage("SettingsExternalMcp", "server.rack", gt`Use in another app (MCP)`),
        ],
      },
      {
        title: gt`Code`,
        rows: [
          page(
            "SettingsProjectOverview",
            "folder",
            gt`Projects`,
            selectedProjectKey !== null ? { value: projectLabel } : undefined,
          ),
          serverPage(
            "SettingsEnvironmentSourceControl",
            "arrow.triangle.branch",
            gt`Source control & issues`,
          ),
          serverPage("SettingsWorktrees", "square.on.square", gt`Worktrees`),
        ],
      },
      {
        rows: [
          serverPage("SettingsEnvironmentMaintenance", "arrow.clockwise", gt`Maintenance`),
          page("SettingsLabs", "flask", gt`Labs`),
          page(
            "SettingsAbout",
            "info.circle",
            gt`About`,
            availableAppVersion
              ? { value: `● v${availableAppVersion}`, valuePosition: "trailing" }
              : undefined,
          ),
          page("SettingsArchive", "archivebox", gt`Archive`),
        ],
      },
    ],
  };
}

function useOverflowRows(): SettingsListRow[] {
  const m = useMessages();
  const order = useNavigationTabOrder();
  const hidden = useHiddenNavigationTabs();
  const tabs = Platform.OS === "android" ? [] : overflowNavigationTabs(order, hidden);
  const selectTab = useSelectWorkspaceTab();
  return tabs.map((tab) => ({
    id: tab,
    icon: NAVIGATION_TAB_ICONS[tab],
    label: m(WORKSPACE_TAB_LABELS[tab]),
    onPress: () => selectTab(tab),
  }));
}
