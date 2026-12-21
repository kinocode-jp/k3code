import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  ForwardCompatibleArray,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ProviderDriverKind, ProviderInstanceId } from "./providerInstance.ts";

/**
 * MCP servers and skill switches that T3 applies to every provider session.
 *
 * A server here is injected into each session next to the built-in `t3-code`
 * server; T3 never writes a provider's own config files. Servers a provider
 * already loads from its own config keep working untouched.
 */

/**
 * Lowercase letters, digits, `-` and `_`, starting with a letter: the subset
 * every provider accepts as a server key and tool prefix (Claude names tools
 * `mcp__<server>__<tool>`, OpenCode `<server>_<tool>`).
 */
const MCP_SERVER_NAME_PATTERN = /^[a-z][a-z0-9_-]*$/;
const MCP_SERVER_NAME_MAX_CHARS = 48;
/** T3's own server, which every session already gets. */
const T3_MCP_SERVER_NAME = "t3-code";
/** Reserved for T3's own servers: Codex also gets a direct-only `t3-code-direct`. */
const RESERVED_MCP_SERVER_NAMES: ReadonlySet<string> = new Set([
  T3_MCP_SERVER_NAME,
  "t3-code-direct",
]);

export const McpServerName = TrimmedNonEmptyString.check(
  Schema.isMaxLength(MCP_SERVER_NAME_MAX_CHARS),
  Schema.isPattern(MCP_SERVER_NAME_PATTERN),
  Schema.makeFilter((name: string) =>
    RESERVED_MCP_SERVER_NAMES.has(name) ? `"${name}" is reserved for K3 Code.` : true,
  ),
);
export type McpServerName = typeof McpServerName.Type;

/**
 * An environment variable or HTTP header. A `sensitive` value moves to the secret store;
 * clients see it empty with `valueRedacted`, and sending that back keeps it. After a rename
 * the client sends `storedAs`, the names it was saved under, so the save moves the secret.
 */
export const McpServerVariable = Schema.Struct({
  name: TrimmedNonEmptyString,
  value: Schema.String.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  sensitive: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  valueRedacted: Schema.optionalKey(Schema.Boolean),
  storedAs: Schema.optionalKey(
    Schema.Struct({ server: TrimmedNonEmptyString, variable: TrimmedNonEmptyString }),
  ),
});
export type McpServerVariable = typeof McpServerVariable.Type;

export const McpStdioTransport = Schema.Struct({
  type: Schema.Literal("stdio"),
  command: TrimmedNonEmptyString,
  args: Schema.Array(Schema.String).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  env: Schema.Array(McpServerVariable).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
});
export type McpStdioTransport = typeof McpStdioTransport.Type;

const GoogleProject = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/));
const GoogleService = Schema.String.check(
  Schema.isPattern(/^[a-z0-9][a-z0-9.-]{0,220}\.googleapis\.com$/),
);
export const GoogleWorkspaceService = Schema.Literals([
  "drive",
  "gmail",
  "calendar",
  "docs",
  "sheets",
]);
export type GoogleWorkspaceService = typeof GoogleWorkspaceService.Type;
const GoogleAccountId = Schema.String.check(Schema.isPattern(/^[0-9]{1,64}$/));
const GoogleResourceId = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]{1,256}$/));
const GoogleText = Schema.String.check(Schema.isMaxLength(16000));
export const GoogleWorkspaceOperation = Schema.Union([
  Schema.Struct({
    op: Schema.Literals(["drive", "gmail", "calendar"]),
    query: Schema.String.check(Schema.isMaxLength(512)),
    page: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4096))),
  }),
  Schema.Struct({
    op: Schema.Literals(["message", "document", "spreadsheet", "trash", "deleteEvent"]),
    id: GoogleResourceId,
  }),
  Schema.Struct({
    op: Schema.Literals(["rename", "appendDocument", "appendSheet"]),
    id: GoogleResourceId,
    text: GoogleText,
  }),
  Schema.Struct({
    op: Schema.Literal("event"),
    text: GoogleText,
    start: Schema.String.check(Schema.isMaxLength(40)),
    end: Schema.String.check(Schema.isMaxLength(40)),
  }),
  Schema.Struct({
    op: Schema.Literal("upload"),
    name: TrimmedNonEmptyString.check(Schema.isMaxLength(255)),
    data: Schema.String.check(
      Schema.isMaxLength(1400000),
      Schema.isPattern(/^[A-Za-z0-9+/]*={0,2}$/),
    ),
  }),
]);
export type GoogleWorkspaceOperation = typeof GoogleWorkspaceOperation.Type;
export const GoogleWorkspaceResult = Schema.Struct({
  kind: Schema.Literal("workspace"),
  items: Schema.Array(
    Schema.Struct({ id: Schema.String, title: Schema.String, detail: Schema.String }),
  ),
  next: Schema.optionalKey(Schema.String),
  used: Schema.optionalKey(Schema.String),
  limit: Schema.optionalKey(Schema.String),
});
export type GoogleWorkspaceResult = typeof GoogleWorkspaceResult.Type;
export const GoogleGeminiModel = Schema.Literals(["auto", "fast", "thinking", "pro"]);
export type GoogleGeminiModel = typeof GoogleGeminiModel.Type;
export const GoogleGeminiAspectRatio = Schema.Literals([
  "1:1",
  "16:9",
  "9:16",
  "4:3",
  "3:4",
  "3:2",
  "2:3",
  "4:5",
  "5:4",
  "21:9",
]);
export type GoogleGeminiAspectRatio = typeof GoogleGeminiAspectRatio.Type;
export const GoogleGeminiOperation = Schema.Union([
  Schema.Struct({ op: Schema.Literal("quota") }),
  Schema.Struct({
    op: Schema.Literal("ask"),
    chat: Schema.optionalKey(Schema.Boolean),
    prompt: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100_000)),
    model: Schema.optionalKey(GoogleGeminiModel),
    system: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(20_000))),
    imagePaths: Schema.optionalKey(
      Schema.Array(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096))).check(
        Schema.isMaxLength(4),
      ),
    ),
  }),
  Schema.Struct({
    op: Schema.Literal("search"),
    query: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(8_000)),
    model: Schema.optionalKey(Schema.Literals(["fast", "pro"])),
  }),
  Schema.Struct({
    op: Schema.Literal("generateImage"),
    prompt: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(32_000)),
    aspectRatio: Schema.optionalKey(GoogleGeminiAspectRatio),
    referenceImagePaths: Schema.optionalKey(
      Schema.Array(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096))).check(
        Schema.isMaxLength(4),
      ),
    ),
    outputPath: Schema.optionalKey(
      Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096)),
    ),
  }),
  Schema.Struct({
    op: Schema.Literal("youtube"),
    url: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2048)),
    prompt: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(16_000))),
  }),
]);
export type GoogleGeminiOperation = typeof GoogleGeminiOperation.Type;
export const GoogleGeminiResult = Schema.Struct({
  kind: Schema.Literal("gemini"),
  text: Schema.optionalKey(Schema.String),
  model: Schema.optionalKey(Schema.String),
  sources: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        title: Schema.String,
        url: Schema.String,
      }),
    ),
  ),
  images: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        path: Schema.String,
        mimeType: Schema.String,
        width: Schema.optionalKey(Schema.Number),
        height: Schema.optionalKey(Schema.Number),
      }),
    ),
  ),
});
export type GoogleGeminiResult = typeof GoogleGeminiResult.Type;
export const GoogleUsageRequest = Schema.Union([
  Schema.Struct({ action: Schema.Literal("accounts") }),
  Schema.Struct({
    action: Schema.Literal("connectWorkspace"),
    services: Schema.Array(GoogleWorkspaceService).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(5),
    ),
    email: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(254))),
    agent: Schema.Boolean,
  }),
  Schema.Struct({ action: Schema.Literal("forgetWorkspace"), account: GoogleAccountId }),
  Schema.Struct({
    action: Schema.Literal("workspace"),
    account: GoogleAccountId,
    operation: GoogleWorkspaceOperation,
  }),
  Schema.Struct({
    action: Schema.Literals([
      "projects",
      "login",
      "gemini",
      "geminiStatus",
      "connectGeminiChat",
      "forgetGeminiChat",
      "forgetGemini",
      "disconnect",
    ]),
  }),
  Schema.Struct({
    action: Schema.Literal("connectGemini"),
    email: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(254))),
  }),
  Schema.Struct({
    action: Schema.Literal("updateGeminiAccess"),
    agent: Schema.Boolean,
    youtube: Schema.Boolean,
  }),
  Schema.Struct({
    action: Schema.Literal("saveGeminiClient"),
    /** A Google OAuth client for an installed app, as Google Cloud Console exports it. */
    clientJson: Schema.String.check(Schema.isMaxLength(8_192)),
  }),
  Schema.Struct({
    action: Schema.Literal("geminiTool"),
    operation: GoogleGeminiOperation,
  }),
  Schema.Struct({
    action: Schema.Literals(["services", "catalog", "credits", "connectCredits"]),
    project: GoogleProject,
  }),
  Schema.Struct({
    action: Schema.Literals(["enable", "disable"]),
    project: GoogleProject,
    service: GoogleService,
  }),
]);
export type GoogleUsageRequest = typeof GoogleUsageRequest.Type;
export const GoogleUsageResult = Schema.Union([
  GoogleWorkspaceResult,
  GoogleGeminiResult,
  Schema.Struct({
    kind: Schema.Literal("geminiStatus"),
    chat: Schema.optionalKey(Schema.Boolean),
    configured: Schema.Boolean,
    signedIn: Schema.Boolean,
    agent: Schema.Boolean,
    youtube: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("accounts"),
    configured: Schema.Boolean,
    accounts: Schema.Array(
      Schema.Struct({
        id: GoogleAccountId,
        email: Schema.String,
        services: Schema.Array(GoogleWorkspaceService),
        agent: Schema.Boolean,
      }),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("projects"),
    projects: Schema.Array(GoogleProject),
    current: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("services"),
    services: Schema.Array(Schema.Struct({ name: Schema.String, title: Schema.String })),
  }),
  Schema.Struct({
    kind: Schema.Literal("balances"),
    account: Schema.String,
    rows: Schema.Array(
      Schema.Struct({
        label: Schema.String,
        remaining: Schema.String,
        until: Schema.String,
        scope: Schema.String,
        status: Schema.String,
      }),
    ),
  }),
  Schema.Struct({ kind: Schema.Literal("done") }),
  Schema.Struct({
    kind: Schema.Literal("error"),
    reason: Schema.Literals([
      "auth",
      "permission",
      "billing",
      "browser",
      "unavailable",
      "failed",
      "missing",
      "invalid",
      "busy",
    ]),
  }),
]);
export type GoogleUsageResult = typeof GoogleUsageResult.Type;

const ColabJobId = Schema.String.check(Schema.isPattern(/^k3-[0-9a-f]{16}$/));
const storage = Schema.optionalKey(
  Schema.Struct({
    mode: Schema.Literals(["folder", "drive", "upload"]),
    directory: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096)),
  }),
);
export const ColabRequest = Schema.Union([
  Schema.Struct({
    action: Schema.Literals([
      "check",
      "login",
      "disconnectColab",
      "connectDrive",
      "disconnectDrive",
    ]),
    storage,
  }),
  Schema.Struct({ action: Schema.Literals(["stop", "retryDrive"]), jobId: ColabJobId, storage }),
]);
export type ColabRequest = typeof ColabRequest.Type;
export const ColabReport = Schema.Struct({
  colabConnected: Schema.optionalKey(Schema.Boolean),
  colabSignInError: Schema.optionalKey(Schema.Literals(["missing", "error"])),
  drive: Schema.optionalKey(Schema.Literals(["ready", "signIn", "missing", "error"])),
  status: Schema.Literals(["ready", "signIn", "error"]),
  account: Schema.NullOr(
    Schema.Struct({
      balance: Schema.Number,
      rate: Schema.Number,
      active: Schema.Number,
    }),
  ),
  jobs: Schema.Array(
    Schema.Struct({
      id: ColabJobId,
      driveFolder: Schema.optionalKey(Schema.String),
      upload: Schema.optionalKey(Schema.Literals(["sending", "failed", "saved"])),
      gpu: Schema.String,
      phase: Schema.Literals(["done", "failed", "cancelled", "running", "stopping", "unknown"]),
    }),
  ),
});
export const ColabDashboard = Schema.Struct({
  ...ColabReport.fields,
  transport: McpStdioTransport,
  windows: Schema.Boolean,
  directory: Schema.String,
});
export type ColabDashboard = typeof ColabDashboard.Type;

/**
 * A client the user registered with the server's OAuth provider, for servers such as Google's
 * that don't let a client register itself. Its secret is kept like a variable's value.
 */
export const McpServerOAuth = Schema.Struct({
  clientId: TrimmedNonEmptyString,
  /**
   * The authorization server this client belongs to. Without it, a client with a secret signs in
   * only at the MCP server's own origin, so a discovery document can't send the secret elsewhere.
   */
  issuer: Schema.optionalKey(TrimmedNonEmptyString),
  /**
   * The token endpoint, when it isn't on the issuer's origin. A client secret set here goes only
   * to the issuer's origin or to this exact address.
   */
  tokenEndpoint: Schema.optionalKey(TrimmedNonEmptyString),
  clientSecret: Schema.optionalKey(
    Schema.Struct({
      value: Schema.String.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
      sensitive: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
      valueRedacted: Schema.optionalKey(Schema.Boolean),
      /** The server it was saved under, after a rename. */
      storedAs: Schema.optionalKey(Schema.Struct({ server: TrimmedNonEmptyString })),
    }),
  ),
});
export type McpServerOAuth = typeof McpServerOAuth.Type;

export const McpHttpTransport = Schema.Struct({
  type: Schema.Literal("http"),
  url: TrimmedNonEmptyString,
  headers: Schema.Array(McpServerVariable).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  oauth: Schema.optionalKey(McpServerOAuth),
});
export type McpHttpTransport = typeof McpHttpTransport.Type;

export const McpServerTransport = Schema.Union([McpStdioTransport, McpHttpTransport]);
export type McpServerTransport = typeof McpServerTransport.Type;

export const McpServerConfig = Schema.Struct({
  enabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  transport: McpServerTransport,
});
export type McpServerConfig = typeof McpServerConfig.Type;

/**
 * One server in a project's overrides. With a transport it adds a server to
 * the project, or replaces the environment's server of the same name. Without
 * one it only switches the inherited server on or off for the project.
 */
export const McpServerProjectOverride = Schema.Struct({
  enabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  transport: Schema.optionalKey(McpServerTransport),
});
export type McpServerProjectOverride = typeof McpServerProjectOverride.Type;

export const McpServers = Schema.Record(McpServerName, McpServerConfig);
export type McpServers = typeof McpServers.Type;

export const McpServerProjectOverrides = Schema.Record(McpServerName, McpServerProjectOverride);
export type McpServerProjectOverrides = typeof McpServerProjectOverrides.Type;

/**
 * Skills switched off on the environment, by the name agents invoke them
 * with. A name rather than a path: the same skill is reached through several
 * folders (symlinked into each provider's directory, or a worktree's copy of
 * the repo), and a provider only ever sees one of them.
 */
export const DisabledSkills = ForwardCompatibleArray(TrimmedNonEmptyString);
export type DisabledSkills = typeof DisabledSkills.Type;

/**
 * A project's per-skill switches, keyed by skill name. `true` turns a skill
 * off for the project; `false` turns one the environment disabled back on.
 * An absent name inherits.
 */
export const DisabledSkillsProjectOverride = Schema.Record(TrimmedNonEmptyString, Schema.Boolean);
export type DisabledSkillsProjectOverride = typeof DisabledSkillsProjectOverride.Type;

/**
 * A thread's own switches, by name. `true` turns a server or skill on for the
 * thread even where settings have it off; `false` turns it off. An absent
 * name follows settings, and a name this environment doesn't define is
 * skipped: a thread switches servers, it never defines one.
 */
export const ThreadToolOverrides = Schema.Struct({
  mcpServers: Schema.optionalKey(Schema.Record(TrimmedNonEmptyString, Schema.Boolean)),
  skills: Schema.optionalKey(Schema.Record(TrimmedNonEmptyString, Schema.Boolean)),
});
export type ThreadToolOverrides = typeof ThreadToolOverrides.Type;

/** An MCP server as a provider session receives it: secrets materialized, enabled only. */
export interface ResolvedMcpServer {
  readonly name: McpServerName;
  readonly transport: McpServerTransport;
}

/** Variables as a provider needs them; a redacted value that never materialized is dropped. */
export function mcpServerVariableRecord(
  variables: ReadonlyArray<McpServerVariable>,
): Record<string, string> {
  const record: Record<string, string> = {};
  for (const variable of variables) {
    if (variable.valueRedacted === true && variable.value.length === 0) continue;
    record[variable.name] = variable.value;
  }
  return record;
}

/** What a row shows for a server: its command line or URL, never a secret. */
export function mcpServerTransportSummary(transport: McpServerTransport): string {
  return transport.type === "stdio"
    ? [transport.command, ...transport.args].join(" ")
    : transport.url;
}

// ── Listing ──────────────────────────────────────────────────────────

export const AgentToolsListInput = Schema.Struct({
  /** Report what this thread's sessions get, its overrides included. */
  threadId: Schema.optional(ThreadId),
  /** Without a thread: what a new thread in this project gets. */
  projectId: Schema.optional(ProjectId),
});
export type AgentToolsListInput = typeof AgentToolsListInput.Type;

export const AgentToolsMcpServer = Schema.Struct({
  name: McpServerName,
  /** Its command line or URL, never a secret. */
  summary: Schema.String,
  definedBy: Schema.Literals(["settings", "project"]),
  /** On before the thread's overrides apply. */
  settingsEnabled: Schema.Boolean,
  /** On for the thread's sessions. */
  enabled: Schema.Boolean,
});
export type AgentToolsMcpServer = typeof AgentToolsMcpServer.Type;

export const AgentToolsSkill = Schema.Struct({
  name: Schema.String,
  description: Schema.optionalKey(Schema.String),
  /** The provider instances whose agents can load it. */
  providers: Schema.Array(ProviderInstanceId),
  settingsEnabled: Schema.Boolean,
  enabled: Schema.Boolean,
});
export type AgentToolsSkill = typeof AgentToolsSkill.Type;

export const AgentToolsList = Schema.Struct({
  mcpServers: Schema.Array(AgentToolsMcpServer),
  skills: Schema.Array(AgentToolsSkill),
});
export type AgentToolsList = typeof AgentToolsList.Type;

export class AgentToolsListError extends Schema.TaggedError<AgentToolsListError>()(
  "AgentToolsListError",
  {
    message: TrimmedNonEmptyString,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

// ── Servers agents configure themselves ─────────────────────────────

/** Where an agent's own config names a server. */
export const AgentMcpServerSource = Schema.Struct({
  /** The agent, as the user knows it: "Claude", "Codex", "Grok Build". */
  agent: Schema.String,
  /** The provider driver that runs that agent, for its icon. */
  driver: ProviderDriverKind,
  /** The config file, with the home folder written as `~`. */
  file: Schema.String,
  /** The folder of the one project the agent loads it in. */
  project: Schema.optionalKey(Schema.String),
  /** Switched off in that agent's config. */
  disabled: Schema.optionalKey(Schema.Boolean),
});
export type AgentMcpServerSource = typeof AgentMcpServerSource.Type;

/**
 * A server an agent loads from its own config, as T3 would save it. Written environment and
 * header values stay behind: they are left empty and sensitive for the user to enter, while
 * `${NAME}` references come along as they are.
 */
export const AgentMcpServer = Schema.Struct({
  /** The agent's name for it, which T3 may not accept as is. */
  name: Schema.String,
  /** Absent when T3 can't run it: `sse` servers predate the HTTP transport T3 speaks. */
  transport: Schema.optionalKey(McpServerTransport),
  unsupported: Schema.optionalKey(Schema.Literal("sse")),
  /** Variables and headers whose written values the user enters again. */
  valuesToEnter: Schema.Array(Schema.String),
  /** Settings T3 keeps no place for, such as a working folder or timeouts. */
  dropped: Schema.Array(Schema.String),
  sources: Schema.Array(AgentMcpServerSource),
  /** Its icon as a small data URL: the one it advertises, else its site's favicon. */
  icon: Schema.optionalKey(Schema.String),
});
export type AgentMcpServer = typeof AgentMcpServer.Type;

export const AgentMcpServers = Schema.Struct({ servers: Schema.Array(AgentMcpServer) });
export type AgentMcpServers = typeof AgentMcpServers.Type;

const mcpServerNameBase = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[^a-z]+/, "")
    .replace(/-+$/, "")
    .slice(0, MCP_SERVER_NAME_MAX_CHARS) || "server";

const numberedMcpServerName = (base: string, suffix: number) =>
  `${base.slice(0, MCP_SERVER_NAME_MAX_CHARS - String(suffix).length - 1)}-${suffix}`;

/** A name T3 accepts for a server an agent named `name`, unused among `taken`. */
export function suggestMcpServerName(name: string, taken: ReadonlySet<string>): string {
  const base = mcpServerNameBase(name);
  const free = (candidate: string) =>
    !taken.has(candidate) && !RESERVED_MCP_SERVER_NAMES.has(candidate);
  if (free(base)) return base;
  for (let suffix = 2; ; suffix += 1) {
    const candidate = numberedMcpServerName(base, suffix);
    if (free(candidate)) return candidate;
  }
}

/** Whether `suggestMcpServerName` can pick `candidate` for a server an agent named `name`. */
export function isSuggestedMcpServerName(name: string, candidate: string): boolean {
  if (RESERVED_MCP_SERVER_NAMES.has(candidate)) return false;
  const base = mcpServerNameBase(name);
  const suffix = Number(/-(\d+)$/.exec(candidate)?.[1]);
  return candidate === base || (suffix >= 2 && candidate === numberedMcpServerName(base, suffix));
}
