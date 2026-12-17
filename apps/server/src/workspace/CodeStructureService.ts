import {
  type CodeFindReferencesInput,
  type CodeFindReferencesResult,
  type CodeFindSymbolInput,
  type CodeFindSymbolResult,
  type CodeRepoMapFile,
  type CodeRepoMapInput,
  type CodeRepoMapResult,
  CodeStructureFailure,
  type CodeStructureMatch,
  type ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { fencingLinkOrigin } from "../mcp/linkOrigin.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";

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
]);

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
]);

const MAX_SCAN_FILE_BYTES = 256 * 1024;
const MAX_REPO_MAP_FILES = 150;
const MAX_SEARCH_RESULTS = 100;
const MAX_PREVIEW_CHARS = 140;

const failure = (code: CodeStructureFailure["code"], message: string) =>
  new CodeStructureFailure({ code, message });

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isWithinDirectory(pathService: Path.Path, root: string, candidate: string): boolean {
  const relative = pathService.relative(root, candidate);
  return relative === "" || (!relative.startsWith("..") && !pathService.isAbsolute(relative));
}

function extractTopLevelSymbols(content: string): Array<string> {
  const symbols: Array<string> = [];
  const seen = new Set<string>();
  const add = (name: string | undefined) => {
    if (!name || seen.has(name) || symbols.length >= 12) return;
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
    if (match?.[1]) {
      add(match[1]);
    }
    if (symbols.length >= 12) break;
  }
  return symbols;
}

/**
 * Read-only workspace code outline and symbol lookup service backing on-demand code structure MCP
 * tools. Resolves the caller thread's worktree or project root and stays strictly within it.
 */
export class CodeStructureService extends Context.Service<
  CodeStructureService,
  {
    readonly repoMap: (
      scope: McpInvocationContext.McpInvocationScope,
      input: CodeRepoMapInput,
    ) => Effect.Effect<CodeRepoMapResult, CodeStructureFailure>;
    readonly findSymbol: (
      scope: McpInvocationContext.McpInvocationScope,
      input: CodeFindSymbolInput,
    ) => Effect.Effect<CodeFindSymbolResult, CodeStructureFailure>;
    readonly findReferences: (
      scope: McpInvocationContext.McpInvocationScope,
      input: CodeFindReferencesInput,
    ) => Effect.Effect<CodeFindReferencesResult, CodeStructureFailure>;
  }
>()("t3/workspace/CodeStructureService") {}

export const make = Effect.fnUntraced(function* ({
  threads,
  projects,
  git,
}: {
  readonly threads: Pick<ThreadManagement.ThreadManagementService["Service"], "getThreadShell">;
  readonly projects: Pick<ProjectService.ProjectService["Service"], "getById">;
  readonly git: Pick<GitVcsDriver.GitVcsDriver["Service"], "execute">;
}) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const resolveWorkspace = Effect.fn("CodeStructureService.resolveWorkspace")(function* (
    scope: McpInvocationContext.McpInvocationScope,
    requestedThreadId: ThreadId | undefined,
    subpath: string | undefined,
  ) {
    if (!scope.capabilities.has("orchestration")) {
      return yield* failure("capability_denied", "This credential cannot inspect project files.");
    }
    const threadId = requestedThreadId ?? scope.thread?.threadId;
    if (threadId === undefined) {
      return yield* failure(
        "thread_credential_required",
        "Pass `threadId` when calling code structure tools from outside a thread session.",
      );
    }
    const caller =
      scope.thread === undefined
        ? null
        : yield* threads
            .getThreadShell(scope.thread.threadId)
            .pipe(
              Effect.mapError(() =>
                failure(
                  "operation_failed",
                  `Unable to load caller thread '${scope.thread!.threadId}'.`,
                ),
              ),
            );
    const shell = yield* threads.getThreadShell(threadId).pipe(
      Effect.mapError(() => failure("operation_failed", `Unable to load thread '${threadId}'.`)),
      Effect.filterOrFail(
        (entry): entry is NonNullable<typeof entry> => entry !== null && entry.deletedAt === null,
        () => failure("thread_not_found", `Thread '${threadId}' was not found.`),
      ),
    );
    if (caller !== null && shell.id !== caller.id) {
      if (shell.projectId !== caller.projectId) {
        return yield* failure(
          "capability_denied",
          "A thread can only inspect code structure within its own project.",
        );
      }
      const fenced = fencingLinkOrigin({ scope, caller });
      if (fenced !== undefined && shell.linkOrigin?.sessionId !== fenced.sessionId) {
        return yield* failure(
          "capability_denied",
          "A fenced link can only inspect threads started by the same link.",
        );
      }
    }
    const project = yield* projects.getById(shell.projectId).pipe(
      Effect.mapError(() =>
        failure("operation_failed", `Unable to load project '${shell.projectId}'.`),
      ),
      Effect.flatMap(
        Option.match({
          onNone: () =>
            Effect.fail(
              failure("project_not_found", `Project '${shell.projectId}' was not found.`),
            ),
          onSome: Effect.succeed,
        }),
      ),
    );
    const rawWorkspaceRoot = path.resolve(shell.worktreePath ?? project.workspaceRoot);
    const workspaceRoot = yield* fileSystem
      .realPath(rawWorkspaceRoot)
      .pipe(Effect.orElseSucceed(() => rawWorkspaceRoot));
    const rawScanRoot = subpath ? path.resolve(workspaceRoot, subpath) : workspaceRoot;
    const scanRoot = subpath
      ? yield* fileSystem.realPath(rawScanRoot).pipe(Effect.orElseSucceed(() => null))
      : workspaceRoot;
    if (scanRoot === null || !isWithinDirectory(path, workspaceRoot, scanRoot)) {
      return yield* failure("invalid_request", "subpath escapes the thread workspace root.");
    }
    return { workspaceRoot, scanRoot };
  });

  const listTrackedSourceFiles = Effect.fn("CodeStructureService.listTrackedSourceFiles")(
    function* (workspaceRoot: string, scanRoot: string) {
      const relativeSubpath = path.relative(workspaceRoot, scanRoot);
      const gitArgs =
        relativeSubpath.length > 0 ? ["ls-files", "-z", "--", relativeSubpath] : ["ls-files", "-z"];
      const tracked = yield* git
        .execute({
          operation: "CodeStructureService.lsFiles",
          cwd: workspaceRoot,
          args: gitArgs,
          timeoutMs: 10_000,
          maxOutputBytes: 8 * 1024 * 1024,
        })
        .pipe(
          Effect.map((result) =>
            result.stdout
              .split("\0")
              .filter((entry) => entry.length > 0 && SOURCE_EXTENSIONS.has(path.extname(entry))),
          ),
          Effect.orElseSucceed(() => null as ReadonlyArray<string> | null),
        );
      if (tracked !== null) {
        return tracked;
      }

      const walk = Effect.fnUntraced(function* (
        dir: string,
        acc: Array<string>,
      ): Effect.fn.Return<void> {
        if (acc.length >= 2_000) return;
        const entries = yield* fileSystem
          .readDirectory(dir)
          .pipe(Effect.orElseSucceed(() => [] as Array<string>));
        for (const name of entries) {
          if (acc.length >= 2_000) break;
          if (SKIP_DIRS.has(name)) continue;
          const full = path.join(dir, name);
          const realFull = yield* fileSystem.realPath(full).pipe(Effect.orElseSucceed(() => null));
          if (realFull === null || !isWithinDirectory(path, workspaceRoot, realFull)) continue;
          const stat = yield* fileSystem.stat(realFull).pipe(Effect.orElseSucceed(() => null));
          if (stat === null) continue;
          if (stat.type === "Directory") {
            yield* walk(realFull, acc);
          } else if (stat.type === "File" && SOURCE_EXTENSIONS.has(path.extname(name))) {
            acc.push(path.relative(workspaceRoot, realFull).replaceAll("\\", "/"));
          }
        }
      });
      const walked: Array<string> = [];
      yield* walk(scanRoot, walked);
      return walked;
    },
  );

  const readBoundedSource = (workspaceRoot: string, relPath: string) => {
    const full = path.resolve(workspaceRoot, relPath);
    if (!isWithinDirectory(path, workspaceRoot, full)) return Effect.succeed(null);
    return fileSystem.realPath(full).pipe(
      Effect.flatMap((realFull) =>
        isWithinDirectory(path, workspaceRoot, realFull)
          ? fileSystem
              .stat(realFull)
              .pipe(
                Effect.flatMap((info) =>
                  info.type !== "File" || Number(info.size) > MAX_SCAN_FILE_BYTES
                    ? Effect.succeed(null)
                    : fileSystem.readFileString(realFull).pipe(Effect.map((text) => text)),
                ),
              )
          : Effect.succeed(null),
      ),
      Effect.orElseSucceed(() => null),
    );
  };

  const repoMap: CodeStructureService["Service"]["repoMap"] = Effect.fn(
    "CodeStructureService.repoMap",
  )(function* (scope, input) {
    const { workspaceRoot, scanRoot } = yield* resolveWorkspace(
      scope,
      input.threadId,
      input.subpath,
    );
    const allFiles = yield* listTrackedSourceFiles(workspaceRoot, scanRoot);
    const limit = Math.min(input.maxFiles ?? 60, MAX_REPO_MAP_FILES);
    const selected = allFiles.slice(0, limit);
    const files: Array<CodeRepoMapFile> = [];
    for (const relPath of selected) {
      const content = yield* readBoundedSource(workspaceRoot, relPath);
      if (content === null) continue;
      const symbols = extractTopLevelSymbols(content);
      if (symbols.length > 0) {
        files.push({ path: relPath, symbols });
      }
    }
    return {
      workspaceRoot,
      totalTrackedFiles: allFiles.length,
      truncated: allFiles.length > limit,
      files,
    } satisfies CodeRepoMapResult;
  });

  const searchPattern = Effect.fn("CodeStructureService.searchPattern")(function* (
    workspaceRoot: string,
    scanRoot: string,
    maxResults: number,
    matcher: (line: string) => { readonly matched: boolean; readonly kind?: string },
  ) {
    const files = yield* listTrackedSourceFiles(workspaceRoot, scanRoot);
    const matches: Array<CodeStructureMatch> = [];
    let truncated = false;
    for (const relPath of files) {
      if (matches.length >= maxResults) {
        truncated = true;
        break;
      }
      const content = yield* readBoundedSource(workspaceRoot, relPath);
      if (content === null) continue;
      const lines = content.split(/\r?\n/u);
      for (let index = 0; index < lines.length; index += 1) {
        const raw = lines[index] ?? "";
        const hit = matcher(raw);
        if (!hit.matched) continue;
        matches.push({
          path: relPath,
          line: (index + 1) as CodeStructureMatch["line"],
          ...(hit.kind ? { kind: hit.kind } : {}),
          preview: raw.trim().slice(0, MAX_PREVIEW_CHARS),
        });
        if (matches.length >= maxResults) {
          truncated = true;
          break;
        }
      }
    }
    return { matches, truncated };
  });

  const findSymbol: CodeStructureService["Service"]["findSymbol"] = Effect.fn(
    "CodeStructureService.findSymbol",
  )(function* (scope, input) {
    const { workspaceRoot, scanRoot } = yield* resolveWorkspace(
      scope,
      input.threadId,
      input.subpath,
    );
    const escaped = escapeRegExp(input.symbol);
    const declRe = new RegExp(
      `(?:^|\\s)(?:export\\s+(?:default\\s+)?|pub(?:\\([^)]*\\))?\\s+)?(?:async\\s+)?(function\\*?|class|interface|type|enum|const|let|var|fn|struct|trait|mod|def|func)\\s+${escaped}\\b`,
      "u",
    );
    const limit = Math.min(input.maxResults ?? 30, MAX_SEARCH_RESULTS);
    const { matches, truncated } = yield* searchPattern(workspaceRoot, scanRoot, limit, (line) => {
      const hit = declRe.exec(line);
      if (!hit) return { matched: false as const };
      const kind = hit[1];
      return kind !== undefined ? { matched: true as const, kind } : { matched: true as const };
    });
    return {
      workspaceRoot,
      symbol: input.symbol,
      truncated,
      matches,
    } satisfies CodeFindSymbolResult;
  });

  const findReferences: CodeStructureService["Service"]["findReferences"] = Effect.fn(
    "CodeStructureService.findReferences",
  )(function* (scope, input) {
    const { workspaceRoot, scanRoot } = yield* resolveWorkspace(
      scope,
      input.threadId,
      input.subpath,
    );
    const wordRe = new RegExp(`\\b${escapeRegExp(input.symbol)}\\b`, "u");
    const limit = Math.min(input.maxResults ?? 50, MAX_SEARCH_RESULTS);
    const { matches, truncated } = yield* searchPattern(workspaceRoot, scanRoot, limit, (line) => ({
      matched: wordRe.test(line),
    }));
    return {
      workspaceRoot,
      symbol: input.symbol,
      truncated,
      references: matches,
    } satisfies CodeFindReferencesResult;
  });

  return CodeStructureService.of({ repoMap, findSymbol, findReferences });
});

export const layer = Layer.effect(
  CodeStructureService,
  Effect.gen(function* () {
    return yield* make({
      threads: yield* ThreadManagement.ThreadManagementService,
      projects: yield* ProjectService.ProjectService,
      git: yield* GitVcsDriver.GitVcsDriver,
    });
  }),
);
