import { moveShortcut, toggleShortcut } from "@t3tools/shared/quickMenu";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "../../hooks/useLocalStorage";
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
  ArrowUpIcon,
  ArrowDownIcon,
  PinIcon,
  PinOffIcon,
  PencilIcon,
  CheckIcon,
  ArchiveIcon,
  FlaskConicalIcon,
  BotIcon,
  BellIcon,
  ShieldIcon,
  DatabaseIcon,
  ListFilterIcon,
  CpuIcon,
  PlugIcon,
  createLucideIcon,
  CalendarClockIcon,
  FileDiffIcon,
  FolderTreeIcon,
  CloudIcon,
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
  CircleAlertIcon,
} from "lucide-react";
import { settingsCategories, settingLocation } from "./settingsCatalog";
import { useSettingsPage } from "./useSettingsPage";
import { resolveEventKeys } from "@t3tools/shared/keybindings";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT, useMessages, part, plural } from "gt-react";

import { mcpFailuresByEnvironmentAtom } from "../../state/presentation";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";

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
  SETTINGS_SECTION_LABELS,
  type SettingsPath,
  type SettingsSearchItem,
} from "./settingsSearch";
import { useAvailableSettingsSearchItems } from "./useAvailableSettingsSearchItems";
import { handleSettingsSectionKeyDown } from "./settingsSectionNavigation";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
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

const defaultShortcuts = [
  "providers",
  "k3-connect",
  "bots",
  "colab-gpu",
  "cloud-storage",
  "external-mcp",
  "scheduled-tasks",
  "theme",
];
const seenSchema = Schema.Array(Schema.String);
const categoryIcons = {
  display: PanelsTopLeftIcon,
  notifications: BellIcon,
  chat: MessagesSquareIcon,
  ai: CpuIcon,
  cloudStorage: CloudIcon,
  google: GaugeIcon,
  code: GitBranchIcon,
  tools: WrenchIcon,
  access: ShieldIcon,
  app: DatabaseIcon,
  changed: ListFilterIcon,
};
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
  const { category, changed } = useSettingsPage(pathname);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const compactSearchButtonRef = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  // Below md the nav is an icon rail; searching expands it over the page.
  const [compactSearchOpen, setCompactSearchOpen] = useState(false);
  const isNarrow = useMediaQuery("(width < 48rem)");

  const [activeResultIndex, setActiveResultIndex] = useState(0);
  const [scrollActiveResult, setScrollActiveResult] = useState(true);
  const mcpIssues = useAtomValue(mcpFailuresByEnvironmentAtom);
  const searchableItems = useAvailableSettingsSearchItems();
  const [ids, setIds] = useLocalStorage("k3code.settings.quickMenu", defaultShortcuts, seenSchema);
  const [editing, setEditing] = useState(false);
  const rail = isNarrow && !compactSearchOpen;
  const shortcuts: Record<string, { Icon: typeof BotIcon; title?: string }> = {
    providers: { Icon: CpuIcon },
    "k3-connect": { Icon: SmartphoneIcon, title: gt`Mobile` },
    bots: { Icon: BotIcon },
    "colab-gpu": { Icon: GaugeIcon, title: gt`Gemini management` },
    "cloud-storage": { Icon: CloudIcon },
    "external-mcp": { Icon: PlugIcon, title: gt`MCP & integrations` },
    "scheduled-tasks": { Icon: CalendarClockIcon, title: gt`Automation` },
    theme: { Icon: PaletteIcon, title: gt`Appearance & language` },
  };
  const featured = Array.from(new Set(ids)).flatMap((id) => {
    const item = searchableItems.find((candidate) => candidate.id === id);
    return item
      ? [
          {
            item,
            Icon: shortcuts[id]?.Icon ?? SETTINGS_SECTION_ICONS[item.to],
            title: shortcuts[id]?.title ?? m(item.title),
          },
        ]
      : [];
  });
  const togglePin = (id: string) => setIds((current) => toggleShortcut(current, id));
  const move = (from: string, to: string) => setIds((current) => moveShortcut(current, from, to));
  const locationPath = useLocation({ select: (location) => location.pathname });
  const activeFeature =
    currentHash === "browse-display" && ids.includes("theme")
      ? "theme"
      : featured.find(
          ({ item }) =>
            item.to === locationPath &&
            ((item.targetId ?? item.id) === currentHash || (item.id === "bots" && !currentHash)),
        )?.item.id;
  const [seen, setSeen] = useLocalStorage("k3code.settings.seenHighlights", [], seenSchema);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Persist visits from search, shortcuts and direct links only after navigation.
  useEffect(() => {
    if (
      activeFeature &&
      ["bots", "cloud-storage", "colab-gpu"].includes(activeFeature) &&
      !seen.includes(activeFeature)
    )
      setSeen((previous) =>
        previous.includes(activeFeature) ? previous : [...previous, activeFeature],
      );
  }, [activeFeature, seen, setSeen]);
  const categories = [
    ...settingsCategories.filter(
      (c) =>
        (c.id !== "google" || !ids.includes("colab-gpu")) &&
        (c.id !== "cloudStorage" || !ids.includes("cloud-storage")),
    ),
    { id: "changed" as const, title: gt`Changed settings` },
  ];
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

  const browse = (id: string) => {
    setCompactSearchOpen(false);
    void navigate({
      to: "/settings/general",
      hash: "browse-" + id,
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
    setCompactSearchOpen(false);
    const targetId = item.targetId ?? item.id;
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
      if (result) {
        if (editing) togglePin(result.id);
        else handleSearchResultClick(result);
      }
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
                      title={
                        ids.includes(item.id) ? gt`Remove from quick menu` : gt`Pin to quick menu`
                      }
                      onContextMenu={(event) => {
                        event.preventDefault();
                        togglePin(item.id);
                      }}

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
                      onClick={() => (editing ? togglePin(item.id) : handleSearchResultClick(item))}
                    >
                      <PickerRowContent
                        icon={
                          editing ? (
                            ids.includes(item.id) ? (
                              <PinOffIcon />
                            ) : (
                              <PinIcon />
                            )
                          ) : (
                            <SettingsSectionIcon to={item.to} />
                          )
                        }
                        title={
                          <span className="truncate text-sm font-medium text-sidebar-foreground">
                            {m(item.title)}
                          </span>
                        }
                        description={
                          <span className="truncate text-2xs text-sidebar-muted-foreground/75">
                            {m(
                              settingLocation(item)?.topic.title ??
                                SETTINGS_SECTION_LABELS[item.to],
                            )}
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
                  {mcpIssues.map(({ environmentId, label, failures }) => {
                    const count = new Set(
                      failures.map(({ definedBy, projectId, name }) =>
                        JSON.stringify([definedBy, projectId, name]),
                      ),
                    ).size;
                    const message = gt`${plural(
                      { count },
                      {
                        one: part`${{ count }} MCP server needs attention`,
                        other: part`${{ count }} MCP servers need attention`,
                      },
                    )}`;
                    return (
                      <SidebarMenu key={environmentId}>
                        <SidebarMenuItem>
                          <SidebarMenuButton
                            size="lg"
                            aria-label={mcpIssues.length > 1 ? `${message} (${label})` : message}
                            onClick={() => {
                              setCompactSearchOpen(false);
                              void navigate({
                                to: "/settings/tools",
                                search: { machine: environmentId },
                                replace: true,
                              });
                            }}
                          >
                            <span className="shrink-0 text-warning">
                              <CircleAlertIcon className="size-4" />
                            </span>
                            <span
                              className={cn(
                                "min-w-0 text-xs",
                                !compactSearchOpen && "max-md:sr-only",
                              )}
                            >
                              <span className="block whitespace-normal leading-tight">
                                {message}
                              </span>
                              {mcpIssues.length > 1 ? (
                                <span className="block truncate text-muted-foreground">
                                  {label}
                                </span>
                              ) : null}
                            </span>
                          </SidebarMenuButton>
                        </SidebarMenuItem>
                      </SidebarMenu>
                    );
                  })}
                  <div className="border-b border-sidebar-border pb-2">
                    <div
                      className={cn(
                        "mb-1 flex items-center justify-between gap-1 px-1 text-xs text-muted-foreground",
                        rail && "flex-col",
                      )}
                    >
                      {!rail && <span className="font-semibold">{gt`Quick menu`}</span>}
                      {editing && (
                        <button
                          type="button"
                          aria-label={gt`Reset`}
                          onClick={() => setIds(defaultShortcuts)}
                          className="hover:text-foreground"
                        >
                          {rail ? "↺" : gt`Reset`}
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label={editing ? gt`Done` : gt`Edit`}
                        onClick={() => setEditing(!editing)}
                        className="rounded-md p-1 hover:bg-accent"
                      >
                        {editing ? (
                          <CheckIcon className="size-3.5" />
                        ) : (
                          <PencilIcon className="size-3.5" />
                        )}
                      </button>
                    </div>
                    <SidebarMenu className={cn(!rail && !editing && "grid grid-cols-2")}>
                      {featured.map(({ item, Icon, title }, index) => {
                        const fresh =
                          ["bots", "cloud-storage", "colab-gpu"].includes(item.id) &&
                          !seen.includes(item.id) &&
                          activeFeature !== item.id;
                        return (
                          <SidebarMenuItem
                            key={item.id}
                            className={cn(
                              "min-w-0",
                              editing && "flex items-center",
                              editing && rail && "flex-col",
                            )}
                            draggable
                            onDragStart={(e) =>
                              e.dataTransfer.setData("application/x-k3-setting", item.id)
                            }
                            onDragOver={(e) => {
                              if (e.dataTransfer.types.includes("application/x-k3-setting"))
                                e.preventDefault();
                            }}
                            onDrop={(e) => {
                              e.preventDefault();
                              move(e.dataTransfer.getData("application/x-k3-setting"), item.id);
                            }}
                          >
                            <SidebarMenuButton
                              data-settings-section={item.id}
                              title={title}
                              aria-label={title}
                              isActive={activeFeature === item.id}
                              aria-current={activeFeature === item.id ? "page" : undefined}
                              onContextMenu={(e) => {
                                e.preventDefault();
                                togglePin(item.id);
                              }}
                              onClick={() =>
                                item.id === "theme"
                                  ? browse("display")
                                  : handleSearchResultClick(item)
                              }
                              size={rail ? "icon" : editing ? "default" : "tile"}
                              className="relative min-w-0 h-full"
                            >
                              <Icon />
                              {!rail && (
                                <span className="line-clamp-2 max-w-full whitespace-normal break-words leading-tight">
                                  {title}
                                </span>
                              )}
                              {fresh && !editing && (
                                <span
                                  aria-hidden="true"
                                  data-new-feature={item.id}
                                  className={cn(
                                    "absolute end-1 top-1 rounded bg-primary/10 px-1 text-3xs font-semibold text-primary",
                                    rail && "size-1.5 bg-primary p-0",
                                  )}
                                >
                                  {rail ? null : gt`NEW`}
                                </span>
                              )}
                            </SidebarMenuButton>
                            {editing && (
                              <div className={cn("flex shrink-0", rail && "flex-col")}>
                                {[-1, 1].map((offset) => {
                                  const neighbor = featured[index + offset];
                                  return (
                                    <button
                                      type="button"
                                      key={offset}
                                      disabled={!neighbor}
                                      aria-label={offset < 0 ? gt`Move up` : gt`Move down`}
                                      className="rounded p-1 hover:bg-accent disabled:opacity-30"
                                      onClick={() => neighbor && move(item.id, neighbor.item.id)}
                                    >
                                      {offset < 0 ? (
                                        <ArrowUpIcon className="size-3.5" />
                                      ) : (
                                        <ArrowDownIcon className="size-3.5" />
                                      )}
                                    </button>
                                  );
                                })}
                                <button
                                  type="button"
                                  aria-label={gt`Remove from quick menu`}
                                  className="rounded p-1 hover:bg-accent"
                                  onClick={() => togglePin(item.id)}
                                >
                                  <XIcon className="size-3.5" />
                                </button>
                              </div>
                            )}
                          </SidebarMenuItem>
                        );
                      })}
                    </SidebarMenu>
                  </div>
                  <SidebarMenu>
                    {categories.map(({ id, title }) => {
                      const Icon = categoryIcons[id];
                      const selected = !activeFeature && (changed ? "changed" : category.id) === id;
                      return (
                        <SidebarMenuItem key={id} className={id === "changed" ? "mt-3" : undefined}>
                          <SidebarMenuButton
                            data-settings-section={id}
                            isActive={selected}
                            aria-current={selected ? "page" : undefined}
                            title={m(title)}
                            onClick={() => browse(id)}
                          >
                            <Icon />
                            <span
                              className={cn("truncate", !compactSearchOpen && "max-md:sr-only")}
                            >
                              {m(title)}
                            </span>
                          </SidebarMenuButton>
                        </SidebarMenuItem>
                      );
                    })}
                  </SidebarMenu>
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
