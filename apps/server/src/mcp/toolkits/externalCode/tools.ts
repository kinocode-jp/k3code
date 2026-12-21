import {
  ExternalCodeMcpProfile,
  OrchestratorMcpFailure,
  ProjectId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as ExternalCodeService from "../../../externalCode/ExternalCodeService.ts";
import * as ExternalMcpHubService from "../../../externalCode/ExternalMcpHubService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ExternalCodeService.ExternalCodeService,
];

const writeDependencies = [...dependencies, ThreadManagementService.ThreadManagementService];

const hubDependencies = [
  McpInvocationContext.McpInvocationContext,
  ExternalMcpHubService.ExternalMcpHubService,
];

const hubWriteDependencies = [...hubDependencies, ThreadManagementService.ThreadManagementService];

const OutputFormatSchema = Schema.Literals([
  "vitest-jest",
  "pytest",
  "tsc",
  "cargo",
  "go-test",
  "linter",
  "generic",
]);

const WorkspaceSnapshotTool = Tool.make("ext_workspace_snapshot", {
  description:
    "Get a one-shot overview of a local project for external clients: directory tree, Git status/recent commits, detected runtime/scripts, and active External Code MCP access profile.",
  parameters: Schema.Struct({
    projectId: Schema.optional(ProjectId),
    maxDepth: Schema.optional(Schema.Number),
    maxTreeEntries: Schema.optional(Schema.Number),
  }),
  success: Schema.Struct({
    project: Schema.Struct({
      id: ProjectId,
      title: Schema.String,
      workspaceRoot: Schema.String,
    }),
    access: Schema.Struct({
      effectiveProfile: ExternalCodeMcpProfile,
      pauseWrites: Schema.Boolean,
    }),
    tree: Schema.Array(Schema.String),
    treeTruncated: Schema.Boolean,
    git: Schema.Struct({
      isGitRepo: Schema.Boolean,
      branch: Schema.optional(Schema.String),
      head: Schema.optional(Schema.String),
      dirtyFiles: Schema.Array(Schema.String),
      recentCommits: Schema.Array(Schema.String),
    }),
    runtime: Schema.Struct({
      detectedFiles: Schema.Array(Schema.String),
      packageScripts: Schema.Record(Schema.String, Schema.String),
    }),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Workspace snapshot")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenUnlessExternalCodeEnabled);

const FilesReadBatchTool = Tool.make("ext_files_read_batch", {
  description:
    "Read up to 20 files in parallel in a single round trip, with optional line ranges and automatic secret redaction. Sensitive files (.env, keys, .ssh, .git) are blocked.",
  parameters: Schema.Struct({
    projectId: Schema.optional(ProjectId),
    files: Schema.Array(
      Schema.Struct({
        path: TrimmedNonEmptyString,
        startLine: Schema.optional(Schema.Number),
        endLine: Schema.optional(Schema.Number),
        maxBytes: Schema.optional(Schema.Number),
      }),
    ),
    includeLineNumbers: Schema.optional(Schema.Boolean),
  }),
  success: Schema.Struct({
    projectId: ProjectId,
    files: Schema.Array(
      Schema.Struct({
        path: Schema.String,
        ok: Schema.Boolean,
        content: Schema.optional(Schema.String),
        totalLines: Schema.optional(Schema.Number),
        startLine: Schema.optional(Schema.Number),
        endLine: Schema.optional(Schema.Number),
        truncated: Schema.optional(Schema.Boolean),
        error: Schema.optional(Schema.String),
      }),
    ),
    totalBytesReturned: Schema.Number,
    budgetTruncated: Schema.Boolean,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Batch read files")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenUnlessExternalCodeEnabled);

const FilesSearchBatchTool = Tool.make("ext_files_search_batch", {
  description:
    "Run up to 10 file-name or content grep queries in parallel in a single round trip. Sensitive files are excluded and matched snippets are secret-redacted.",
  parameters: Schema.Struct({
    projectId: Schema.optional(ProjectId),
    queries: Schema.Array(
      Schema.Struct({
        query: Schema.String,
        mode: Schema.optional(Schema.Literals(["grep", "files"])),
        caseSensitive: Schema.optional(Schema.Boolean),
        useRegex: Schema.optional(Schema.Boolean),
        wholeWord: Schema.optional(Schema.Boolean),
        limit: Schema.optional(Schema.Number),
      }),
    ),
  }),
  success: Schema.Struct({
    projectId: ProjectId,
    results: Schema.Array(
      Schema.Struct({
        query: Schema.String,
        mode: Schema.Literals(["grep", "files"]),
        matches: Schema.Array(
          Schema.Struct({
            path: Schema.String,
            line: Schema.optional(Schema.Number),
            column: Schema.optional(Schema.Number),
            text: Schema.optional(Schema.String),
          }),
        ),
        truncated: Schema.Boolean,
        error: Schema.optional(Schema.String),
      }),
    ),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Batch search files")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenUnlessExternalCodeEnabled);

const CodeMapTool = Tool.make("ext_code_map", {
  description:
    "Summarize top-level declared/exported symbols per source file in the project or a subpath.",
  parameters: Schema.Struct({
    projectId: Schema.optional(ProjectId),
    subpath: Schema.optional(Schema.String),
    maxFiles: Schema.optional(Schema.Number),
  }),
  success: Schema.Struct({
    projectId: ProjectId,
    files: Schema.Array(
      Schema.Struct({
        path: Schema.String,
        symbols: Schema.Array(Schema.String),
      }),
    ),
    truncated: Schema.Boolean,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Project code map")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenUnlessExternalCodeEnabled);

const CodeMatchSchema = Schema.Struct({
  path: Schema.String,
  line: Schema.Number,
  text: Schema.String,
});

const FindSymbolTool = Tool.make("ext_code_find_symbol", {
  description: "Find symbol declarations (functions, classes, types, structs) in the project.",
  parameters: Schema.Struct({
    projectId: Schema.optional(ProjectId),
    symbol: TrimmedNonEmptyString,
    subpath: Schema.optional(Schema.String),
    limit: Schema.optional(Schema.Number),
  }),
  success: Schema.Struct({
    projectId: ProjectId,
    symbol: Schema.String,
    matches: Schema.Array(CodeMatchSchema),
    truncated: Schema.Boolean,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Find symbol declarations")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenUnlessExternalCodeEnabled);

const FindReferencesTool = Tool.make("ext_code_find_references", {
  description: "Find whole-word references to a symbol across source files in the project.",
  parameters: Schema.Struct({
    projectId: Schema.optional(ProjectId),
    symbol: TrimmedNonEmptyString,
    subpath: Schema.optional(Schema.String),
    limit: Schema.optional(Schema.Number),
  }),
  success: Schema.Struct({
    projectId: ProjectId,
    symbol: Schema.String,
    matches: Schema.Array(CodeMatchSchema),
    truncated: Schema.Boolean,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Find symbol references")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenUnlessExternalCodeEnabled);

const FilesPatchTool = Tool.make("ext_files_patch", {
  description:
    "Apply one or more file edits (replace/write/delete) atomically with optional inline verify command and automatic rollback on failure (rollbackOnFail defaults to true).",
  parameters: Schema.Struct({
    projectId: Schema.optional(ProjectId),
    edits: Schema.Array(
      Schema.Struct({
        path: TrimmedNonEmptyString,
        action: Schema.Literals(["replace", "write", "delete"]),
        oldText: Schema.optional(Schema.String),
        newText: Schema.optional(Schema.String),
        replaceAll: Schema.optional(Schema.Boolean),
      }),
    ),
    dryRun: Schema.optional(Schema.Boolean),
    verify: Schema.optional(
      Schema.Struct({
        command: TrimmedNonEmptyString,
        args: Schema.optional(Schema.Array(Schema.String)),
        timeoutMs: Schema.optional(Schema.Number),
        compact: Schema.optional(Schema.Boolean),
      }),
    ),
    rollbackOnFail: Schema.optional(Schema.Boolean),
  }),
  success: Schema.Struct({
    projectId: ProjectId,
    applied: Schema.Boolean,
    dryRun: Schema.Boolean,
    rolledBack: Schema.Boolean,
    changedFiles: Schema.Array(
      Schema.Struct({
        path: Schema.String,
        action: Schema.Literals(["replace", "write", "delete"]),
        replacements: Schema.optional(Schema.Number),
      }),
    ),
    verify: Schema.optional(
      Schema.Struct({
        ok: Schema.Boolean,
        exitCode: Schema.NullOr(Schema.Number),
        timedOut: Schema.Boolean,
        format: OutputFormatSchema,
        output: Schema.String,
        truncated: Schema.Boolean,
      }),
    ),
    error: Schema.optional(Schema.String),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: writeDependencies,
})
  .annotate(Tool.Title, "Patch files with verify & rollback")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenUnlessExternalCodeEnabled);

const RunCommandTool = Tool.make("ext_run_command", {
  description:
    "Run a verification/test/build command inside the project. Standard profile enforces an allowlist (vitest, npm/pnpm/vp, tsc, pytest, go, cargo, read-only git); power profile allows arbitrary commands. compact=true (default) extracts failures and redacts secrets.",
  parameters: Schema.Struct({
    projectId: Schema.optional(ProjectId),
    command: TrimmedNonEmptyString,
    args: Schema.optional(Schema.Array(Schema.String)),
    cwd: Schema.optional(Schema.String),
    timeoutMs: Schema.optional(Schema.Number),
    compact: Schema.optional(Schema.Boolean),
    maxOutputChars: Schema.optional(Schema.Number),
  }),
  success: Schema.Struct({
    projectId: ProjectId,
    ok: Schema.Boolean,
    exitCode: Schema.NullOr(Schema.Number),
    timedOut: Schema.Boolean,
    format: OutputFormatSchema,
    output: Schema.String,
    truncated: Schema.Boolean,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: writeDependencies,
})
  .annotate(Tool.Title, "Run project verification command")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenUnlessExternalCodeEnabled);

const McpListServersTool = Tool.make("ext_mcp_list_servers", {
  description:
    "List local stdio MCP servers explicitly allowed for external clients in K3 Code Settings → Tools & automation → MCP → External Code MCP (catalog mode).",
  success: Schema.Struct({
    effectiveProfile: ExternalCodeMcpProfile,
    pauseWrites: Schema.Boolean,
    servers: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        command: Schema.String,
        status: Schema.Literals(["idle", "running", "error"]),
        cachedToolCount: Schema.Number,
        lastError: Schema.optional(Schema.String),
      }),
    ),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: hubDependencies,
})
  .annotate(Tool.Title, "List local stdio MCP servers")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenUnlessExternalMcpHubEnabled);

const McpSearchToolsTool = Tool.make("ext_mcp_search_tools", {
  description:
    "Search tools across allowed local stdio MCP servers by keyword or server name (catalog mode). Lazily connects and caches tool schemas.",
  parameters: Schema.Struct({
    query: Schema.optional(Schema.String),
    server: Schema.optional(TrimmedNonEmptyString),
    limit: Schema.optional(Schema.Number),
    refresh: Schema.optional(Schema.Boolean),
  }),
  success: Schema.Struct({
    tools: Schema.Array(
      Schema.Struct({
        server: Schema.String,
        name: Schema.String,
        description: Schema.optional(Schema.String),
        inputSchema: Schema.optional(Schema.Unknown),
      }),
    ),
    totalMatched: Schema.Number,
    truncated: Schema.Boolean,
    errors: Schema.Array(
      Schema.Struct({
        server: Schema.String,
        error: Schema.String,
      }),
    ),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: hubDependencies,
})
  .annotate(Tool.Title, "Search local stdio MCP tools")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenUnlessExternalMcpHubEnabled);

const McpCallToolTool = Tool.make("ext_mcp_call_tool", {
  description:
    "Invoke a tool on an allowed local stdio MCP server (catalog mode). Requires 'standard' or 'power' profile and Pause writes disabled; output is secret-redacted.",
  parameters: Schema.Struct({
    server: TrimmedNonEmptyString,
    tool: TrimmedNonEmptyString,
    arguments: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
    timeoutMs: Schema.optional(Schema.Number),
  }),
  success: Schema.Struct({
    server: Schema.String,
    tool: Schema.String,
    isError: Schema.Boolean,
    output: Schema.String,
    truncated: Schema.Boolean,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: hubWriteDependencies,
})
  .annotate(Tool.Title, "Call local stdio MCP tool")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenUnlessExternalMcpHubEnabled);

export const ExternalCodeToolkit = Toolkit.make(
  WorkspaceSnapshotTool,
  FilesReadBatchTool,
  FilesSearchBatchTool,
  CodeMapTool,
  FindSymbolTool,
  FindReferencesTool,
  FilesPatchTool,
  RunCommandTool,
  McpListServersTool,
  McpSearchToolsTool,
  McpCallToolTool,
);
