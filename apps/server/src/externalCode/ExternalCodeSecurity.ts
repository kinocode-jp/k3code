// oxlint-disable-next-line effecttsgo/node-builtin-import -- 実パスとパス区切りをOSの規則で検証する。
import * as NodeFSP from "node:fs/promises";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- 実パスとパス区切りをOSの規則で検証する。
import * as NodePath from "node:path";

import {
  type ExternalCodeMcpProfile,
  type ExternalCodeMcpSettings,
  OrchestratorMcpFailure,
  type RuntimeMode,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";

// NTFS reaches .git through trailing dots/spaces, stream suffixes and GIT~1.
const isGitMetadataSegment = (segment: string): boolean => {
  const name = (segment.split(":")[0] ?? "").replace(/[. ]+$/u, "").toUpperCase();
  return name === ".GIT" || name === "GIT~1";
};

const SENSITIVE_DIR_SEGMENTS = new Set([
  ".ssh",
  ".gnupg",
  ".aws",
  ".kube",
  ".docker",
  ".azure",
  ".gcloud",
  ".config",
  ".local",
]);

const SENSITIVE_EXACT_NAMES = new Set([
  ".npmrc",
  ".pypirc",
  ".netrc",
  ".git-credentials",
  ".htpasswd",
  "id_rsa",
  "id_rsa.pub",
  "id_ed25519",
  "id_ed25519.pub",
  "id_ecdsa",
  "id_dsa",
  "authorized_keys",
  "known_hosts",
  "credentials",
  "credentials.json",
  "secrets.json",
  "secrets.yaml",
  "secrets.yml",
  "master.key",
]);

const SENSITIVE_EXTENSIONS = new Set([
  ".pem",
  ".key",
  ".p12",
  ".pfx",
  ".jks",
  ".keystore",
  ".kdbx",
]);

const SAFE_ENV_SUFFIXES = [".example", ".sample", ".template", ".dist", ".defaults"];

const isSensitiveFileName = (rawName: string): boolean => {
  const lower = rawName.toLowerCase();
  if (lower === ".env") return true;
  if (lower.startsWith(".env.")) {
    return !SAFE_ENV_SUFFIXES.some((suffix) => lower.endsWith(suffix));
  }
  if (SENSITIVE_EXACT_NAMES.has(lower)) return true;
  const ext = NodePath.extname(lower);
  if (SENSITIVE_EXTENSIONS.has(ext)) return true;
  if (
    lower.startsWith("id_rsa") ||
    lower.startsWith("id_ed25519") ||
    lower.startsWith("id_ecdsa")
  ) {
    return true;
  }
  if (
    (lower.includes("service-account") ||
      lower.includes("service_account") ||
      lower.includes("credentials")) &&
    (ext === ".json" || ext === ".yaml" || ext === ".yml")
  ) {
    return true;
  }
  return false;
};

export function isSensitiveRelativePath(relativePath: string): boolean {
  const normalized = relativePath.replace(/\\/gu, "/");
  const segments = normalized.split("/").filter((s) => s.length > 0 && s !== ".");
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i]!;
    if (isGitMetadataSegment(segment)) return true;
    const lower = segment.toLowerCase();
    if (SENSITIVE_DIR_SEGMENTS.has(lower)) return true;
    if (i === segments.length - 1 && isSensitiveFileName(segment)) return true;
  }
  return false;
}

const PROFILE_RANK: Record<ExternalCodeMcpProfile, number> = {
  off: 0,
  readonly: 1,
  standard: 2,
  power: 3,
};

const RUNTIME_RANK: Record<RuntimeMode, number> = {
  "approval-required": 0,
  "auto-accept-edits": 1,
  auto: 2,
  "full-access": 3,
};

const clampProfile = (
  configured: ExternalCodeMcpProfile,
  ceiling: ExternalCodeMcpProfile,
): ExternalCodeMcpProfile =>
  PROFILE_RANK[configured] <= PROFILE_RANK[ceiling] ? configured : ceiling;

function resolveEffectiveProfile(
  settings: ExternalCodeMcpSettings,
  scope: McpInvocationContext.McpInvocationScope,
): {
  readonly profile: ExternalCodeMcpProfile;
  readonly pauseWrites: boolean;
  readonly allowExec: boolean;
} {
  if (settings.profile === "off") {
    return { profile: "off", pauseWrites: settings.pauseWrites, allowExec: false };
  }
  const limits = McpInvocationContext.clientModeCeiling(scope.client);
  const cappedRuntime =
    scope.runtimeModeCeiling !== undefined &&
    RUNTIME_RANK[scope.runtimeModeCeiling] < RUNTIME_RANK[limits.runtimeMode]
      ? scope.runtimeModeCeiling
      : limits.runtimeMode;

  if (
    scope.client?.access === "read-only" ||
    scope.client?.linked === true ||
    limits.interactionMode === "plan" ||
    cappedRuntime === "approval-required"
  ) {
    return {
      profile: clampProfile(settings.profile, "readonly"),
      pauseWrites: settings.pauseWrites,
      allowExec: false,
    };
  }
  if (cappedRuntime === "auto-accept-edits") {
    return {
      profile: clampProfile(settings.profile, "standard"),
      pauseWrites: settings.pauseWrites,
      allowExec: false,
    };
  }
  if (cappedRuntime === "auto") {
    return {
      profile: clampProfile(settings.profile, "standard"),
      pauseWrites: settings.pauseWrites,
      allowExec: true,
    };
  }
  return {
    profile: settings.profile,
    pauseWrites: settings.pauseWrites,
    allowExec: true,
  };
}

export function assertProfileAllows(
  settings: ExternalCodeMcpSettings,
  scope: McpInvocationContext.McpInvocationScope,
  required: "read" | "write" | "exec",
): Effect.Effect<
  {
    readonly profile: ExternalCodeMcpProfile;
    readonly pauseWrites: boolean;
    readonly allowExec: boolean;
  },
  OrchestratorMcpFailure
> {
  const resolved = resolveEffectiveProfile(settings, scope);
  if (resolved.profile === "off") {
    return Effect.fail(
      new OrchestratorMcpFailure({
        code: "capability_denied",
        message:
          "External Code MCP is disabled in K3 Code Settings → Tools & automation → MCP → External Code MCP.",
      }),
    );
  }
  if (required === "read") {
    return Effect.succeed(resolved);
  }
  if (resolved.pauseWrites) {
    return Effect.fail(
      new OrchestratorMcpFailure({
        code: "capability_denied",
        message:
          "Writes and command execution are currently paused (Pause writes is enabled in K3 Code Settings → Tools & automation → MCP → External Code MCP).",
      }),
    );
  }
  if (resolved.profile === "readonly") {
    return Effect.fail(
      new OrchestratorMcpFailure({
        code: "capability_denied",
        message:
          "This operation requires 'standard' or 'power' profile (and write-capable non-plan MCP session limits).",
      }),
    );
  }
  if (required === "exec" && !resolved.allowExec) {
    return Effect.fail(
      new OrchestratorMcpFailure({
        code: "capability_denied",
        message:
          "Command and external tool execution require at least 'auto' MCP session/policy access.",
      }),
    );
  }
  return Effect.succeed(resolved);
}

const isWithinRealRoot = (realRoot: string, realCandidate: string): boolean => {
  const rel = NodePath.relative(realRoot, realCandidate);
  return (
    rel === "" ||
    (rel !== ".." && !rel.startsWith(`..${NodePath.sep}`) && !NodePath.isAbsolute(rel))
  );
};

export interface SafePathResolution {
  readonly absolutePath: string;
  readonly relativePath: string;
  readonly realWorkspaceRoot: string;
}

export const resolveSafeWorkspacePath = Effect.fn("ExternalCodeSecurity.resolveSafeWorkspacePath")(
  function* (input: {
    readonly workspaceRoot: string;
    readonly relativePath: string;
    readonly allowMissing?: boolean;
    readonly isServerInternalPath: (candidate: string) => Effect.Effect<boolean>;
  }): Effect.fn.Return<SafePathResolution, OrchestratorMcpFailure> {
    const rawInput = input.relativePath.trim();
    if (rawInput.length === 0) {
      return yield* new OrchestratorMcpFailure({
        code: "invalid_request",
        message: "Path must not be empty.",
      });
    }
    if (rawInput.includes("\0")) {
      return yield* new OrchestratorMcpFailure({
        code: "invalid_request",
        message: "Path contains an invalid null byte.",
      });
    }
    // Normalize backslashes before path checks so POSIX never treats `a\..\..\b` as one literal name.
    const raw = rawInput.replace(/\\/gu, "/");
    if (NodePath.isAbsolute(rawInput) || NodePath.isAbsolute(raw) || /^[a-zA-Z]:/u.test(raw)) {
      return yield* new OrchestratorMcpFailure({
        code: "invalid_request",
        message: `Path '${rawInput}' must be relative to the project workspace root.`,
      });
    }

    const realWorkspaceRoot = yield* Effect.tryPromise({
      try: () => NodeFSP.realpath(input.workspaceRoot),
      catch: () =>
        new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Workspace root could not be resolved.",
        }),
    });

    const candidate = NodePath.resolve(realWorkspaceRoot, raw);
    if (!isWithinRealRoot(realWorkspaceRoot, candidate)) {
      return yield* new OrchestratorMcpFailure({
        code: "capability_denied",
        message: `Path '${rawInput}' escapes the project workspace root.`,
      });
    }

    const hostRelative = NodePath.relative(realWorkspaceRoot, candidate);
    const normalizedRelative = hostRelative.replace(/\\/gu, "/");
    if (isSensitiveRelativePath(normalizedRelative)) {
      return yield* new OrchestratorMcpFailure({
        code: "capability_denied",
        message: `Access to sensitive path '${normalizedRelative}' is blocked by security policy.`,
      });
    }

    const segments = hostRelative.split(NodePath.sep).filter((segment) => segment.length > 0);
    if (segments.includes("..")) {
      return yield* new OrchestratorMcpFailure({
        code: "capability_denied",
        message: `Path '${rawInput}' escapes the project workspace root.`,
      });
    }
    const resolvedSegments: Array<string> = [];
    for (let depth = 1; depth <= segments.length; depth += 1) {
      const prefix = NodePath.join(realWorkspaceRoot, ...segments.slice(0, depth));
      const step = yield* Effect.tryPromise({
        try: async () => {
          try {
            const realPrefix = await NodeFSP.realpath(prefix);
            return { kind: "resolved" as const, realPrefix };
          } catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            const exists = await NodeFSP.lstat(prefix).then(
              () => true,
              () => false,
            );
            if (exists) {
              return { kind: "dangling_symlink" as const };
            }
            if (input.allowMissing && (code === "ENOENT" || code === "ENOTDIR")) {
              return { kind: "missing" as const };
            }
            return { kind: "not_found" as const };
          }
        },
        catch: () =>
          new OrchestratorMcpFailure({
            code: "invalid_request",
            message: `Path '${normalizedRelative}' could not be resolved.`,
          }),
      });
      if (step.kind === "dangling_symlink") {
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message: `Path '${normalizedRelative}' resolves through a dangling symbolic link.`,
        });
      }
      if (step.kind === "not_found") {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: `Path '${normalizedRelative}' does not exist.`,
        });
      }
      if (step.kind === "missing") {
        break;
      }
      if (!isWithinRealRoot(realWorkspaceRoot, step.realPrefix)) {
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message: `Path '${normalizedRelative}' resolves outside the project workspace root.`,
        });
      }
      const realRelative = NodePath.relative(realWorkspaceRoot, step.realPrefix).replace(
        /\\/gu,
        "/",
      );
      if (realRelative.length > 0 && isSensitiveRelativePath(realRelative)) {
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message: `Access to sensitive path '${normalizedRelative}' is blocked by security policy.`,
        });
      }
      if (yield* input.isServerInternalPath(step.realPrefix)) {
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message: `Access to server-internal path '${normalizedRelative}' is blocked.`,
        });
      }
      resolvedSegments.push(step.realPrefix);
    }

    const lastReal = resolvedSegments.at(-1);
    const resolvedAbsolutePath =
      lastReal !== undefined && resolvedSegments.length === segments.length
        ? lastReal
        : lastReal !== undefined
          ? NodePath.join(lastReal, ...segments.slice(resolvedSegments.length))
          : NodePath.join(realWorkspaceRoot, ...segments);

    const finalRelative = NodePath.relative(realWorkspaceRoot, resolvedAbsolutePath).replace(
      /\\/gu,
      "/",
    );
    if (
      !isWithinRealRoot(realWorkspaceRoot, resolvedAbsolutePath) ||
      isSensitiveRelativePath(finalRelative)
    ) {
      return yield* new OrchestratorMcpFailure({
        code: "capability_denied",
        message: `Path '${rawInput}' resolves outside the permitted workspace boundary.`,
      });
    }
    if (
      (yield* input.isServerInternalPath(candidate)) ||
      (yield* input.isServerInternalPath(resolvedAbsolutePath))
    ) {
      return yield* new OrchestratorMcpFailure({
        code: "capability_denied",
        message: `Access to server-internal path '${normalizedRelative}' is blocked.`,
      });
    }

    return {
      absolutePath: resolvedAbsolutePath,
      relativePath: normalizedRelative,
      realWorkspaceRoot,
    };
  },
);

const SECRET_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/gu,
    "[REDACTED_PRIVATE_KEY]",
  ],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/gu, "[REDACTED_AWS_KEY]"],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/gu, "[REDACTED_GITHUB_TOKEN]"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/gu, "[REDACTED_GITHUB_TOKEN]"],
  [
    /\bsk-(?:ant-[A-Za-z0-9_-]{20,}|proj-[A-Za-z0-9_-]{20,}|[A-Za-z0-9]{20,})\b/gu,
    "[REDACTED_API_KEY]",
  ],
  [/\bAIza[0-9A-Za-z_-]{35}\b/gu, "[REDACTED_GOOGLE_KEY]"],
  [/\bxox[baprs]-[0-9A-Za-z-]{10,}\b/gu, "[REDACTED_SLACK_TOKEN]"],
  [/(\bAuthorization\s*:\s*Bearer\s+)[^\s"'`]+/giu, "$1[REDACTED]"],
  [
    /(\b(?:PASSWORD|PASSWD|SECRET|API_KEY|APIKEY|ACCESS_TOKEN|REFRESH_TOKEN|PRIVATE_KEY|CLIENT_SECRET|AUTH_TOKEN|DATABASE_URL)\b\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;]+)/giu,
    "$1[REDACTED]",
  ],
];

export function redactSensitiveOutput(text: string): string {
  let output = text;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    output = output.replace(pattern, replacement);
  }
  return output;
}

const SHELL_METACHAR_RE = /[;&|`$<>]/u;

const STANDARD_ALLOWED_COMMANDS = new Set([
  "npm",
  "pnpm",
  "yarn",
  "bun",
  "npx",
  "vp",
  "tsc",
  "tsgo",
  "vitest",
  "jest",
  "eslint",
  "oxlint",
  "prettier",
  "biome",
  "pytest",
  "ruff",
  "mypy",
  "flake8",
  "black",
  "go",
  "cargo",
  "git",
  "node",
  "python",
  "python3",
]);

const STANDARD_GIT_SUBCOMMANDS = new Set([
  "status",
  "diff",
  "log",
  "show",
  "branch",
  "rev-parse",
  "ls-files",
  "grep",
  "blame",
]);

const STANDARD_GO_SUBCOMMANDS = new Set(["test", "vet", "build", "fmt", "list"]);
const STANDARD_CARGO_SUBCOMMANDS = new Set(["test", "check", "clippy", "fmt", "metadata"]);
const STANDARD_PKG_MANAGER_SUBCOMMANDS = new Set([
  "test",
  "run",
  "vitest",
  "jest",
  "tsc",
  "typecheck",
  "lint",
  "check",
  "build",
  "format",
  "fmt",
]);
const STANDARD_GIT_READONLY_BRANCH_FLAGS = new Set([
  "-a",
  "--all",
  "-r",
  "--remotes",
  "-v",
  "-vv",
  "--verbose",
  "--list",
  "--show-current",
]);
const STANDARD_PYTHON_MODULES = new Set([
  "pytest",
  "unittest",
  "mypy",
  "ruff",
  "py_compile",
  "flake8",
]);
const STANDARD_NPX_ALLOWED_TOOLS = new Set([
  "vitest",
  "jest",
  "tsc",
  "tsgo",
  "eslint",
  "oxlint",
  "prettier",
  "biome",
  "vp",
]);

const normalizeCommandBase = (command: string): string => {
  const base = NodePath.basename(command.trim()).toLowerCase();
  return base.replace(/\.(?:exe|cmd|bat|ps1)$/u, "");
};

export function validateExternalCommand(input: {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly profile: ExternalCodeMcpProfile;
  readonly pauseWrites: boolean;
}): Effect.Effect<void, OrchestratorMcpFailure> {
  if (input.profile === "off") {
    return Effect.fail(
      new OrchestratorMcpFailure({
        code: "capability_denied",
        message: "External Code MCP is disabled.",
      }),
    );
  }
  if (input.pauseWrites) {
    return Effect.fail(
      new OrchestratorMcpFailure({
        code: "capability_denied",
        message: "Command execution is blocked while Pause writes is enabled.",
      }),
    );
  }
  if (input.profile === "readonly") {
    return Effect.fail(
      new OrchestratorMcpFailure({
        code: "capability_denied",
        message: "Command execution is not permitted in 'readonly' profile.",
      }),
    );
  }

  const trimmedCommand = input.command.trim();
  if (trimmedCommand.length === 0) {
    return Effect.fail(
      new OrchestratorMcpFailure({
        code: "invalid_request",
        message: "Command must not be empty.",
      }),
    );
  }

  if (input.profile === "power") {
    return Effect.void;
  }

  // Standard profile: strict allowlist, no shell metacharacters, no arbitrary code eval.
  if (
    SHELL_METACHAR_RE.test(trimmedCommand) ||
    input.args.some((arg) => SHELL_METACHAR_RE.test(arg))
  ) {
    return Effect.fail(
      new OrchestratorMcpFailure({
        code: "capability_denied",
        message:
          "Shell metacharacters are not allowed in 'standard' profile. Pass command and args directly.",
      }),
    );
  }

  if (trimmedCommand.includes("/") || trimmedCommand.includes("\\")) {
    return Effect.fail(
      new OrchestratorMcpFailure({
        code: "capability_denied",
        message:
          "Commands with directory paths are not allowed in 'standard' profile; use a bare command resolved from PATH.",
      }),
    );
  }

  const base = normalizeCommandBase(trimmedCommand);
  if (!STANDARD_ALLOWED_COMMANDS.has(base)) {
    return Effect.fail(
      new OrchestratorMcpFailure({
        code: "capability_denied",
        message: `Command '${base}' is not in the 'standard' profile allowlist. Switch to 'power' profile in K3 Code Settings → Tools & automation → MCP → External Code MCP if needed.`,
      }),
    );
  }

  const firstArg = input.args[0]?.trim().toLowerCase() ?? "";
  if (base === "git") {
    if (
      input.args.some(
        (arg) =>
          arg === "-c" ||
          arg === "-C" ||
          arg.startsWith("-C") ||
          arg.startsWith("--config") ||
          arg.startsWith("--git-dir") ||
          arg.startsWith("--work-tree") ||
          arg.startsWith("--exec-path") ||
          arg.startsWith("--upload-pack") ||
          arg.startsWith("--receive-pack") ||
          arg === "--output" ||
          arg.startsWith("--output=") ||
          arg === "--ext-diff",
      )
    ) {
      return Effect.fail(
        new OrchestratorMcpFailure({
          code: "capability_denied",
          message:
            "Git configuration, output, or path overrides are not allowed in 'standard' profile.",
        }),
      );
    }
    if (!STANDARD_GIT_SUBCOMMANDS.has(firstArg)) {
      return Effect.fail(
        new OrchestratorMcpFailure({
          code: "capability_denied",
          message: `Only read-only git subcommands (${[...STANDARD_GIT_SUBCOMMANDS].join(", ")}) are allowed in 'standard' profile.`,
        }),
      );
    }
    if (
      firstArg === "branch" &&
      input.args
        .slice(1)
        .some((arg) => !STANDARD_GIT_READONLY_BRANCH_FLAGS.has(arg.trim().toLowerCase()))
    ) {
      return Effect.fail(
        new OrchestratorMcpFailure({
          code: "capability_denied",
          message:
            "In 'standard' profile, 'git branch' only allows read-only listing flags (--show-current, --list, -a, -r, -v).",
        }),
      );
    }
  } else if (base === "npx") {
    const blockedFlag = input.args.some(
      (arg) =>
        arg === "-y" ||
        arg === "--yes" ||
        arg === "-p" ||
        arg === "--package" ||
        arg.startsWith("--package=") ||
        arg === "-c" ||
        arg === "--call" ||
        arg.startsWith("--call="),
    );
    const toolArg = input.args.find((arg) => !arg.startsWith("-"))?.toLowerCase();
    if (blockedFlag || toolArg === undefined || !STANDARD_NPX_ALLOWED_TOOLS.has(toolArg)) {
      return Effect.fail(
        new OrchestratorMcpFailure({
          code: "capability_denied",
          message: `In 'standard' profile, 'npx' only allows: ${[...STANDARD_NPX_ALLOWED_TOOLS].join(", ")}.`,
        }),
      );
    }
  } else if (base === "go") {
    if (!STANDARD_GO_SUBCOMMANDS.has(firstArg)) {
      return Effect.fail(
        new OrchestratorMcpFailure({
          code: "capability_denied",
          message: `Only go subcommands (${[...STANDARD_GO_SUBCOMMANDS].join(", ")}) are allowed in 'standard' profile.`,
        }),
      );
    }
  } else if (base === "cargo") {
    if (!STANDARD_CARGO_SUBCOMMANDS.has(firstArg)) {
      return Effect.fail(
        new OrchestratorMcpFailure({
          code: "capability_denied",
          message: `Only cargo subcommands (${[...STANDARD_CARGO_SUBCOMMANDS].join(", ")}) are allowed in 'standard' profile.`,
        }),
      );
    }
  } else if (
    base === "npm" ||
    base === "pnpm" ||
    base === "yarn" ||
    base === "bun" ||
    base === "vp"
  ) {
    if (!STANDARD_PKG_MANAGER_SUBCOMMANDS.has(firstArg)) {
      return Effect.fail(
        new OrchestratorMcpFailure({
          code: "capability_denied",
          message: `Subcommand '${firstArg || "(none)"}' for '${base}' is not allowed in 'standard' profile.`,
        }),
      );
    }
  } else if (base === "node") {
    const hasBlockedNodeFlag = input.args.some(
      (arg) =>
        arg === "-e" ||
        arg === "--eval" ||
        arg === "-p" ||
        arg === "--print" ||
        arg === "-r" ||
        arg === "--require" ||
        arg.startsWith("--require=") ||
        arg === "--import" ||
        arg.startsWith("--import=") ||
        arg === "--loader" ||
        arg.startsWith("--loader=") ||
        arg === "--experimental-loader" ||
        arg.startsWith("--experimental-loader="),
    );
    if (!input.args.includes("--test") || hasBlockedNodeFlag) {
      return Effect.fail(
        new OrchestratorMcpFailure({
          code: "capability_denied",
          message:
            "In 'standard' profile, 'node' only supports '--test' (no eval/print/preload flags).",
        }),
      );
    }
  } else if (base === "python" || base === "python3") {
    const moduleFlagIdx = input.args.indexOf("-m");
    const moduleName =
      moduleFlagIdx >= 0 ? input.args[moduleFlagIdx + 1]?.toLowerCase() : undefined;
    if (
      moduleFlagIdx !== 0 ||
      moduleName === undefined ||
      !STANDARD_PYTHON_MODULES.has(moduleName) ||
      input.args.includes("-c")
    ) {
      return Effect.fail(
        new OrchestratorMcpFailure({
          code: "capability_denied",
          message: `In 'standard' profile, '${base}' only allows '-m <module>' for: ${[...STANDARD_PYTHON_MODULES].join(", ")}.`,
        }),
      );
    }
  }

  return Effect.void;
}
