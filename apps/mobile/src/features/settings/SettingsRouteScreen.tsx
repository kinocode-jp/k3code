import {
  visibleSettingsCategories,
  settingsCategories,
  settingsShortcuts,
  type DirectoryItem,
} from "@t3tools/shared/settingsDirectory";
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
import { SymbolView } from "../../components/ui/AppSymbol";
import { EmptyState } from "../../components/ui/EmptyState";
import { useCloudAuth as useAuth, useCloudUser as useUser } from "../cloud/CloudAuthProvider";
import { useNavigationState } from "@react-navigation/native";
import { DEFAULT_MOBILE_FONT_ID, DEFAULT_MOBILE_MONO_FONT_ID } from "../../lib/fontFamilies";
import { manufacturer } from "expo-device";
import { resolveAndroidNavigationStyle } from "../../lib/androidNavigationStyle";
import * as Application from "expo-application";
import Constants from "expo-constants";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { moveShortcut, toggleShortcut } from "@t3tools/shared/quickMenu";
import { useAtomCommand } from "../../state/use-atom-command";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { voiceGrantAtom } from "../voice-input/voiceDestination";
import { changedMobileSettings } from "./changed-settings";
import { resolveMobileSettingsTargets } from "./settings-scoped-server";
import { topics, settingsRowId, type SettingsTopic } from "./settings-topics";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { createContext, use, useState, type ComponentProps } from "react";
import { Platform, Pressable, View } from "react-native";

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
import { openAccount } from "../layout/account-presentation";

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
    const detail = state.routes[list + 1];
    return list < 0
      ? (currentWorkspaceSelections().settingsTopic ??
          rememberedSettingsPage(currentWorkspaceSelections()))
      : settingsRowId(detail);
  });
  return { sidebar, selected };
}

const LocalQuery = createContext("");
function SettingsListContent() {
  return hasCloudPublicConfig() ? <ConfiguredSettingsRouteScreen /> : <LocalSettingsRouteScreen />;
}

export function SettingsListScreen(props: {
  readonly sidebar: boolean;
  readonly selected: string | null;
}) {
  const gt = useGT();
  const workspace = useWorkspaceTabControls();
  const [localQuery, setLocalQuery] = useState("");
  const settingsQuery = useWorkspaceTabsSelector((state) => state.tabs.settings.query);
  const environmentMenu = useSettingsEnvironmentMenu();
  return (
    <SettingsSidebarContext value={props.sidebar ? { selected: props.selected } : null}>
      <View className="flex-1 bg-screen">
        <SettingsScreen
          title={gt`Settings`}
          workspaceRoot={props.sidebar}
          menus={[environmentMenu]}
          search={{
            value: workspace ? (settingsQuery ?? "") : localQuery,
            onChangeText: (query) =>
              workspace
                ? workspace.dispatch({ type: "query", tab: "settings", query })
                : setLocalQuery(query),
            placeholder: gt`Search settings`,
          }}
        >
          <LocalQuery value={localQuery}>
            <SettingsListContent />
          </LocalQuery>
        </SettingsScreen>
      </View>
    </SettingsSidebarContext>
  );
}

type SettingsListRow = ComponentProps<typeof SettingsRow> & { readonly id: string };

interface SettingsListSection {
  readonly categoryId: (typeof settingsCategories)[number]["id"];
  readonly title?: string;

  readonly rows: readonly SettingsListRow[];
}

function ConfiguredSettingsRouteScreen() {
  const gt = useGT();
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
          onPress: openAccount,
        },
        environmentsRow(gt`Environments`, Object.keys(savedConnectionsById).length),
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

const defaults: string[] = settingsShortcuts.map((entry) => entry.mobile);
function SettingsList(props: { readonly connections: readonly SettingsListRow[] }) {
  const gt = useGT();
  const m = useMessages();
  // UIKit's scroll-edge material takes the scroll view's own color; like the chat list, match
  // the sidebar's surface so the bar doesn't darken over content at rest.
  // Grouped cards only lift off the screen surface; the drawer is as dark as they are.
  const sidebar = use(SettingsSidebarContext);
  const [expanded, setExpanded] = useState<string | null | undefined>();
  const [lastSelected, setLastSelected] = useState(sidebar?.selected);
  if (lastSelected !== sidebar?.selected) {
    setLastSelected(sidebar?.selected);
    setExpanded(undefined);
  }
  const [onlyChanged, setOnlyChanged] = useState(false);
  const listSurface = sidebar ? "bg-drawer" : "bg-screen";
  const insets = useSafeAreaInsets();
  // UIKit insets the scroll view by its column's safe area, which this context can report as 0.
  const bottomSafeArea = useNativeColumnLayoutMetrics()?.safeArea.bottom ?? insets.bottom;
  const workspace = useWorkspaceTabControls();
  const query = useWorkspaceTabsSelector((state) => state.tabs.settings.query) ?? use(LocalQuery);
  const overflowRows = useOverflowRows();
  const appVersion =
    Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? "0.0.0";
  const { state: releaseUpdate } = useK3ReleaseUpdate(appVersion, Platform.OS);
  const indexSections = useSettingsIndexSections(
    releaseUpdate.status === "available" ? releaseUpdate.latestVersion : null,
    props.connections,
    onlyChanged,
  );
  const prefs = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  const [editing, setEditing] = useState(false);
  const stored = AsyncResult.isSuccess(prefs) ? prefs.value : undefined;
  const ids = stored?.quickMenu ?? defaults;
  const toggle = (id: string) => void save({ quickMenu: toggleShortcut(ids, id) });

  const rows = indexSections.flatMap((section) => section.rows);
  const quick = Array.from(new Set(ids)).flatMap((id) => {
    const row = rows.find((candidate) => candidate.id === id);
    return row ? [row] : [];
  });
  const visible = new Set(
    visibleSettingsCategories(
      quick.map((row) => row.id),
      "mobile",
    ).map((c) => c.id),
  );
  const sections = filterSettingsSections(
    [
      ...(!onlyChanged && overflowRows.length > 0
        ? [{ title: undefined, rows: overflowRows }]
        : []),

      ...indexSections.filter(
        (section) => onlyChanged || query.trim().length > 0 || visible.has(section.categoryId),
      ),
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
        <SettingsSection>
          <SettingsSwitchRow
            label={gt`Changed settings`}
            value={onlyChanged}
            onValueChange={setOnlyChanged}
          />
        </SettingsSection>
        {!onlyChanged && releaseUpdate.status === "available" && query.trim().length === 0 ? (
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
        {!onlyChanged && !query.trim() && stored && (
          <View className="gap-2">
            <View className="flex-row items-center gap-4 px-2">
              <Text className="flex-1 font-t3-medium text-foreground">{gt`Quick menu`}</Text>
              {editing && (
                <Pressable
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={() => void save({ quickMenu: defaults })}
                >
                  <Text className="text-primary">{gt`Reset`}</Text>
                </Pressable>
              )}
              <Pressable
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => setEditing(!editing)}
              >
                <Text className="text-primary">{editing ? gt`Done` : gt`Edit`}</Text>
              </Pressable>
            </View>
            <View className="flex-row flex-wrap">
              {quick.map(({ id, ...row }, index) => (
                <View key={id} className="w-1/2 p-1">
                  <SettingsRow
                    {...row}
                    tile
                    label={
                      m(settingsShortcuts.find((entry) => entry.mobile === id)?.title) ?? row.label
                    }
                    value={
                      !row.disabled &&
                      ["SettingsBots", "google", "cloudStorage"].includes(id) &&
                      !stored.seenHighlights?.includes(id)
                        ? gt`NEW`
                        : undefined
                    }
                    onLongPress={() => toggle(id)}
                    {...(id === "SettingsOrganization"
                      ? {
                          target: undefined,
                          onPress: () =>
                            setExpanded(
                              indexSections.find((section) =>
                                section.rows.some((row) => row.id === id),
                              )?.rows[0]?.id,
                            ),
                        }
                      : {})}
                  />
                  {editing && (
                    <View className="flex-row justify-around">
                      {[-1, 1].map((offset) => {
                        const neighbor = quick[index + offset];
                        return (
                          <Pressable
                            key={offset}
                            accessibilityRole="button"
                            accessibilityLabel={offset < 0 ? gt`Move up` : gt`Move down`}
                            className="p-3"
                            disabled={!neighbor}
                            onPress={() =>
                              neighbor &&
                              void save({ quickMenu: moveShortcut(ids, id, neighbor.id) })
                            }
                          >
                            <Text
                              className={neighbor ? "text-foreground" : "text-foreground-muted"}
                            >
                              {offset < 0 ? "↑" : "↓"}
                            </Text>
                          </Pressable>
                        );
                      })}
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={gt`Remove from quick menu`}
                        className="p-3"
                        onPress={() => toggle(id)}
                      >
                        <Text className="text-foreground">×</Text>
                      </Pressable>
                    </View>
                  )}
                </View>
              ))}
            </View>
          </View>
        )}
        {sections.length ? (
          sections.map((section) => {
            const id = section.rows[0]!.id;
            const alwaysOpen = !section.title || query.trim().length > 0 || onlyChanged;
            const open =
              alwaysOpen ||
              (expanded === undefined
                ? section.rows.some((row) => row.id === sidebar?.selected)
                : expanded === id);
            return (
              <View key={id} className="gap-2">
                {section.title && !alwaysOpen ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded: open }}
                    onPress={() => setExpanded(open ? null : id)}
                    className="flex-row items-center gap-3 rounded-2xl bg-card px-4 py-3 active:opacity-70"
                  >
                    <View className="flex-1 gap-1">
                      <Text className="font-t3-medium text-foreground">{section.title}</Text>
                      {!open ? (
                        <Text
                          numberOfLines={1}
                          textRole="footnote"
                          className="text-foreground-muted"
                        >
                          {section.rows
                            .slice(0, 3)
                            .map((row) => row.label)
                            .join(" · ")}
                        </Text>
                      ) : null}
                    </View>
                    <Text className="text-foreground-muted">{section.rows.length}</Text>
                    <SymbolView
                      name={open ? "chevron.down" : "chevron.right"}
                      size={14}
                      tintColorClassName="accent-foreground-muted"
                    />
                  </Pressable>
                ) : null}
                {open ? (
                  <SettingsSection title={alwaysOpen ? section.title : undefined}>
                    {section.rows.map(({ id: rowId, ...row }) => (
                      <SettingsRow
                        key={rowId}
                        {...row}
                        {...(editing &&
                        stored &&
                        !onlyChanged &&
                        rows.some((item) => item.id === rowId)
                          ? {
                              target: undefined,
                              topic: undefined,
                              disabled: false,
                              onPress: () => toggle(rowId),
                              value: ids.includes(rowId)
                                ? gt`Remove from quick menu`
                                : gt`Pin to quick menu`,
                              valuePosition: "below" as const,
                            }
                          : {})}
                        onLongPress={
                          stored && rows.some((item) => item.id === rowId)
                            ? () => toggle(rowId)
                            : undefined
                        }
                      />
                    ))}
                  </SettingsSection>
                ) : null}
              </View>
            );
          })
        ) : onlyChanged && !query.trim() ? (
          <Text className="py-8 text-center text-foreground-muted">{gt`No changes to show`}</Text>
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

function useSettingsIndexSections(
  availableAppVersion: string | null,
  connections: readonly SettingsListRow[],
  onlyChanged: boolean,
): SettingsListSection[] {
  const m = useMessages();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const grant = useAtomValue(voiceGrantAtom);
  const gt = useGT();
  const { availableTargets, selectedTargets, projectGroups, selectedProjectKey } =
    useSettingsEnvironmentFilter();
  const primaryEnvironmentId = selectedTargets[0]?.environmentId ?? null;
  const { state: k3RelayAccount } = useK3RelayAccountState(primaryEnvironmentId);
  const hasKinocodeAccount =
    k3RelayAccount?.signedIn === true && k3RelayAccount.provider === "kinocode";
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
  const topicPage = (topic: SettingsTopic, icon: SettingsListRow["icon"]): SettingsListRow => {
    const { page: target, title } = topics[topic];
    return {
      id: topic,
      topic,
      icon,
      label: m(title),
      target,
      disabled:
        (selectedProjectKey === null ? availableTargets.length === 0 : noServerTargets) &&
        (target === "SettingsThreads" || (target === "SettingsLabs" && topic !== "folders")),
      ...(target === "SettingsLabs" ? { value: gt`Beta`, valuePosition: "trailing" as const } : {}),
    };
  };
  const byItem: Partial<Record<DirectoryItem, readonly SettingsListRow[]>> = {
    language: [page("SettingsLanguage", "gearshape", gt`Language`)],
    "project-grouping": [page("SettingsOrganization", "gearshape", gt`Language & sidebar`)],
    theme: [topicPage("themes", "paintbrush")],
    "interface-font": [topicPage("text", "text.alignleft")],
    "terminal-font": [topicPage("terminal", "keyboard")],
    "boring-sidebar": [topicPage("folders", "folder")],
    "sidebar-row-layout": [page("SettingsThreadRows", "text.alignleft", gt`Thread rows`)],
    "navigation-entries": [page("SettingsNavigation", "line.3.horizontal", gt`Navigation tabs`)],
    keybindings: [page("SettingsKeyboard", "keyboard", gt`Keyboard`)],
    "thread-notifications": [page("SettingsNotifications", "bell.badge", gt`Notifications`)],
    "follow-up-behavior": [page("SettingsFollowUp", "bubble.left.and.bubble.right", gt`Chat`)],
    "quick-prompts": [
      page("SettingsQuickPrompts", "bubble.left.and.bubble.right", gt`Quick prompts`),
    ],
    "response-streaming": [topicPage("streaming", "text.bubble")],
    "tool-call-visibility": [topicPage("tools", "robot")],
    "thread-groups": [topicPage("groups", "folder")],
    "auto-settle-inactive-threads": [topicPage("settlement", "clock")],
    "voice-microphone": [page("SettingsVoice", "mic", gt`Voice`)],
    "speech-models": [topicPage("hostSpeech", "gearshape")],
    providers: [serverPage("SettingsProviderAccounts", "person.crop.circle", gt`Providers`)],
    "new-threads": [topicPage("defaults", "text.bubble")],
    "fallback-model": [
      serverPage("SettingsFallbackModel", "person.crop.circle", gt`Fallback model`),
    ],
    "usage-providers": [
      page("SettingsUsage", "chart.bar.xaxis", gt`Usage`),
      topicPage("limits", "chart.bar.xaxis"),
    ],
    "prompt-suggestions": [topicPage("suggestions", "text.bubble")],
    "text-generators": [topicPage("models", "robot")],
    "usage-limits-show-used": [topicPage("bars", "chart.bar.xaxis")],
    "background-compaction-beta": [topicPage("compaction", "flask")],
    "project-overview": [
      page(
        "SettingsProjectOverview",
        "folder",
        gt`Projects`,
        selectedProjectKey !== null ? { value: projectLabel } : undefined,
      ),
    ],
    "source-control": [
      serverPage(
        "SettingsEnvironmentSourceControl",
        "arrow.triangle.branch",
        gt`Source control & issues`,
      ),
    ],
    "storage-worktrees-location": [
      serverPage("SettingsWorktrees", "square.on.square", gt`Worktrees`),
    ],
    "worktree-fast-checkout": [topicPage("checkout", "square.on.square")],
    "source-control-writing-style": [topicPage("gitAdvanced", "gearshape")],
    "diff-layout": [topicPage("code", "text.alignleft")],
    bots: [serverPage("SettingsBots", "robot", gt`Bots`)],
    "cloud-storage": [topicPage("cloudStorage", "folder")],
    "colab-gpu": [topicPage("google", "chart.bar.xaxis")],
    "scheduled-tasks": [page("SettingsScheduledTasks", "clock", gt`Scheduled tasks`)],
    "background-activity": [topicPage("automation", "clock")],
    "external-mcp": [serverPage("SettingsExternalMcp", "server.rack", gt`MCP & integrations`)],
    "agent-browser-access": [topicPage("access", "gearshape")],
    "network-access": [topicPage("connections", "gearshape")],
    diagnostics: [page("SettingsDiagnostics", "gearshape", gt`Diagnostics`)],
    "open-source-licenses": [
      page("SettingsOpenSourceLicenses", "info.circle", gt`Open source licenses`),
    ],
    "storage-artifacts": [
      page("SettingsClientStorage", "folder", gt`Client Storage`),
      serverPage("SettingsEnvironmentMaintenance", "arrow.clockwise", gt`Maintenance`),
    ],
    "agent-feedback": [topicPage("feedback", "flask")],
    "app-version": [
      page(
        "SettingsAbout",
        "info.circle",
        gt`About`,
        availableAppVersion
          ? { value: `● v${availableAppVersion}`, valuePosition: "trailing" }
          : undefined,
      ),
    ],
    archive: [page("SettingsArchive", "archivebox", gt`Archived threads`)],
    "connections-environment": connections,
    "kinocode-usage": hasKinocodeAccount
      ? [serverPage("SettingsKinocode", "chart.bar.xaxis", gt`Kinocode`)]
      : [],
  };
  const sections: SettingsListSection[] = settingsCategories.map((category) => ({
    categoryId: category.id,
    title: m(category.title),
    rows: category.topics.flatMap((topic) => topic.items.flatMap((id) => byItem[id] ?? [])),
  }));
  if (!onlyChanged) return sections;
  const targets = resolveMobileSettingsTargets(
    selectedProjectKey === null
      ? availableTargets.filter((t) => !t.serverConfig.settings.mobileSettingsOverride)
      : selectedTargets,
    selectedProjectKey !== null ? scopedProjectMembers : null,
  );
  const changed = changedMobileSettings(
    AsyncResult.isSuccess(preferences) ? preferences.value : {},
    targets.map((target) => target.settings),
    {
      fontId: DEFAULT_MOBILE_FONT_ID,
      monoFontId: DEFAULT_MOBILE_MONO_FONT_ID,
      androidNavigationStyle: resolveAndroidNavigationStyle(
        undefined,
        manufacturer,
        process.env.EXPO_PUBLIC_T3_FLOATING_TABS === "1",
      ),
    },
    { projectSelected: selectedProjectKey !== null, hasVoiceDestination: grant !== null },
  );
  return sections.map((section) => ({
    ...section,
    rows: section.rows.filter((row) => changed.has(row.id)),
  }));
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
