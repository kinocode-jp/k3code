import { msg } from "gt-i18n";

export const settingsCategories = [
  {
    id: "display",
    title: msg("Display & controls"),
    topics: [
      { title: msg("Language & time"), items: ["language", "time-format"] },
      {
        title: msg("Windows & panels"),
        items: [
          "thread-popout-windows",
          "shared-panel-width",
          "proactive-panels",
          "panel-animations",
          "html-preview-width",
        ],
      },
      {
        title: msg("Sidebar"),
        items: [
          "navigation-entries",
          "sidebar-row-layout",
          "sidebar-bots-layout",
          "working-shelf",
          "section-colors",
          "boring-sidebar-multiline",
        ],
      },
      {
        title: msg("Project grouping"),
        items: ["project-grouping", "project-order", "boring-sidebar"],
      },
      {
        title: msg("Colors & themes"),
        items: [
          "theme",
          "color-scheme",
          "setting-appearance-contrast",
          "setting-glass-opacity",
          "environment-identification",
        ],
      },
      {
        title: msg("Typography"),
        items: [
          "interface-font",
          "separate-fonts",
          "prompt-font",
          "code-font",
          "terminal-font",
          "font-smoothing",
          "word-wrap",
        ],
      },
      {
        title: msg("Keybindings"),
        items: ["keybindings", "send-shortcut", "dictation-shortcut-mode", "snap-shot-shortcut"],
      },
      {
        title: msg("Screen reader"),
        items: ["screen-reader-announcements", "screen-reader-window-title"],
      },
    ],
  },
  {
    id: "notifications",
    title: msg("Notifications & confirmations"),
    topics: [
      { title: msg("Notifications"), items: ["thread-notifications", "in-app-notifications"] },
      {
        title: msg("Thread actions"),
        items: ["unpin-confirmation", "archive-confirmation", "delete-confirmation"],
      },
      {
        title: msg("Closing & quitting"),
        items: ["terminal-close-confirmation", "quit-confirmation"],
      },
    ],
  },
  {
    id: "chat",
    title: msg("Chat & voice"),
    topics: [
      {
        title: msg("Composer"),
        items: [
          "composer-rich-text",
          "composer-context",
          "resize-image-attachments",
          "skills-in-slash-menu",
          "follow-up-behavior",
          "mobile-settings-override",
          "prompt-suggestions",
          "quick-prompts",
        ],
      },
      {
        title: msg("Chat display"),
        items: [
          "chat-width",
          "open-threads-at-last-user-message",
          "response-streaming",
          "effort-display",
          "math-rendering",
          "tool-call-visibility",
          "side-thread-open-target",
        ],
      },
      {
        title: msg("Threads"),
        items: [
          "new-threads",
          "thread-details-items",
          "thread-groups",
          "thread-group-tint",
          "snooze-options",
          "archive",
        ],
      },
      {
        title: msg("Auto-settle"),
        items: [
          "auto-settle-inactive-threads",
          "days-before-auto-settle",
          "auto-settle-merged-threads",
          "auto-settle-closed-threads",
          "keep-threads-with-pull-requests",
        ],
      },
      {
        title: msg("Microphone & playback"),
        items: [
          "voice-microphone",
          "voice-raw-audio",
          "microphone-test",
          "speech-language",
          "read-aloud",
        ],
      },
      {
        title: msg("Dictation"),
        items: [
          "speech-dictionary",
          "speech-project-dictionary",
          "speech-post-processing",
          "speech-correction-word",
          "speech-silence-filtering",
          "remove-filler-words",
        ],
      },
      {
        title: msg("Speech models"),
        items: [
          "voice-transcription-destination",
          "speech-models",
          "speech-streaming",
          "speech-post-processing-model",
          "speech-hardware",
          "transcription-test",
        ],
      },
    ],
  },
  {
    id: "ai",
    title: msg("AI & usage limits"),
    topics: [
      {
        title: msg("Providers"),
        items: [
          "providers",
          "gemini-management",
          "provider-health-check-interval",
          "provider-update-checks",
          "provider-auto-update",
        ],
      },
      {
        title: msg("Models & permissions"),
        items: ["default-model", "default-permissions", "default-thread-environment"],
      },
      {
        title: msg("Usage & budget"),
        items: ["usage-providers", "usage-limits-show-used", "spend-limits", "kinocode-usage"],
      },
      {
        title: msg("Limits & automatic fallback"),
        items: [
          "snooze-limited-threads",
          "auto-resume-limited-threads",
          "provider-fallback-on-error",
          "provider-fallback-error-classes",
          "provider-fallback-chain",
          "fallback-model",
          "provider-fallback-max-attempts",
        ],
      },
      {
        title: msg("Text generation"),
        items: [
          "text-generators",
          "text-generation-model",
          "thread-title-instructions",
          "auxiliary-model",
        ],
      },
      { title: msg("Compaction"), items: ["compact-idle-threads", "background-compaction-beta"] },
    ],
  },
  {
    id: "cloudStorage",
    title: msg("Cloud storage"),
    topics: [{ title: msg("Cloud storage"), items: ["cloud-storage"] }],
  },
  {
    id: "google",
    title: msg("Google One usage and credits"),
    topics: [{ title: msg("Cloud computing"), items: ["colab-gpu"] }],
  },
  {
    id: "code",
    title: msg("Projects & Git"),
    topics: [
      {
        title: msg("Projects"),
        items: [
          "project-overview",
          "project-defaults",
          "project-actions",
          "project-repositories",
          "add-project-starts-in",
          "ghq-clone-layout",
        ],
      },
      {
        title: msg("Source control & issues"),
        items: ["source-control", "issue-trackers", "automatic-pull", "git-fetch-interval"],
      },
      {
        title: msg("Worktrees"),
        items: [
          "storage-worktrees-location",
          "worktree-branch-naming",
          "worktree-submodules",
          "start-from-origin",
          "worktree-fast-checkout",
          "storage-worktrees",
          "storage-worktree-keep-when",
        ],
      },
      {
        title: msg("Diffs"),
        items: [
          "diff-layout",
          "diff-color-scheme",
          "hide-whitespace-changes",
          "default-diff-file-state",
        ],
      },
      {
        title: msg("Commits & pull requests"),
        items: [
          "source-control-writing-style",
          "follow-change-request-templates",
          "source-control-writer-model",
          "pull-request-links-open-in-app",
          "pull-request-merge-method",
          "remove-agent-credits-on-merge",
        ],
      },
      {
        title: msg("Code review"),
        items: [
          "review-guides",
          "review-guide-model",
          "review-guide-instructions",
          "review-guide-verify",
        ],
      },
    ],
  },
  {
    id: "tools",
    title: msg("Tools & automation"),
    topics: [
      {
        title: msg("Bots & schedules"),
        items: ["bots", "scheduled-tasks", "workflows-beta", "workflow-skipped-runs"],
      },
      { title: msg("Mail"), items: ["mail"] },
      {
        title: msg("MCP"),
        items: ["mcp-servers", "external-code-mcp", "mcp-gateway-beta", "external-mcp", "mcp-url"],
      },
      {
        title: msg("Browser"),
        items: [
          "browser-profiles",
          "browser-default-profile",
          "browser-link-target",
          "browser-search-engine",
          "browser-auto-show-floating-preview",
        ],
      },
      {
        title: msg("Preview & recording"),
        items: [
          "browser-default-viewport",
          "browser-default-zoom",
          "browser-default-appearance",
          "browser-recording-frame-rate",
          "browser-recording-key-presses",
          "browser-recording-mouse-presses",
        ],
      },
      {
        title: msg("SnapShots"),
        items: [
          "snap-shot-enabled",
          "snap-shot-accessibility",
          "snap-shot-sound",
          "snap-shot-flash",
          "snap-shot-animations",
        ],
      },
      {
        title: msg("Simulators"),
        items: ["device-hub", "device-sources", "device-platform-support", "simlock-hosts"],
      },
    ],
  },
  {
    id: "access",
    title: msg("Connections & access"),
    topics: [
      {
        title: msg("Environments"),
        items: [
          "connections-environment",
          "local-environment",
          "linked-environments",
          "remote-environments",
          "environment-icon",
          "wsl-backend",
          "load-balancing",
        ],
      },
      {
        title: msg("Mobile & access"),
        items: [
          "mobile-app",
          "k3-connect",
          "t3-connect",
          "connect-device-approval",
          "network-access",
          "tailscale-https",
        ],
      },
      {
        title: msg("Sharing"),
        items: [
          "guest-links",
          "broadcast-mode",
          "publish-agent-activity",
          "preview-tunnel",
          "pull-request-routing",
          "hold-webhooks-while-offline",
        ],
      },
      {
        title: msg("Agent permissions"),
        items: [
          "agent-browser-access",
          "agent-device-access",
          "desktop-automation",
          "openai-skydive",
        ],
      },
      { title: msg("Secrets"), items: ["secret-providers", "secret-providers-add"] },
    ],
  },
  {
    id: "app",
    title: msg("App & data"),
    topics: [
      {
        title: msg("Import & storage"),
        items: [
          "legacy-import",
          "storage-thread-history",
          "storage-artifacts",
          "storage-delete-now",
        ],
      },
      {
        title: msg("Background activity"),
        items: [
          "keep-awake-while-agents-work",
          "background-activity",
          "continue-threads-after-server-update",
        ],
      },
      {
        title: msg("Updates"),
        items: ["app-version", "update-track", "cli-command", "welcome-page"],
      },
      { title: msg("Diagnostics"), items: ["diagnostics", "telemetry-export", "agent-feedback"] },
      { title: msg("Privacy & licenses"), items: ["privacy-policy", "open-source-licenses"] },
    ],
  },
] as const;
export type DirectoryItem = (typeof settingsCategories)[number]["topics"][number]["items"][number];
export const settingsShortcuts = [
  { id: "providers", mobile: "SettingsProviderAccounts", title: msg("Providers") },
  { id: "k3-connect", mobile: "SettingsEnvironments", title: msg("Mobile") },
  { id: "bots", mobile: "SettingsBots", title: msg("Bots") },
  { id: "colab-gpu", mobile: "google", title: msg("Gemini management") },
  { id: "cloud-storage", mobile: "cloudStorage", title: msg("Cloud storage") },
  { id: "external-mcp", mobile: "SettingsExternalMcp", title: msg("MCP & integrations") },
  { id: "scheduled-tasks", mobile: "SettingsScheduledTasks", title: msg("Automation") },
  { id: "theme", mobile: "SettingsOrganization", title: msg("Appearance & language") },
] as const satisfies readonly { id: DirectoryItem; mobile: string; title: string }[];

export function visibleSettingsCategories(pinned: readonly string[], client: "web" | "mobile") {
  const covered = new Set(
    settingsShortcuts
      .filter((entry) => pinned.includes(client === "web" ? entry.id : entry.mobile))
      .map((entry) => entry.id),
  );
  return settingsCategories.filter(
    (category) =>
      !(category.id === "cloudStorage" && covered.has("cloud-storage")) &&
      !(category.id === "google" && covered.has("colab-gpu")),
  );
}
