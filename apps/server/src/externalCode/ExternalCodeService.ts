// oxlint-disable-next-line effecttsgo/node-builtin-import -- 同期のファイル検査と非同期の退避・復元に同じネイティブパスを使う。
import * as NodeFS from "node:fs";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- 同期のファイル検査と非同期の退避・復元に同じネイティブパスを使う。
import * as NodeFSP from "node:fs/promises";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- 同期のファイル検査と非同期の退避・復元に同じネイティブパスを使う。
import * as NodePath from "node:path";

import {
  type ExternalCodeMcpProfile,
  OrchestratorMcpFailure,
  type ProjectId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { makeIsServerInternalPath } from "../auth/serverInternalPaths.ts";
import type * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as KnownWorkspaces from "../workspace/KnownWorkspaces.ts";
import {
  grepWorkspaceContentsNative,
  searchWorkspaceFilesNative,
} from "../workspace/NativeWorkspaceSearch.ts";
import {
  assertProfileAllows,
  isSensitiveRelativePath,
  redactSensitiveOutput,
  resolveSafeWorkspacePath,
  validateExternalCommand,
} from "./ExternalCodeSecurity.ts";
import { compactCommandOutput, type DetectedOutputFormat } from "./OutputCompactor.ts";
import { truncateUtf8ToBytes } from "./ExternalMcpStdioClient.ts";

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "target",
  "build",
  ".next",
  ".turbo",
  "out",
  ".venv",
  "venv",
  "__pycache__",
  ".cache",
  "coverage",
]);

const SOURCE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".rs",
  ".py",
  ".go",
  ".swift",
  ".kt",
  ".java",
  ".cs",
  ".rb",
  ".php",
  ".c",
  ".cc",
  ".cpp",
  ".h",
  ".hpp",
]);

const MAX_READ_BATCH_ITEMS = 20;
const MAX_READ_FILE_BYTES = 256 * 1024;
const MAX_READ_BATCH_TOTAL_BYTES = 256 * 1024;
const MAX_SEARCH_BATCH_QUERIES = 10;
const MAX_SCAN_FILE_BYTES = 256 * 1024;
const MAX_TREE_ENTRIES = 200;
const DEFAULT_CMD_TIMEOUT_MS = 60_000;
const MAX_CMD_TIMEOUT_MS = 180_000;
const MAX_CMD_OUTPUT_BYTES = 1024 * 1024;

const decodePackageScripts = Schema.decodeOption(
  Schema.fromJsonString(
    Schema.Struct({
      scripts: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
    }),
  ),
);

export interface ExternalWorkspaceSnapshotInput {
  readonly projectId?: ProjectId | undefined;
  readonly maxDepth?: number | undefined;
  readonly maxTreeEntries?: number | undefined;
}

export interface ExternalWorkspaceSnapshotResult {
  readonly project: {
    readonly id: ProjectId;
    readonly title: string;
    readonly workspaceRoot: string;
  };
  readonly access: {
    readonly effectiveProfile: ExternalCodeMcpProfile;
    readonly pauseWrites: boolean;
  };
  readonly tree: ReadonlyArray<string>;
  readonly treeTruncated: boolean;
  readonly git: {
    readonly isGitRepo: boolean;
    readonly branch?: string | undefined;
    readonly head?: string | undefined;
    readonly dirtyFiles: ReadonlyArray<string>;
    readonly recentCommits: ReadonlyArray<string>;
  };
  readonly runtime: {
    readonly detectedFiles: ReadonlyArray<string>;
    readonly packageScripts: Readonly<Record<string, string>>;
  };
}

export interface ExternalReadBatchItemInput {
  readonly path: string;
  readonly startLine?: number | undefined;
  readonly endLine?: number | undefined;
  readonly maxBytes?: number | undefined;
}

export interface ExternalReadBatchInput {
  readonly projectId?: ProjectId | undefined;
  readonly files: ReadonlyArray<ExternalReadBatchItemInput>;
  readonly includeLineNumbers?: boolean | undefined;
}

export interface ExternalReadBatchItemResult {
  readonly path: string;
  readonly ok: boolean;
  readonly content?: string | undefined;
  readonly totalLines?: number | undefined;
  readonly startLine?: number | undefined;
  readonly endLine?: number | undefined;
  readonly truncated?: boolean | undefined;
  readonly error?: string | undefined;
}

export interface ExternalReadBatchResult {
  readonly projectId: ProjectId;
  readonly files: ReadonlyArray<ExternalReadBatchItemResult>;
  readonly totalBytesReturned: number;
  readonly budgetTruncated: boolean;
}

export interface ExternalSearchBatchQueryInput {
  readonly query: string;
  readonly mode?: "grep" | "files" | undefined;
  readonly caseSensitive?: boolean | undefined;
  readonly useRegex?: boolean | undefined;
  readonly wholeWord?: boolean | undefined;
  readonly limit?: number | undefined;
}

export interface ExternalSearchBatchInput {
  readonly projectId?: ProjectId | undefined;
  readonly queries: ReadonlyArray<ExternalSearchBatchQueryInput>;
}

export interface ExternalSearchMatch {
  readonly path: string;
  readonly line?: number | undefined;
  readonly column?: number | undefined;
  readonly text?: string | undefined;
}

export interface ExternalSearchBatchQueryResult {
  readonly query: string;
  readonly mode: "grep" | "files";
  readonly matches: ReadonlyArray<ExternalSearchMatch>;
  readonly truncated: boolean;
  readonly error?: string | undefined;
}

export interface ExternalSearchBatchResult {
  readonly projectId: ProjectId;
  readonly results: ReadonlyArray<ExternalSearchBatchQueryResult>;
}

export interface ExternalCodeMapInput {
  readonly projectId?: ProjectId | undefined;
  readonly subpath?: string | undefined;
  readonly maxFiles?: number | undefined;
}

export interface ExternalCodeMapResult {
  readonly projectId: ProjectId;
  readonly files: ReadonlyArray<{
    readonly path: string;
    readonly symbols: ReadonlyArray<string>;
  }>;
  readonly truncated: boolean;
}

export interface ExternalFindSymbolInput {
  readonly projectId?: ProjectId | undefined;
  readonly symbol: string;
  readonly subpath?: string | undefined;
  readonly limit?: number | undefined;
}

export interface ExternalCodeMatch {
  readonly path: string;
  readonly line: number;
  readonly text: string;
}

export interface ExternalFindSymbolResult {
  readonly projectId: ProjectId;
  readonly symbol: string;
  readonly matches: ReadonlyArray<ExternalCodeMatch>;
  readonly truncated: boolean;
}

export interface ExternalPatchEdit {
  readonly path: string;
  readonly action: "replace" | "write" | "delete";
  readonly oldText?: string | undefined;
  readonly newText?: string | undefined;
  readonly replaceAll?: boolean | undefined;
}

export interface ExternalPatchVerifyInput {
  readonly command: string;
  readonly args?: ReadonlyArray<string> | undefined;
  readonly timeoutMs?: number | undefined;
  readonly compact?: boolean | undefined;
}

export interface ExternalPatchFilesInput {
  readonly projectId?: ProjectId | undefined;
  readonly edits: ReadonlyArray<ExternalPatchEdit>;
  readonly dryRun?: boolean | undefined;
  readonly verify?: ExternalPatchVerifyInput | undefined;
  readonly rollbackOnFail?: boolean | undefined;
}

export interface ExternalPatchVerifyResult {
  readonly ok: boolean;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly format: DetectedOutputFormat;
  readonly output: string;
  readonly truncated: boolean;
}

export interface ExternalPatchFilesResult {
  readonly projectId: ProjectId;
  readonly applied: boolean;
  readonly dryRun: boolean;
  readonly rolledBack: boolean;
  readonly changedFiles: ReadonlyArray<{
    readonly path: string;
    readonly action: "replace" | "write" | "delete";
    readonly replacements?: number | undefined;
  }>;
  readonly verify?: ExternalPatchVerifyResult | undefined;
  readonly error?: string | undefined;
}

export interface ExternalRunCommandInput {
  readonly projectId?: ProjectId | undefined;
  readonly command: string;
  readonly args?: ReadonlyArray<string> | undefined;
  readonly cwd?: string | undefined;
  readonly timeoutMs?: number | undefined;
  readonly compact?: boolean | undefined;
  readonly maxOutputChars?: number | undefined;
}

export interface ExternalRunCommandResult {
  readonly projectId: ProjectId;
  readonly ok: boolean;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly format: DetectedOutputFormat;
  readonly output: string;
  readonly truncated: boolean;
}

export class ExternalCodeService extends Context.Service<
  ExternalCodeService,
  {
    readonly workspaceSnapshot: (
      scope: McpInvocationContext.McpInvocationScope,
      input: ExternalWorkspaceSnapshotInput,
    ) => Effect.Effect<ExternalWorkspaceSnapshotResult, OrchestratorMcpFailure>;
    readonly readBatch: (
      scope: McpInvocationContext.McpInvocationScope,
      input: ExternalReadBatchInput,
    ) => Effect.Effect<ExternalReadBatchResult, OrchestratorMcpFailure>;
    readonly searchBatch: (
      scope: McpInvocationContext.McpInvocationScope,
      input: ExternalSearchBatchInput,
    ) => Effect.Effect<ExternalSearchBatchResult, OrchestratorMcpFailure>;
    readonly codeMap: (
      scope: McpInvocationContext.McpInvocationScope,
      input: ExternalCodeMapInput,
    ) => Effect.Effect<ExternalCodeMapResult, OrchestratorMcpFailure>;
    readonly findSymbol: (
      scope: McpInvocationContext.McpInvocationScope,
      input: ExternalFindSymbolInput,
    ) => Effect.Effect<ExternalFindSymbolResult, OrchestratorMcpFailure>;
    readonly findReferences: (
      scope: McpInvocationContext.McpInvocationScope,
      input: ExternalFindSymbolInput,
    ) => Effect.Effect<ExternalFindSymbolResult, OrchestratorMcpFailure>;
    readonly patchFiles: (
      scope: McpInvocationContext.McpInvocationScope,
      input: ExternalPatchFilesInput,
    ) => Effect.Effect<ExternalPatchFilesResult, OrchestratorMcpFailure>;
    readonly runCommand: (
      scope: McpInvocationContext.McpInvocationScope,
      input: ExternalRunCommandInput,
    ) => Effect.Effect<ExternalRunCommandResult, OrchestratorMcpFailure>;
  }
>()("t3/externalCode/ExternalCodeService") {}

const isBinaryBuffer = (buf: Uint8Array): boolean => {
  const limit = Math.min(buf.length, 8_192);
  for (let i = 0; i < limit; i += 1) {
    if (buf[i] === 0) return true;
  }
  return false;
};

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

const extractTopLevelSymbols = (content: string): ReadonlyArray<string> => {
  const symbols: Array<string> = [];
  const seen = new Set<string>();
  const add = (name: string | undefined) => {
    if (!name || seen.has(name) || symbols.length >= 16) return;
    seen.add(name);
    symbols.push(name);
  };
  for (const line of content.split(/\r?\n/u)) {
    const trimmed = line.trimStart();
    if (trimmed.length === 0 || trimmed.startsWith("//") || trimmed.startsWith("#")) continue;
    const match =
      /^(?:export\s+(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?)?(?:async\s+)?(?:function\*?|class|interface|type|enum|const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)/u.exec(
        trimmed,
      ) ??
      /^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:fn|struct|enum|trait|mod|type|const)\s+([A-Za-z_][A-Za-z0-9_]*)/u.exec(
        trimmed,
      ) ??
      /^(?:async\s+)?(?:def|class)\s+([A-Za-z_][A-Za-z0-9_]*)/u.exec(trimmed) ??
      /^func\s+(?:\([^)]+\)\s+)?([A-Za-z_][A-Za-z0-9_]*)/u.exec(trimmed);
    if (match?.[1]) add(match[1]);
    if (symbols.length >= 16) break;
  }
  return symbols;
};

const MAX_SAFE_REGEX_LENGTH = 256;

const validateSafeSearchRegex = (
  pattern: string,
  maxLength = MAX_SAFE_REGEX_LENGTH,
): string | null => {
  if (pattern.length > maxLength) {
    return `Regex query exceeds ${MAX_SAFE_REGEX_LENGTH} characters limit.`;
  }
  const stack: Array<{ hasQuantifier: boolean }> = [];
  let inCharClass = false;
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i]!;
    if (ch === "\\") {
      const next = pattern[i + 1];
      if (!inCharClass && next !== undefined && ((next >= "1" && next <= "9") || next === "k")) {
        if (next !== "k" || pattern[i + 2] === "<") {
          return "Regex backreferences are not supported in fallback search.";
        }
      }
      i += 1;
      continue;
    }
    if (inCharClass) {
      if (ch === "]") inCharClass = false;
      continue;
    }
    if (ch === "[") {
      inCharClass = true;
      continue;
    }
    if (ch === "(") {
      if (
        pattern.startsWith("(?=", i) ||
        pattern.startsWith("(?!", i) ||
        pattern.startsWith("(?<=", i) ||
        pattern.startsWith("(?<!", i)
      ) {
        return "Regex lookarounds are not supported in fallback search.";
      }
      if (pattern.startsWith("(?", i)) {
        if (pattern.startsWith("(?:", i)) {
          stack.push({ hasQuantifier: false });
          i += 2;
          continue;
        }
        const namedMatch = /^\(\?<([A-Za-z_$][A-Za-z0-9_$]*)>/u.exec(pattern.slice(i));
        if (namedMatch) {
          stack.push({ hasQuantifier: false });
          i += namedMatch[0].length - 1;
          continue;
        }
        return "Unsupported regex group syntax in fallback search.";
      }
      stack.push({ hasQuantifier: false });
      continue;
    }
    if (ch === ")") {
      const top = stack.pop();
      if (!top) {
        return "Regex contains unmatched closing parenthesis.";
      }
      const next = pattern[i + 1];
      const quantifiedGroup = next === "*" || next === "+" || next === "?" || next === "{";
      const repeatingGroupQuantifier = next === "*" || next === "+" || next === "{";
      if (top.hasQuantifier && repeatingGroupQuantifier) {
        return "Regex contains nested quantifiers and was rejected to prevent backtracking stalls.";
      }
      if ((quantifiedGroup || top.hasQuantifier) && stack.length > 0) {
        stack[stack.length - 1]!.hasQuantifier = true;
      }
      continue;
    }
    if ((ch === "*" || ch === "+" || ch === "?" || ch === "{") && stack.length > 0) {
      stack[stack.length - 1]!.hasQuantifier = true;
    }
  }
  if (stack.length > 0 || inCharClass) {
    return "Regex contains unclosed group or character class.";
  }
  return null;
};

const writeFileNoFollow = (filePath: string, contents: string | Uint8Array): Promise<void> =>
  NodeFSP.writeFile(filePath, contents, {
    flag:
      NodeFS.constants.O_WRONLY |
      NodeFS.constants.O_CREAT |
      NodeFS.constants.O_TRUNC |
      (NodeFS.constants.O_NOFOLLOW ?? 0),
  });

const walkWorkspaceFiles = async (input: {
  readonly root: string;
  readonly baseRelative: string;
  readonly maxDepth: number;
  readonly maxEntries: number;
  readonly filesOnly?: boolean;
  readonly isExcludedPath?: (absolutePath: string) => Promise<boolean>;
}): Promise<{ readonly entries: ReadonlyArray<string>; readonly truncated: boolean }> => {
  const entries: Array<string> = [];
  let truncated = false;

  const visit = async (dir: string, relPrefix: string, depth: number) => {
    if (truncated || depth > input.maxDepth) return;
    if (input.isExcludedPath !== undefined && (await input.isExcludedPath(dir))) {
      return;
    }
    let dirents;
    try {
      dirents = await NodeFSP.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    dirents.sort((a, b) => a.name.localeCompare(b.name));
    for (const dirent of dirents) {
      if (entries.length >= input.maxEntries) {
        truncated = true;
        return;
      }
      if (dirent.isSymbolicLink()) continue;
      const fullPath = NodePath.join(dir, dirent.name);
      const rel = relPrefix ? `${relPrefix}/${dirent.name}` : dirent.name;
      if (dirent.isDirectory()) {
        if (SKIP_DIRS.has(dirent.name) || isSensitiveRelativePath(rel)) continue;
        if (input.isExcludedPath !== undefined && (await input.isExcludedPath(fullPath))) continue;
        if (!input.filesOnly) entries.push(`${rel}/`);
        if (depth < input.maxDepth) {
          await visit(fullPath, rel, depth + 1);
        }
      } else if (dirent.isFile()) {
        if (isSensitiveRelativePath(rel)) continue;
        if (input.isExcludedPath !== undefined && (await input.isExcludedPath(fullPath))) continue;
        entries.push(rel);
      }
    }
  };

  await visit(input.root, input.baseRelative, 1);
  return { entries, truncated };
};

interface FileSnapshot {
  readonly absolutePath: string;
  readonly existed: boolean;
  readonly content: Uint8Array | undefined;
}

const restoreSnapshots = async (snapshots: ReadonlyArray<FileSnapshot>): Promise<void> => {
  for (let i = snapshots.length - 1; i >= 0; i -= 1) {
    const snap = snapshots[i]!;
    try {
      if (snap.existed && snap.content !== undefined) {
        await NodeFSP.mkdir(NodePath.dirname(snap.absolutePath), { recursive: true });
        await writeFileNoFollow(snap.absolutePath, snap.content);
      } else if (!snap.existed) {
        await NodeFSP.rm(snap.absolutePath, { force: true });
      }
    } catch {
      // Best-effort rollback of remaining files.
    }
  }
};

export const make = Effect.fnUntraced(function* ({
  projectStore,
}: {
  readonly projectStore: Pick<ProjectStore.ProjectStoreV2["Service"], "listShells">;
}) {
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const knownWorkspaces = yield* KnownWorkspaces.KnownWorkspaces;
  const processRunner = yield* ProcessRunner.ProcessRunner;
  const isServerInternalPath = yield* makeIsServerInternalPath;
  const runInternalCheck = Effect.runPromiseWith(yield* Effect.context<never>());
  const checkInternalPath = (absPath: string): Promise<boolean> =>
    runInternalCheck(isServerInternalPath(absPath));
  const patchLocks = new Map<string, Semaphore.Semaphore>();
  const withPatchLock = (key: string) => {
    let lock = patchLocks.get(key);
    if (lock === undefined) {
      lock = Semaphore.makeUnsafe(1);
      patchLocks.set(key, lock);
    }
    return lock.withPermits(1);
  };

  const getExternalSettings = serverSettings.getSettings.pipe(
    Effect.map((s) => s.externalCodeMcp),
    Effect.tapError((error) =>
      Effect.logWarning("外部コード実行の設定を取得できませんでした", error._tag),
    ),
    Effect.mapError(
      () =>
        new OrchestratorMcpFailure({
          code: "orchestration_error",
          message: "Could not load server settings.",
        }),
    ),
  );

  const resolveProject = Effect.fn("ExternalCodeService.resolveProject")(function* (
    requestedProjectId: ProjectId | undefined,
    allowedProjectIds: ReadonlyArray<ProjectId>,
  ) {
    const allProjects = yield* projectStore.listShells().pipe(
      Effect.tapError((error) =>
        Effect.logWarning("プロジェクト一覧を取得できませんでした", error._tag),
      ),
      Effect.mapError(
        () =>
          new OrchestratorMcpFailure({
            code: "orchestration_error",
            message: "Could not list registered projects.",
          }),
      ),
    );
    const allowedSet = allowedProjectIds.length > 0 ? new Set(allowedProjectIds) : undefined;
    const eligible = allProjects.filter(
      (project) => allowedSet === undefined || allowedSet.has(project.id),
    );

    if (requestedProjectId !== undefined) {
      const found = eligible.find((p) => p.id === requestedProjectId);
      if (found === undefined) {
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message:
            allowedSet !== undefined && !allowedSet.has(requestedProjectId)
              ? `Project '${requestedProjectId}' is not in the External Code MCP allowed projects list.`
              : `Project '${requestedProjectId}' was not found.`,
        });
      }
      yield* knownWorkspaces.assertContains(found.workspaceRoot).pipe(
        Effect.mapError(
          (err) =>
            new OrchestratorMcpFailure({
              code: "capability_denied",
              message: err.message,
            }),
        ),
      );
      return found;
    }

    if (eligible.length === 0) {
      return yield* new OrchestratorMcpFailure({
        code: "invalid_request",
        message: "No eligible projects are available for External Code MCP.",
      });
    }
    if (eligible.length > 1) {
      const summary = eligible.map((p) => `${p.id} (${p.title})`).join(", ");
      return yield* new OrchestratorMcpFailure({
        code: "invalid_request",
        message: `Multiple projects are available; pass projectId. Available: ${summary}`,
      });
    }
    const single = eligible[0]!;
    yield* knownWorkspaces.assertContains(single.workspaceRoot).pipe(
      Effect.mapError(
        (err) =>
          new OrchestratorMcpFailure({
            code: "capability_denied",
            message: err.message,
          }),
      ),
    );
    return single;
  });

  const runSafeProcess = Effect.fn("ExternalCodeService.runSafeProcess")(function* (input: {
    readonly command: string;
    readonly args: ReadonlyArray<string>;
    readonly cwd: string;
    readonly timeoutMs?: number | undefined;
    readonly compact?: boolean | undefined;
    readonly maxOutputChars?: number | undefined;
  }) {
    const timeoutMs = Math.min(
      Math.max(1_000, input.timeoutMs ?? DEFAULT_CMD_TIMEOUT_MS),
      MAX_CMD_TIMEOUT_MS,
    );
    const result = yield* processRunner
      .run({
        command: input.command,
        args: input.args,
        cwd: input.cwd,
        timeout: `${timeoutMs} millis`,
        maxOutputBytes: MAX_CMD_OUTPUT_BYTES,
        outputMode: "truncate",
        timeoutBehavior: "timedOutResult",
      })
      .pipe(
        Effect.mapError(
          (err) =>
            new OrchestratorMcpFailure({
              code: "orchestration_error",
              message: err.message,
            }),
        ),
      );

    const exitCode = result.code === null ? null : Number(result.code);
    const shouldCompact = input.compact !== false;
    if (shouldCompact) {
      const compacted = compactCommandOutput({
        command: input.command,
        args: input.args,
        stdout: result.stdout,
        stderr: result.stderr,
        exitCode,
        timedOut: result.timedOut,
        maxChars: input.maxOutputChars,
      });
      return {
        ok: !result.timedOut && exitCode === 0,
        exitCode,
        timedOut: result.timedOut,
        format: compacted.format,
        output: compacted.text,
        truncated: compacted.truncated || result.stdoutTruncated || result.stderrTruncated,
      } satisfies ExternalPatchVerifyResult;
    }

    const raw = redactSensitiveOutput(
      [result.stdout, result.stderr].filter((s) => s.length > 0).join("\n"),
    );
    const maxChars = Math.max(512, input.maxOutputChars ?? 32_000);
    const truncated = raw.length > maxChars || result.stdoutTruncated || result.stderrTruncated;
    return {
      ok: !result.timedOut && exitCode === 0,
      exitCode,
      timedOut: result.timedOut,
      format: "generic" as const,
      output: raw.length > maxChars ? `${raw.slice(0, maxChars)}\n... (truncated) ...` : raw,
      truncated,
    } satisfies ExternalPatchVerifyResult;
  });

  const workspaceSnapshot: ExternalCodeService["Service"]["workspaceSnapshot"] = Effect.fn(
    "ExternalCodeService.workspaceSnapshot",
  )(function* (scope, input) {
    const extSettings = yield* getExternalSettings;
    const access = yield* assertProfileAllows(extSettings, scope, "read");
    const project = yield* resolveProject(input.projectId, extSettings.allowedProjectIds);

    const maxDepth = Math.min(Math.max(1, input.maxDepth ?? 2), 4);
    const maxTreeEntries = Math.min(Math.max(10, input.maxTreeEntries ?? MAX_TREE_ENTRIES), 500);

    const treeResult = yield* Effect.promise(() =>
      walkWorkspaceFiles({
        root: project.workspaceRoot,
        baseRelative: "",
        maxDepth,
        maxEntries: maxTreeEntries,
        isExcludedPath: checkInternalPath,
      }),
    );

    const runGit = (args: ReadonlyArray<string>) =>
      processRunner
        .run({
          command: "git",
          args,
          cwd: project.workspaceRoot,
          timeout: "5 seconds",
          maxOutputBytes: 64 * 1024,
          outputMode: "truncate",
          timeoutBehavior: "timedOutResult",
        })
        .pipe(Effect.orElseSucceed(() => null));

    const [branchRes, headRes, statusRes, logRes] = yield* Effect.all(
      [
        runGit(["rev-parse", "--abbrev-ref", "HEAD"]),
        runGit(["rev-parse", "--short", "HEAD"]),
        runGit(["status", "--porcelain", "-z", "-uall"]),
        runGit(["log", "-n", "5", "--oneline"]),
      ],
      { concurrency: 4 },
    );

    const isGitRepo = branchRes !== null && branchRes.code === 0;
    const rawDirtyFiles: Array<string> = [];
    if (isGitRepo && statusRes !== null && statusRes.code === 0) {
      const tokens = statusRes.stdout.split("\0");
      for (let i = 0; i < tokens.length; i += 1) {
        const entry = tokens[i];
        if (entry === undefined || entry.length < 4) continue;
        const statusCode = entry.slice(0, 2);
        const primaryPath = entry.slice(3);
        const isRenameOrCopy =
          entry[0] === "R" || entry[0] === "C" || entry[1] === "R" || entry[1] === "C";
        const secondaryPath = isRenameOrCopy ? tokens[i + 1] : undefined;
        if (isRenameOrCopy && secondaryPath !== undefined) {
          i += 1;
        }
        const candidatePaths =
          secondaryPath !== undefined ? [secondaryPath, primaryPath] : [primaryPath];
        let hidden = false;
        for (const relPath of candidatePaths) {
          if (
            isSensitiveRelativePath(relPath) ||
            (yield* isServerInternalPath(NodePath.join(project.workspaceRoot, relPath)))
          ) {
            hidden = true;
            break;
          }
        }
        if (hidden) continue;
        rawDirtyFiles.push(
          secondaryPath !== undefined
            ? `${statusCode} ${secondaryPath} -> ${primaryPath}`
            : `${statusCode} ${primaryPath}`,
        );
        if (rawDirtyFiles.length >= 50) break;
      }
    }
    const dirtyFiles = rawDirtyFiles;
    const recentCommits =
      isGitRepo && logRes !== null && logRes.code === 0
        ? redactSensitiveOutput(logRes.stdout)
            .split(/\r?\n/u)
            .map((line) => line.trim())
            .filter((line) => line.length > 0)
        : [];

    const runtimeProbeFiles = [
      "package.json",
      "pnpm-workspace.yaml",
      "tsconfig.json",
      "Cargo.toml",
      "pyproject.toml",
      "requirements.txt",
      "go.mod",
      "Makefile",
      "Dockerfile",
    ];
    const detectedFiles: Array<string> = [];
    let packageScripts: Record<string, string> = {};
    yield* Effect.promise(async () => {
      for (const candidate of runtimeProbeFiles) {
        const full = NodePath.join(project.workspaceRoot, candidate);
        try {
          await NodeFSP.access(full);
          detectedFiles.push(candidate);
          if (candidate === "package.json") {
            const raw = await NodeFSP.readFile(full, "utf8");
            const decoded = decodePackageScripts(raw);
            if (Option.isSome(decoded) && decoded.value.scripts !== undefined) {
              const entries: Record<string, string> = {};
              for (const [k, v] of Object.entries(decoded.value.scripts)) {
                if (typeof v === "string") entries[k] = redactSensitiveOutput(v);
              }
              packageScripts = entries;
            }
          }
        } catch {
          // Ignore missing or unreadable probe files.
        }
      }
    });

    return {
      project: {
        id: project.id,
        title: project.title,
        workspaceRoot: project.workspaceRoot,
      },
      access: {
        effectiveProfile: access.profile,
        pauseWrites: access.pauseWrites,
      },
      tree: treeResult.entries,
      treeTruncated: treeResult.truncated,
      git: {
        isGitRepo,
        branch: isGitRepo ? branchRes.stdout.trim() : undefined,
        head: isGitRepo && headRes?.code === 0 ? headRes.stdout.trim() : undefined,
        dirtyFiles,
        recentCommits,
      },
      runtime: {
        detectedFiles,
        packageScripts,
      },
    };
  });

  const readBatch: ExternalCodeService["Service"]["readBatch"] = Effect.fn(
    "ExternalCodeService.readBatch",
  )(function* (scope, input) {
    const extSettings = yield* getExternalSettings;
    yield* assertProfileAllows(extSettings, scope, "read");
    const project = yield* resolveProject(input.projectId, extSettings.allowedProjectIds);

    if (input.files.length === 0) {
      return yield* new OrchestratorMcpFailure({
        code: "invalid_request",
        message: "files must contain at least 1 entry.",
      });
    }
    if (input.files.length > MAX_READ_BATCH_ITEMS) {
      return yield* new OrchestratorMcpFailure({
        code: "invalid_request",
        message: `At most ${MAX_READ_BATCH_ITEMS} files can be read in one batch.`,
      });
    }

    const readOne = (
      item: ExternalReadBatchItemInput,
    ): Effect.Effect<ExternalReadBatchItemResult> =>
      resolveSafeWorkspacePath({
        workspaceRoot: project.workspaceRoot,
        relativePath: item.path,
        isServerInternalPath,
      }).pipe(
        Effect.flatMap((resolved) =>
          Effect.tryPromise({
            try: async () => {
              const stat = await NodeFSP.stat(resolved.absolutePath);
              if (!stat.isFile()) {
                return {
                  path: resolved.relativePath,
                  ok: false,
                  error: "Path is not a regular file.",
                } satisfies ExternalReadBatchItemResult;
              }
              const maxBytes = Math.min(
                Math.max(1024, item.maxBytes ?? MAX_READ_FILE_BYTES),
                MAX_READ_FILE_BYTES,
              );
              const handle = await NodeFSP.open(resolved.absolutePath, "r");
              let buf: Buffer;
              let truncatedBySize = false;
              try {
                const toRead = Math.min(stat.size, maxBytes);
                buf = Buffer.alloc(toRead);
                await handle.read(buf, 0, toRead, 0);
                truncatedBySize = stat.size > maxBytes;
              } finally {
                await handle.close();
              }
              if (isBinaryBuffer(buf)) {
                return {
                  path: resolved.relativePath,
                  ok: false,
                  error: "File appears to be binary.",
                } satisfies ExternalReadBatchItemResult;
              }
              const decoded = new TextDecoder("utf-8").decode(buf, { stream: truncatedBySize });
              const text = redactSensitiveOutput(decoded);
              const allLines = text.split(/\r?\n/u);
              const startLine = Math.max(1, item.startLine ?? 1);
              const endLine = Math.min(allLines.length, item.endLine ?? allLines.length);
              const sliced = allLines.slice(startLine - 1, endLine);
              const formatted =
                input.includeLineNumbers === true
                  ? sliced.map((line, idx) => `${startLine + idx}: ${line}`).join("\n")
                  : sliced.join("\n");
              return {
                path: resolved.relativePath,
                ok: true,
                content: formatted,
                totalLines: allLines.length,
                startLine,
                endLine,
                truncated: truncatedBySize || endLine < allLines.length,
              } satisfies ExternalReadBatchItemResult;
            },
            catch: (cause) =>
              new OrchestratorMcpFailure({
                code: "invalid_request",
                message: cause instanceof Error ? cause.message : "Failed to read file.",
              }),
          }),
        ),
        Effect.catch((err) =>
          Effect.succeed({
            path: item.path,
            ok: false,
            error: err.message,
          } satisfies ExternalReadBatchItemResult),
        ),
      );

    const rawResults = yield* Effect.forEach(input.files, readOne, { concurrency: 8 });
    let totalBytesReturned = 0;
    let budgetTruncated = false;
    const boundedResults: Array<ExternalReadBatchItemResult> = [];
    for (const item of rawResults) {
      if (!item.ok || item.content === undefined) {
        boundedResults.push(item);
        continue;
      }
      const bytes = Buffer.byteLength(item.content, "utf8");
      if (totalBytesReturned + bytes <= MAX_READ_BATCH_TOTAL_BYTES) {
        totalBytesReturned += bytes;
        boundedResults.push(item);
      } else {
        budgetTruncated = true;
        const remaining = Math.max(0, MAX_READ_BATCH_TOTAL_BYTES - totalBytesReturned);
        if (remaining > 256) {
          const clipped = truncateUtf8ToBytes(item.content, remaining);
          totalBytesReturned += Buffer.byteLength(clipped, "utf8");
          boundedResults.push({ ...item, content: clipped, truncated: true });
        } else {
          boundedResults.push({
            path: item.path,
            ok: false,
            error:
              "Skipped: batch byte budget exceeded. Request fewer files or smaller line ranges.",
          });
        }
      }
    }

    return {
      projectId: project.id,
      files: boundedResults,
      totalBytesReturned,
      budgetTruncated,
    };
  });

  const searchBatch: ExternalCodeService["Service"]["searchBatch"] = Effect.fn(
    "ExternalCodeService.searchBatch",
  )(function* (scope, input) {
    const extSettings = yield* getExternalSettings;
    yield* assertProfileAllows(extSettings, scope, "read");
    const project = yield* resolveProject(input.projectId, extSettings.allowedProjectIds);

    if (input.queries.length === 0) {
      return yield* new OrchestratorMcpFailure({
        code: "invalid_request",
        message: "queries must contain at least 1 entry.",
      });
    }
    if (input.queries.length > MAX_SEARCH_BATCH_QUERIES) {
      return yield* new OrchestratorMcpFailure({
        code: "invalid_request",
        message: `At most ${MAX_SEARCH_BATCH_QUERIES} queries can run in one batch.`,
      });
    }

    const runOneQuery = (
      q: ExternalSearchBatchQueryInput,
    ): Effect.Effect<ExternalSearchBatchQueryResult> =>
      Effect.promise(async () => {
        const mode = q.mode ?? "grep";
        const limit = Math.min(Math.max(1, q.limit ?? 50), 100);
        if (mode === "files") {
          const native = await searchWorkspaceFilesNative({
            cwd: project.workspaceRoot,
            query: q.query,
            limit: limit * 2,
            includeHidden: false,
          }).catch(() => null);
          if (native !== null) {
            const safe: Array<ExternalSearchMatch> = [];
            for (const e of native.entries) {
              if (isSensitiveRelativePath(e.path)) continue;
              if (await checkInternalPath(NodePath.join(project.workspaceRoot, e.path))) continue;
              safe.push({ path: e.path });
              if (safe.length >= limit) break;
            }
            return {
              query: q.query,
              mode,
              matches: safe,
              truncated: native.truncated || safe.length >= limit,
            };
          }
          const walked = await walkWorkspaceFiles({
            root: project.workspaceRoot,
            baseRelative: "",
            maxDepth: 8,
            maxEntries: 5_000,
            filesOnly: true,
            isExcludedPath: checkInternalPath,
          });
          const needle = q.query.toLowerCase();
          const filtered = walked.entries
            .filter((entry) => entry.toLowerCase().includes(needle))
            .slice(0, limit)
            .map((entry) => ({ path: entry }) satisfies ExternalSearchMatch);
          return {
            query: q.query,
            mode,
            matches: filtered,
            truncated: walked.truncated || filtered.length >= limit,
          };
        }

        const native = await grepWorkspaceContentsNative({
          cwd: project.workspaceRoot,
          query: q.query,
          caseSensitive: q.caseSensitive ?? false,
          useRegex: q.useRegex ?? false,
          wholeWord: q.wholeWord ?? false,
          limit: limit * 2,
          maxPerFile: 10,
        }).catch(() => null);
        if (native !== null) {
          if (native.error) {
            return { query: q.query, mode, matches: [], truncated: false, error: native.error };
          }
          const safe: Array<ExternalSearchMatch> = [];
          for (const m of native.matches) {
            if (isSensitiveRelativePath(m.path)) continue;
            if (await checkInternalPath(NodePath.join(project.workspaceRoot, m.path))) continue;
            safe.push({
              path: m.path,
              line: m.line,
              column: m.column,
              text: redactSensitiveOutput(m.text.slice(0, 240)),
            });
            if (safe.length >= limit) break;
          }
          return {
            query: q.query,
            mode,
            matches: safe,
            truncated: native.truncated || safe.length >= limit,
          };
        }

        // TS fallback when native sidecar is unavailable.
        let matcher: RegExp;
        try {
          const flags = q.caseSensitive ? "u" : "iu";
          if (q.useRegex) {
            const unsafeReason = validateSafeSearchRegex(q.query);
            if (unsafeReason !== null) {
              return {
                query: q.query,
                mode,
                matches: [],
                truncated: false,
                error: unsafeReason,
              };
            }
            // Validate standalone query syntax before wholeWord wrapping can stitch broken groups together.
            void new RegExp(q.query, flags);
          }
          const pattern = q.useRegex ? q.query : escapeRegExp(q.query);
          const wrapped = q.wholeWord ? `\\b(?:${pattern})\\b` : pattern;
          if (q.useRegex && q.wholeWord) {
            const wrappedUnsafeReason = validateSafeSearchRegex(wrapped, MAX_SAFE_REGEX_LENGTH + 8);
            if (wrappedUnsafeReason !== null) {
              return {
                query: q.query,
                mode,
                matches: [],
                truncated: false,
                error: wrappedUnsafeReason,
              };
            }
          }
          matcher = new RegExp(wrapped, flags);
        } catch (err) {
          return {
            query: q.query,
            mode,
            matches: [],
            truncated: false,
            error: err instanceof Error ? err.message : "Invalid regex pattern.",
          };
        }
        const walked = await walkWorkspaceFiles({
          root: project.workspaceRoot,
          baseRelative: "",
          maxDepth: 8,
          maxEntries: 2_000,
          filesOnly: true,
          isExcludedPath: checkInternalPath,
        });
        const matches: Array<ExternalSearchMatch> = [];
        let truncated = walked.truncated;
        for (const rel of walked.entries) {
          if (matches.length >= limit) {
            truncated = true;
            break;
          }
          const full = NodePath.join(project.workspaceRoot, rel);
          try {
            const stat = await NodeFSP.stat(full);
            if (!stat.isFile() || stat.size > MAX_SCAN_FILE_BYTES) continue;
            const buf = await NodeFSP.readFile(full);
            if (isBinaryBuffer(buf)) continue;
            const lines = buf.toString("utf8").split(/\r?\n/u);
            for (let idx = 0; idx < lines.length; idx += 1) {
              const line = lines[idx]!;
              const hit = matcher.exec(line);
              if (hit !== null) {
                matches.push({
                  path: rel,
                  line: idx + 1,
                  column: hit.index + 1,
                  text: redactSensitiveOutput(line.trim().slice(0, 240)),
                });
                if (matches.length >= limit) {
                  truncated = true;
                  break;
                }
              }
            }
          } catch {
            // Skip unreadable files.
          }
        }
        return { query: q.query, mode, matches, truncated };
      });

    const results = yield* Effect.forEach(input.queries, runOneQuery, { concurrency: 4 });
    return { projectId: project.id, results };
  });

  const resolveSubpathDir = (workspaceRoot: string, subpath: string | undefined) => {
    if (subpath === undefined || subpath.trim().length === 0) {
      return Effect.succeed({ absolutePath: workspaceRoot, relativePath: "" });
    }
    return resolveSafeWorkspacePath({
      workspaceRoot,
      relativePath: subpath,
      isServerInternalPath,
    }).pipe(Effect.map((r) => ({ absolutePath: r.absolutePath, relativePath: r.relativePath })));
  };

  const codeMap: ExternalCodeService["Service"]["codeMap"] = Effect.fn(
    "ExternalCodeService.codeMap",
  )(function* (scope, input) {
    const extSettings = yield* getExternalSettings;
    yield* assertProfileAllows(extSettings, scope, "read");
    const project = yield* resolveProject(input.projectId, extSettings.allowedProjectIds);
    const target = yield* resolveSubpathDir(project.workspaceRoot, input.subpath);
    const maxFiles = Math.min(Math.max(1, input.maxFiles ?? 100), 200);

    const walked = yield* Effect.promise(() =>
      walkWorkspaceFiles({
        root: target.absolutePath,
        baseRelative: target.relativePath,
        maxDepth: 8,
        maxEntries: 2_000,
        filesOnly: true,
        isExcludedPath: checkInternalPath,
      }),
    );

    const sourceFiles = walked.entries.filter((rel) =>
      SOURCE_EXTENSIONS.has(NodePath.extname(rel).toLowerCase()),
    );
    const files: Array<{ readonly path: string; readonly symbols: ReadonlyArray<string> }> = [];
    yield* Effect.promise(async () => {
      for (const rel of sourceFiles) {
        if (files.length >= maxFiles) break;
        const full = NodePath.join(project.workspaceRoot, rel);
        try {
          const stat = await NodeFSP.stat(full);
          if (!stat.isFile() || stat.size > MAX_SCAN_FILE_BYTES) continue;
          const content = await NodeFSP.readFile(full, "utf8");
          const symbols = extractTopLevelSymbols(content);
          if (symbols.length > 0) {
            files.push({ path: rel, symbols });
          }
        } catch {
          // Ignore unreadable files.
        }
      }
    });

    return {
      projectId: project.id,
      files,
      truncated: walked.truncated || sourceFiles.length > maxFiles,
    };
  });

  const searchCodeSymbol = Effect.fn("ExternalCodeService.searchCodeSymbol")(function* (
    scope: McpInvocationContext.McpInvocationScope,
    input: ExternalFindSymbolInput,
    declarationsOnly: boolean,
  ) {
    const extSettings = yield* getExternalSettings;
    yield* assertProfileAllows(extSettings, scope, "read");
    const project = yield* resolveProject(input.projectId, extSettings.allowedProjectIds);
    const target = yield* resolveSubpathDir(project.workspaceRoot, input.subpath);
    const symbol = input.symbol.trim();
    if (symbol.length === 0) {
      return yield* new OrchestratorMcpFailure({
        code: "invalid_request",
        message: "symbol must not be empty.",
      });
    }
    const limit = Math.min(Math.max(1, input.limit ?? 50), 100);
    const escaped = escapeRegExp(symbol);
    const pattern = declarationsOnly
      ? new RegExp(
          `(?:\\b(?:function\\*?|class|interface|type|enum|const|let|var|fn|struct|trait|mod|def|func)\\s+${escaped}\\b|\\b${escaped}\\s*(?:=|:|\\())`,
          "u",
        )
      : new RegExp(`\\b${escaped}\\b`, "u");

    const walked = yield* Effect.promise(() =>
      walkWorkspaceFiles({
        root: target.absolutePath,
        baseRelative: target.relativePath,
        maxDepth: 8,
        maxEntries: 2_000,
        filesOnly: true,
        isExcludedPath: checkInternalPath,
      }),
    );

    const matches: Array<ExternalCodeMatch> = [];
    let truncated = walked.truncated;
    yield* Effect.promise(async () => {
      for (const rel of walked.entries) {
        if (matches.length >= limit) {
          truncated = true;
          break;
        }
        if (!SOURCE_EXTENSIONS.has(NodePath.extname(rel).toLowerCase())) continue;
        const full = NodePath.join(project.workspaceRoot, rel);
        try {
          const stat = await NodeFSP.stat(full);
          if (!stat.isFile() || stat.size > MAX_SCAN_FILE_BYTES) continue;
          const content = await NodeFSP.readFile(full, "utf8");
          const lines = content.split(/\r?\n/u);
          for (let i = 0; i < lines.length; i += 1) {
            const line = lines[i]!;
            if (pattern.test(line)) {
              matches.push({
                path: rel,
                line: i + 1,
                text: redactSensitiveOutput(line.trim().slice(0, 180)),
              });
              if (matches.length >= limit) {
                truncated = true;
                break;
              }
            }
          }
        } catch {
          // Ignore unreadable files.
        }
      }
    });

    return {
      projectId: project.id,
      symbol,
      matches,
      truncated,
    } satisfies ExternalFindSymbolResult;
  });

  const findSymbol: ExternalCodeService["Service"]["findSymbol"] = (scope, input) =>
    searchCodeSymbol(scope, input, true);

  const findReferences: ExternalCodeService["Service"]["findReferences"] = (scope, input) =>
    searchCodeSymbol(scope, input, false);

  const patchFiles: ExternalCodeService["Service"]["patchFiles"] = Effect.fn(
    "ExternalCodeService.patchFiles",
  )(function* (scope, input) {
    const extSettings = yield* getExternalSettings;
    const access = yield* assertProfileAllows(extSettings, scope, "write");
    const project = yield* resolveProject(input.projectId, extSettings.allowedProjectIds);

    if (input.edits.length === 0) {
      return yield* new OrchestratorMcpFailure({
        code: "invalid_request",
        message: "edits must contain at least 1 edit.",
      });
    }
    if (input.edits.length > 30) {
      return yield* new OrchestratorMcpFailure({
        code: "invalid_request",
        message: "At most 30 edits can be applied in one patch call.",
      });
    }

    if (input.verify !== undefined) {
      yield* assertProfileAllows(extSettings, scope, "exec");
      yield* validateExternalCommand({
        command: input.verify.command,
        args: input.verify.args ?? [],
        profile: access.profile,
        pauseWrites: access.pauseWrites,
      });
    }

    const dryRun = input.dryRun === true;
    const realProjectRoot = yield* Effect.tryPromise({
      try: () => NodeFSP.realpath(project.workspaceRoot),
      catch: () =>
        new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Workspace root could not be resolved.",
        }),
    });

    const runLockedPatch = Effect.gen(function* () {
      // Validate all target paths up front before touching disk.
      const resolvedTargets = yield* Effect.forEach(input.edits, (edit) =>
        resolveSafeWorkspacePath({
          workspaceRoot: project.workspaceRoot,
          relativePath: edit.path,
          allowMissing: edit.action === "write",
          isServerInternalPath,
        }).pipe(Effect.map((resolved) => ({ edit, resolved }))),
      );

      const snapshots: Array<FileSnapshot> = [];
      const snapshottedPaths = new Set<string>();
      const changedFiles: Array<{
        readonly path: string;
        readonly action: "replace" | "write" | "delete";
        readonly replacements?: number | undefined;
      }> = [];

      // Plan and apply sequentially so multiple edits to the same file compose deterministically.
      const virtualContents = new Map<string, string | null>();
      const applyError = yield* Effect.tryPromise({
        try: async () => {
          for (const { edit, resolved } of resolvedTargets) {
            let current: string | null;
            if (virtualContents.has(resolved.absolutePath)) {
              current = virtualContents.get(resolved.absolutePath) ?? null;
            } else {
              try {
                const lstat = await NodeFSP.lstat(resolved.absolutePath);
                if (lstat.isSymbolicLink()) {
                  throw new Error(`Refusing to modify symbolic link '${resolved.relativePath}'.`);
                }
                const rawBuf = await NodeFSP.readFile(resolved.absolutePath);
                if (!snapshottedPaths.has(resolved.absolutePath)) {
                  snapshottedPaths.add(resolved.absolutePath);
                  snapshots.push({
                    absolutePath: resolved.absolutePath,
                    existed: true,
                    content: rawBuf,
                  });
                }
                current = rawBuf.toString("utf8");
              } catch (error) {
                const code = (error as NodeJS.ErrnoException).code;
                if (code !== "ENOENT") throw error;
                if (!snapshottedPaths.has(resolved.absolutePath)) {
                  snapshottedPaths.add(resolved.absolutePath);
                  snapshots.push({
                    absolutePath: resolved.absolutePath,
                    existed: false,
                    content: undefined,
                  });
                }
                current = null;
              }
            }

            if (edit.action === "replace") {
              if (current === null) {
                throw new Error(`File '${resolved.relativePath}' does not exist for replace.`);
              }
              if (edit.oldText === undefined || edit.oldText.length === 0) {
                throw new Error(`oldText is required for replace on '${resolved.relativePath}'.`);
              }
              const newText = edit.newText ?? "";
              const parts = current.split(edit.oldText);
              const occurrences = parts.length - 1;
              if (occurrences === 0) {
                throw new Error(`oldText was not found in '${resolved.relativePath}'.`);
              }
              if (occurrences > 1 && edit.replaceAll !== true) {
                throw new Error(
                  `oldText matched ${occurrences} times in '${resolved.relativePath}'. Provide more context or set replaceAll=true.`,
                );
              }
              const updated =
                edit.replaceAll === true
                  ? parts.join(newText)
                  : current.replace(edit.oldText, () => newText);
              virtualContents.set(resolved.absolutePath, updated);
              changedFiles.push({
                path: resolved.relativePath,
                action: "replace",
                replacements: edit.replaceAll === true ? occurrences : 1,
              });
            } else if (edit.action === "write") {
              virtualContents.set(resolved.absolutePath, edit.newText ?? "");
              changedFiles.push({ path: resolved.relativePath, action: "write" });
            } else if (edit.action === "delete") {
              if (current === null) {
                throw new Error(`File '${resolved.relativePath}' does not exist for delete.`);
              }
              virtualContents.set(resolved.absolutePath, null);
              changedFiles.push({ path: resolved.relativePath, action: "delete" });
            }
          }

          if (!dryRun) {
            for (const [absPath, nextContent] of virtualContents) {
              if (nextContent === null) {
                await NodeFSP.rm(absPath, { force: true });
              } else {
                await NodeFSP.mkdir(NodePath.dirname(absPath), { recursive: true });
                await writeFileNoFollow(absPath, nextContent);
              }
            }
          }
          return undefined;
        },
        catch: (cause) => (cause instanceof Error ? cause.message : String(cause)),
      }).pipe(Effect.result);

      if (Result.isFailure(applyError)) {
        if (!dryRun && snapshots.length > 0) {
          yield* Effect.promise(() => restoreSnapshots(snapshots));
        }
        return {
          projectId: project.id,
          applied: false,
          dryRun,
          rolledBack: !dryRun && snapshots.length > 0,
          changedFiles: [],
          error: applyError.failure,
        };
      }

      if (dryRun || input.verify === undefined) {
        return {
          projectId: project.id,
          applied: !dryRun,
          dryRun,
          rolledBack: false,
          changedFiles,
        };
      }

      const verifyResult = yield* runSafeProcess({
        command: input.verify.command,
        args: input.verify.args ?? [],
        cwd: project.workspaceRoot,
        timeoutMs: input.verify.timeoutMs,
        compact: input.verify.compact,
      });

      const shouldRollback = !verifyResult.ok && input.rollbackOnFail !== false;
      if (shouldRollback) {
        yield* Effect.promise(() => restoreSnapshots(snapshots));
      }

      return {
        projectId: project.id,
        applied: !shouldRollback,
        dryRun: false,
        rolledBack: shouldRollback,
        changedFiles,
        verify: verifyResult,
      };
    });

    return yield* dryRun ? runLockedPatch : withPatchLock(realProjectRoot)(runLockedPatch);
  });

  const runCommand: ExternalCodeService["Service"]["runCommand"] = Effect.fn(
    "ExternalCodeService.runCommand",
  )(function* (scope, input) {
    const extSettings = yield* getExternalSettings;
    const access = yield* assertProfileAllows(extSettings, scope, "exec");
    const project = yield* resolveProject(input.projectId, extSettings.allowedProjectIds);

    const args = input.args ?? [];
    yield* validateExternalCommand({
      command: input.command,
      args,
      profile: access.profile,
      pauseWrites: access.pauseWrites,
    });

    const executionCwd =
      input.cwd !== undefined && input.cwd.trim().length > 0
        ? (yield* resolveSafeWorkspacePath({
            workspaceRoot: project.workspaceRoot,
            relativePath: input.cwd,
            isServerInternalPath,
          })).absolutePath
        : project.workspaceRoot;

    const result = yield* runSafeProcess({
      command: input.command,
      args,
      cwd: executionCwd,
      timeoutMs: input.timeoutMs,
      compact: input.compact,
      maxOutputChars: input.maxOutputChars,
    });

    return {
      projectId: project.id,
      ...result,
    };
  });

  return ExternalCodeService.of({
    workspaceSnapshot,
    readBatch,
    searchBatch,
    codeMap,
    findSymbol,
    findReferences,
    patchFiles,
    runCommand,
  });
});

export const layer = Layer.effect(
  ExternalCodeService,
  Effect.gen(function* () {
    return yield* make({ projectStore: yield* ProjectStore.ProjectStoreV2 });
  }),
);
