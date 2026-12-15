import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent,
} from "react";
import { flushSync } from "react-dom";
import {
  ArchiveIcon,
  FlaskConicalIcon,
  BotIcon,
  ChevronDownIcon,
  CpuIcon,
  PlugIcon,
  createLucideIcon,
  CalendarClockIcon,
  FileDiffIcon,
  FolderTreeIcon,
  GaugeIcon,
  GitBranchIcon,
  GlobeIcon,
  InfoIcon,
  MessageSquareTextIcon,
  MessagesSquareIcon,
  MonitorSmartphoneIcon,
  PanelsTopLeftIcon,
  KeyboardIcon,
  KeyRoundIcon,
  MicIcon,
  PaletteIcon,
  SearchIcon,
  ServerIcon,
  Settings2Icon,
  SmartphoneIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import * as Schema from "effect/Schema";
import { resolveEventKeys } from "@t3tools/shared/keybindings";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Kbd } from "../ui/kbd";
import { PickerRowContent } from "../ui/picker-row-content";
import {
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarInput,
} from "../ui/sidebar";
import { scrollToSettingsTarget } from "./settingsLayout";
import { useSettingsSectionPrefetch } from "./useSettingsSectionPrefetch";
import {
  searchSettings,
  revealSettingsSearchTarget,
  settingsNavGroups,
  SETTINGS_NAV_LABELS,
  SETTINGS_SECTION_LABELS,
  type SettingsNavGroupId,
  type SettingsPath,
  type SettingsSearchItem,
} from "./settingsSearch";
import {
  useAvailableSettingsSearchItems,
  useHasMcpGatewayEnvironment,
  useHasSecretProvidersEnvironment,
} from "./useAvailableSettingsSearchItems";
import { handleSettingsSectionKeyDown } from "./settingsSectionNavigation";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useK3RelayAccountState } from "../../k3relay/hostApi";

const SnapShotIcon = createLucideIcon("snap-shot", [
  [
    "path",
    {
      d: "M8 3H6a3 3 0 0 0-3 3v2M16 3h2a3 3 0 0 1 3 3v2M21 16v2a3 3 0 0 1-3 3h-2M8 21H6a3 3 0 0 1-3-3v-2",
      key: "capture-frame",
    },
  ],
  ["rect", { width: "10", height: "8", x: "7", y: "8", rx: "2", key: "window" }],
  ["circle", { cx: "12", cy: "12", r: "1.5", key: "lens" }],
]);

const T3ConnectSidebarSignIn = lazy(() =>
  import("../clerk/T3ConnectSidebarSignIn").then((module) => ({
    default: module.T3ConnectSidebarSignIn,
  })),
);
const T3ConnectSidebarAvatar = lazy(() =>
  import("../clerk/T3ConnectSidebarSignIn").then((module) => ({
    default: module.T3ConnectSidebarAvatar,
  })),
);

const SETTINGS_SECTION_ICONS: Readonly<
  Record<SettingsPath, ComponentType<{ className?: string }>>
> = {
  "/settings/general": Settings2Icon,
  "/settings/diagnostics": WrenchIcon,
  "/settings/voice": MicIcon,
  "/settings/appearance": PaletteIcon,
  "/settings/chat": MessageSquareTextIcon,
  "/settings/quick-prompts": MessageSquareTextIcon,
  "/settings/diffs": FileDiffIcon,
  "/settings/projects": PanelsTopLeftIcon,
  "/settings/keybindings": KeyboardIcon,
  "/settings/snap-shot": SnapShotIcon,
  "/settings/providers": CpuIcon,
  "/settings/tools": PlugIcon,
  "/settings/threads": MessagesSquareIcon,
  "/settings/browser": GlobeIcon,
  "/settings/devices": MonitorSmartphoneIcon,
  "/settings/scheduled-tasks": CalendarClockIcon,
  "/settings/bots": BotIcon,
  "/settings/source-control": GitBranchIcon,
  "/settings/worktrees": FolderTreeIcon,
  "/settings/connections": ServerIcon,
  "/settings/access": SmartphoneIcon,
  "/settings/kinocode": GaugeIcon,
  "/settings/secrets": KeyRoundIcon,
  "/settings/maintenance": WrenchIcon,
  "/settings/labs": FlaskConicalIcon,
  "/settings/about": InfoIcon,
  "/settings/archived": ArchiveIcon,
};

// Detail pages without a nav entry highlight the page that links to them.
const SETTINGS_DETAIL_PAGE_PARENTS: Readonly<Record<string, SettingsPath>> = {
  "/settings/diagnostics": "/settings/maintenance",
  "/settings/open-source-licenses": "/settings/about",
};

const SETTINGS_NAV_OPEN_GROUPS_STORAGE_KEY = "k3code:settings-nav-open-groups";
const SETTINGS_NAV_OPEN_GROUPS_SCHEMA = Schema.Array(Schema.String);
const EMPTY_OPEN_GROUPS: ReadonlyArray<string> = [];
const SETTINGS_NAV_QUICK_OPEN_STORAGE_KEY = "k3code:settings-nav-quick-open";

const QUICK_MENU_HEADING = msg("Quick menu");

const QUICK_MENU_PAGE_PATHS: ReadonlyArray<SettingsPath> = [
  "/settings/connections",
  "/settings/providers",
  "/settings/bots",
  "/settings/scheduled-tasks",
  "/settings/quick-prompts",
];

// Attached only to the highlighted result, so it runs whenever the highlight lands on a row.
function scrollResultIntoView(row: HTMLElement | null) {
  row?.scrollIntoView({ block: "nearest" });
}

function SettingsSectionIcon({ to }: { to: SettingsPath }) {
  const Icon = SETTINGS_SECTION_ICONS[to];
  return <Icon className="size-4 shrink-0 text-(--sidebar-icon-color)" />;
}

export function SettingsSidebarNav({ pathname }: { pathname: string }) {
  const gt = useGT();
  const m = useMessages();
  const navArea = workspaceAreaProps("settings-nav", 0, gt`Settings sections`);
  const navigate = useNavigate();
  const preloadSection = useSettingsSectionPrefetch();
  const currentHash = useLocation({ select: (location) => location.hash });
  const activePath = SETTINGS_DETAIL_PAGE_PARENTS[pathname] ?? pathname;
  const searchInputRef = useRef<HTMLInputElement>(null);
  const compactSearchButtonRef = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  // Below md the nav is an icon rail; searching expands it over the page.
  const [compactSearchOpen, setCompactSearchOpen] = useState(false);
  const isNarrow = useMediaQuery("(width < 48rem)");
  const isCompactIconRail = isNarrow && !compactSearchOpen;
  const [activeResultIndex, setActiveResultIndex] = useState(0);
  const [scrollActiveResult, setScrollActiveResult] = useState(true);
  const [activeQuickPath, setActiveQuickPath] = useState<SettingsPath | null>(null);
  const [quickMenuOpen, setQuickMenuOpen] = useLocalStorage(
    SETTINGS_NAV_QUICK_OPEN_STORAGE_KEY,
    true,
    Schema.Boolean,
  );
  const searchableItems = useAvailableSettingsSearchItems();
  const effectiveActiveQuickPath =
    !isCompactIconRail && activeQuickPath === activePath ? activeQuickPath : null;
  const hasActiveQuickEntry = effectiveActiveQuickPath !== null;
  const isQuickMenuOpen = quickMenuOpen;
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { state: k3RelayAccount } = useK3RelayAccountState(primaryEnvironmentId);
  const hasKinocodeAccount =
    k3RelayAccount?.signedIn === true && k3RelayAccount.provider === "kinocode";
  const navGroups = settingsNavGroups(
    useHasSecretProvidersEnvironment(),
    useHasMcpGatewayEnvironment(),
    hasKinocodeAccount,
  );
  const [persistedOpenGroups, setPersistedOpenGroups] = useLocalStorage(
    SETTINGS_NAV_OPEN_GROUPS_STORAGE_KEY,
    EMPTY_OPEN_GROUPS,
    SETTINGS_NAV_OPEN_GROUPS_SCHEMA,
  );
  const [lastActivePath, setLastActivePath] = useState(activePath);
  const [manuallyClosedActiveGroup, setManuallyClosedActiveGroup] =
    useState<SettingsNavGroupId | null>(null);
  if (lastActivePath !== activePath) {
    setLastActivePath(activePath);
    setManuallyClosedActiveGroup(null);
  }
  const activeGroupId = hasActiveQuickEntry
    ? null
    : (navGroups.find((group) =>
        group.paths.some((to) => activePath === to || activePath.startsWith(`${to}/`)),
      )?.id ?? null);

  const handleGroupOpenChange = (groupId: SettingsNavGroupId, nextOpen: boolean) => {
    if (nextOpen) {
      setPersistedOpenGroups((current) =>
        current.includes(groupId) ? current : [...current, groupId],
      );
      if (manuallyClosedActiveGroup === groupId) {
        setManuallyClosedActiveGroup(null);
      }
      return;
    }
    setPersistedOpenGroups((current) => current.filter((id) => id !== groupId));
    if (activeGroupId === groupId) {
      setManuallyClosedActiveGroup(groupId);
    }
  };

  const results = searchSettings(query, searchableItems, m);
  const isSearching = query.trim().length > 0;
  const hasResults = results.length > 0;
  const maxResultIndex = Math.max(results.length - 1, 0);
  // Persist the clamp so a shrink-then-recover of results keeps the clamped highlight.
  if (activeResultIndex > maxResultIndex) {
    setScrollActiveResult(true);
    setActiveResultIndex(maxResultIndex);
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window keydown listener for the find and slash search shortcuts
  useEffect(() => {
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const eventKeys = resolveEventKeys(event);
      const isFindShortcut =
        eventKeys.has("f") && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey;
      // Shift is allowed only when the layout types "/" with it (German Shift+7); Shift on
      // the physical Slash key types "?" or "," instead.
      const isSlashShortcut =
        eventKeys.has("/") &&
        (event.key === "/" || !event.shiftKey) &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey;
      if (!isFindShortcut && !isSlashShortcut) return;

      const target = event.target;
      if (
        target instanceof HTMLElement &&
        ((isSlashShortcut &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.isContentEditable)) ||
          target.closest(
            '[role="dialog"]:not([data-app-modal]), [aria-modal="true"]:not([data-app-modal]), [data-slot$="popup"]:not([data-app-modal]), [data-context-menu="true"], [data-keybinding-capture]',
          ) !== null)
      ) {
        return;
      }

      event.preventDefault();
      setCompactSearchOpen(true);
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses the search input DOM node after the compact search opens
  useEffect(() => {
    if (compactSearchOpen) searchInputRef.current?.focus();
  }, [compactSearchOpen]);

  const handleSectionClick = (to: SettingsPath, source: "quick" | "nav" = "nav") => {
    setActiveQuickPath(source === "quick" ? to : null);
    setCompactSearchOpen(false);
    void navigate({
      to,
      hash: "",
      replace: true,
      hashScrollIntoView: false,
    });
  };

  const clearSearch = () => {
    setQuery("");
    setScrollActiveResult(true);
    setActiveResultIndex(0);
  };
  // The narrow nav collapses to an icon strip with no room for results.
  if (isNarrow && isSearching && !compactSearchOpen) clearSearch();
  const handleSearchResultClick = (item: SettingsSearchItem) => {
    setActiveQuickPath(null);
    setCompactSearchOpen(false);
    const targetId = item.targetId ?? item.id;
    revealSettingsSearchTarget(targetId);
    if (pathname === item.to && currentHash.replace(/^#/, "") === targetId) {
      scrollToSettingsTarget(targetId);
      return;
    }
    void navigate({
      to: item.to,
      hash: targetId,
      replace: true,
      hashScrollIntoView: false,
      state: { settingsTargetHighlight: true },
    });
  };

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape" && (query || event.repeat)) {
      event.preventDefault();
      event.stopPropagation();
      clearSearch();
      return;
    }
    if (results.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const next = (activeResultIndex + 1) % results.length;
      setScrollActiveResult(true);
      setActiveResultIndex(next);
      const result = results[next];
      if (result) preloadSection(result.to);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      const next = (activeResultIndex - 1 + results.length) % results.length;
      setScrollActiveResult(true);
      setActiveResultIndex(next);
      const result = results[next];
      if (result) preloadSection(result.to);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const result = results[activeResultIndex];
      if (result) handleSearchResultClick(result);
    }
  };

  const handleNavKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (isSearching && event.target instanceof Node && event.currentTarget.contains(event.target)) {
      event.preventDefault();
      event.stopPropagation();
      clearSearch();
      searchInputRef.current?.focus();
      return;
    }
    if (!compactSearchOpen || isSearching || !window.matchMedia("(width < 48rem)").matches) return;
    event.preventDefault();
    event.stopPropagation();
    flushSync(() => setCompactSearchOpen(false));
    if (event.target === searchInputRef.current) compactSearchButtonRef.current?.focus();
  };

  return (
    <nav
      {...navArea}
      role="navigation"
      onKeyDown={handleNavKeyDown}
      onBlur={(event) => {
        if (!isSearching && !event.currentTarget.contains(event.relatedTarget)) {
          setCompactSearchOpen(false);
        }
      }}
      // Safari and macOS Firefox do not focus clicked buttons, so a blur would collapse the
      // overlay before the click lands; keep focus on the search input instead.
      onMouseDown={(event) => {
        if (compactSearchOpen && event.target !== searchInputRef.current) event.preventDefault();
      }}
      onClick={(event) => {
        if (
          !isSearching &&
          event.target instanceof Element &&
          !event.target.closest("button, input")
        ) {
          setCompactSearchOpen(false);
        }
      }}
      className={cn(
        "flex w-60 shrink-0 flex-col border-e bg-sidebar text-sidebar-foreground max-md:w-14",
        compactSearchOpen &&
          "max-md:absolute max-md:inset-y-0 max-md:start-0 max-md:z-10 max-md:w-full",
      )}
    >
      <SidebarContent className="overflow-x-hidden">
        <SidebarGroup>
          <div className="flex flex-col gap-2">
            <div
              className={cn(
                "flex h-8 items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
                !compactSearchOpen && "max-md:hidden",
              )}
            >
              <SearchIcon className="size-4 shrink-0 text-sidebar-muted-foreground/80" />
              {/* Native search inputs clear on Escape even during IME composition. */}
              <SidebarInput
                ref={searchInputRef}
                nativeInput
                type="text"
                value={query}
                onChange={(event) => {
                  setQuery(event.currentTarget.value);
                  setScrollActiveResult(true);
                  setActiveResultIndex(0);
                }}
                onKeyDown={handleSearchKeyDown}
                onFocus={() => setCompactSearchOpen(true)}
                placeholder={gt`Search`}
                aria-label={gt`Search settings`}
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={isSearching && hasResults}
                aria-controls={isSearching && hasResults ? "settings-search-results" : undefined}
                aria-activedescendant={
                  isSearching && results[activeResultIndex]
                    ? `settings-search-result-${results[activeResultIndex].id}`
                    : undefined
                }
                className="min-w-0 flex-1"
              />
              {isSearching ? (
                <Button
                  type="button"
                  size="icon-micro"
                  variant="ghost-muted"
                  className="shrink-0"
                  aria-label={gt`Clear settings search`}
                  onClick={() => {
                    clearSearch();
                    searchInputRef.current?.focus();
                  }}
                >
                  <XIcon className="size-3" />
                </Button>
              ) : (
                <Kbd>/</Kbd>
              )}
            </div>
            {isSearching && results.length === 0 ? (
              <p
                role="status"
                className="px-2 py-6 text-center text-xs text-sidebar-muted-foreground"
              >
                <T>No settings found</T>
              </p>
            ) : null}
            {isSearching ? (
              <SidebarMenu
                id={hasResults ? "settings-search-results" : undefined}
                role={hasResults ? "listbox" : undefined}
                aria-label={hasResults ? gt`Settings search results` : undefined}
              >
                {results.map((item, index) => (
                  <SidebarMenuItem
                    key={item.id}
                    role="presentation"
                    ref={
                      scrollActiveResult && index === activeResultIndex
                        ? scrollResultIntoView
                        : undefined
                    }
                  >
                    <SidebarMenuButton
                      id={`settings-search-result-${item.id}`}
                      role="option"
                      aria-selected={index === activeResultIndex}
                      tabIndex={-1}
                      size="sm"
                      isActive={index === activeResultIndex}
                      className="h-auto min-h-10"
                      onMouseMove={() => {
                        setScrollActiveResult(false);
                        setActiveResultIndex(index);
                      }}
                      onPointerEnter={() => preloadSection(item.to)}
                      onClick={() => handleSearchResultClick(item)}
                    >
                      <PickerRowContent
                        icon={<SettingsSectionIcon to={item.to} />}
                        title={
                          <span className="truncate text-sm font-medium text-sidebar-foreground">
                            {m(item.title)}
                          </span>
                        }
                        description={
                          <span className="truncate text-2xs text-sidebar-muted-foreground/75">
                            {m(SETTINGS_SECTION_LABELS[item.to])}
                          </span>
                        }
                      />
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            ) : (
              <div className="flex flex-col gap-4">
                {compactSearchOpen ? null : (
                  <SidebarMenu className="md:hidden">
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        ref={compactSearchButtonRef}
                        aria-label={gt`Search settings`}
                        onClick={() => setCompactSearchOpen(true)}
                      >
                        <SearchIcon />
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  </SidebarMenu>
                )}
                <div onKeyDown={handleSettingsSectionKeyDown} className="flex flex-col gap-2">
                  {isCompactIconRail ? null : (
                    <div className="mb-1 border-b border-sidebar-border pb-2">
                      <Collapsible
                        open={isQuickMenuOpen}
                        onOpenChange={(nextOpen) => setQuickMenuOpen(nextOpen)}
                        className="flex flex-col"
                      >
                        <h3
                          id="settings-nav-group-quick"
                          className={cn(!compactSearchOpen && "max-md:sr-only")}
                        >
                          <CollapsibleTrigger
                            className={cn(
                              "flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-xs font-medium transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
                              hasActiveQuickEntry && !isQuickMenuOpen
                                ? "text-sidebar-foreground"
                                : "text-sidebar-muted-foreground/80",
                            )}
                          >
                            <span className="min-w-0 truncate">{m(QUICK_MENU_HEADING)}</span>
                            <span
                              aria-hidden
                              className="h-px min-w-2 flex-1 bg-sidebar-border/50"
                            />
                            <ChevronDownIcon
                              aria-hidden
                              className={cn(
                                "size-3 shrink-0 transition-transform duration-200",
                                !isQuickMenuOpen && "-rotate-90",
                              )}
                            />
                          </CollapsibleTrigger>
                        </h3>
                        <CollapsiblePanel>
                          {/* The heading stays outside the group it names so NVDA does not read the name twice. */}
                          <div
                            role="group"
                            aria-labelledby="settings-nav-group-quick"
                            className="pt-1 max-md:pt-0"
                          >
                            <SidebarMenu>
                              {QUICK_MENU_PAGE_PATHS.map((to) => {
                                const Icon = SETTINGS_SECTION_ICONS[to];
                                const isActive = effectiveActiveQuickPath === to;
                                return (
                                  <SidebarMenuItem key={`quick:${to}`}>
                                    <SidebarMenuButton
                                      data-settings-section={`quick:${to}`}
                                      isActive={isActive}
                                      aria-current={isActive ? "page" : undefined}
                                      onPointerEnter={() => preloadSection(to)}
                                      onFocus={() => preloadSection(to)}
                                      onClick={() => handleSectionClick(to, "quick")}
                                    >
                                      <Icon />
                                      <span
                                        className={cn(
                                          "truncate",
                                          !compactSearchOpen && "max-md:sr-only",
                                        )}
                                      >
                                        {m(SETTINGS_NAV_LABELS[to])}
                                      </span>
                                    </SidebarMenuButton>
                                  </SidebarMenuItem>
                                );
                              })}
                            </SidebarMenu>
                          </div>
                        </CollapsiblePanel>
                      </Collapsible>
                    </div>
                  )}
                  {navGroups.map((group, index) => {
                    const hasActiveChild = activeGroupId === group.id;
                    const isOpen =
                      isCompactIconRail ||
                      persistedOpenGroups.includes(group.id) ||
                      (hasActiveChild && manuallyClosedActiveGroup !== group.id);
                    return (
                      <div
                        key={group.id}
                        className="max-md:border-t max-md:border-sidebar-border max-md:pt-4"
                      >
                        <Collapsible
                          open={isOpen}
                          onOpenChange={(nextOpen) => handleGroupOpenChange(group.id, nextOpen)}
                          className="flex flex-col"
                        >
                          <h3
                            id={`settings-nav-group-${index}`}
                            className={cn(!compactSearchOpen && "max-md:sr-only")}
                          >
                            <CollapsibleTrigger
                              className={cn(
                                "flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-xs font-medium transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
                                hasActiveChild && !isOpen
                                  ? "text-sidebar-foreground"
                                  : "text-sidebar-muted-foreground/80",
                              )}
                            >
                              <span className="min-w-0 truncate">{m(group.heading)}</span>
                              <span
                                aria-hidden
                                className="h-px min-w-2 flex-1 bg-sidebar-border/50"
                              />
                              <ChevronDownIcon
                                aria-hidden
                                className={cn(
                                  "size-3 shrink-0 transition-transform duration-200",
                                  !isOpen && "-rotate-90",
                                )}
                              />
                            </CollapsibleTrigger>
                          </h3>
                          <CollapsiblePanel>
                            {/* The heading stays outside the group it names so NVDA does not read the name twice. */}
                            <div
                              role="group"
                              aria-labelledby={`settings-nav-group-${index}`}
                              className="pt-1 max-md:pt-0"
                            >
                              <SidebarMenu>
                                {group.paths.map((to) => {
                                  const Icon = SETTINGS_SECTION_ICONS[to];
                                  const isActive =
                                    !hasActiveQuickEntry &&
                                    (activePath === to || activePath.startsWith(`${to}/`));
                                  return (
                                    <SidebarMenuItem key={to}>
                                      <SidebarMenuButton
                                        data-settings-section={to}
                                        aria-current={isActive ? "page" : undefined}
                                        isActive={isActive}
                                        onPointerEnter={() => preloadSection(to)}
                                        onFocus={() => preloadSection(to)}
                                        onClick={() => handleSectionClick(to)}
                                      >
                                        <Icon />
                                        <span
                                          className={cn(
                                            "truncate",
                                            !compactSearchOpen && "max-md:sr-only",
                                          )}
                                        >
                                          {m(SETTINGS_NAV_LABELS[to])}
                                        </span>
                                      </SidebarMenuButton>
                                    </SidebarMenuItem>
                                  );
                                })}
                              </SidebarMenu>
                            </div>
                          </CollapsiblePanel>
                        </Collapsible>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="max-md:hidden">
        <Suspense fallback={null}>
          <T3ConnectSidebarSignIn />
        </Suspense>
        <Suspense fallback={null}>
          <T3ConnectSidebarAvatar />
        </Suspense>
      </SidebarFooter>
    </nav>
  );
}
