// oxlint-disable-next-line effecttsgo/node-builtin-import -- テスト用の一時ファイルをOS固有のパスで作成・検証する。
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- テスト用の一時ファイルをOS固有のパスで作成・検証する。
import * as NodePath from "node:path";

import { it } from "@effect/vitest";
import { EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { afterEach, describe, expect } from "vite-plus/test";

import type * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import {
  assertProfileAllows,
  isSensitiveRelativePath,
  redactSensitiveOutput,
  resolveSafeWorkspacePath,
  validateExternalCommand,
} from "./ExternalCodeSecurity.ts";

const FIXED_EPOCH_MS = 1_700_000_000_000;

const makeScope = (
  access: "read-only" | "auto" | "full-access" = "auto",
): McpInvocationContext.McpInvocationScope => ({
  environmentId: EnvironmentId.make("env-test"),
  capabilities: new Set(["orchestration"]),
  issuedAt: FIXED_EPOCH_MS,
  requestNamespace: "client:test",
  thread: undefined,
  client: {
    sessionId: "sess-1",
    label: "Gemini Web",
    access,
  },
});

const tempDirs: Array<string> = [];
const createTempDir = () =>
  Effect.promise(async () => {
    const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "k3-ext-sec-"));
    tempDirs.push(dir);
    return dir;
  });

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await NodeFSP.rm(dir, { recursive: true, force: true });
  }
});

const expectFailureMessage = <A, E extends { readonly message: string }>(
  effect: Effect.Effect<A, E>,
  pattern: RegExp,
) =>
  Effect.gen(function* () {
    const res = yield* Effect.result(effect);
    expect(Result.isFailure(res)).toBe(true);
    if (Result.isFailure(res)) {
      expect(res.failure.message).toMatch(pattern);
    }
  });

describe("ExternalCodeSecurity", () => {
  it("blocks sensitive relative paths while allowing safe env templates and source files", () => {
    expect(isSensitiveRelativePath(".env")).toBe(true);
    expect(isSensitiveRelativePath("apps/web/.env.local")).toBe(true);
    expect(isSensitiveRelativePath(".env.production")).toBe(true);
    expect(isSensitiveRelativePath(".env.example")).toBe(false);
    expect(isSensitiveRelativePath(".env.sample")).toBe(false);
    expect(isSensitiveRelativePath(".ssh/id_rsa")).toBe(true);
    expect(isSensitiveRelativePath("certs/server.pem")).toBe(true);
    expect(isSensitiveRelativePath("certs/private.key")).toBe(true);
    expect(isSensitiveRelativePath("config/gcp-service-account.json")).toBe(true);
    expect(isSensitiveRelativePath(".git/config")).toBe(true);
    expect(isSensitiveRelativePath(".git./config")).toBe(true);
    expect(isSensitiveRelativePath("src/index.ts")).toBe(false);
  });

  it.effect("enforces profile, OAuth read-only clamp, and pauseWrites", () =>
    Effect.gen(function* () {
      const standardSettings = {
        profile: "standard" as const,
        pauseWrites: false,
        allowedProjectIds: [],
        mcpHubEnabled: false,
        allowedMcpServers: [],
      };
      const okRead = yield* assertProfileAllows(standardSettings, makeScope("read-only"), "read");
      expect(okRead.profile).toBe("readonly");

      yield* expectFailureMessage(
        assertProfileAllows(standardSettings, makeScope("read-only"), "write"),
        /readonly|standard/i,
      );
      yield* expectFailureMessage(
        assertProfileAllows(
          { ...standardSettings, pauseWrites: true },
          makeScope("full-access"),
          "write",
        ),
        /paused/i,
      );
      yield* expectFailureMessage(
        assertProfileAllows(
          { ...standardSettings, profile: "off" },
          makeScope("full-access"),
          "read",
        ),
        /disabled/i,
      );
    }),
  );

  it.effect("blocks path traversal, absolute paths, and sensitive files on disk", () =>
    Effect.gen(function* () {
      const root = yield* createTempDir();
      yield* Effect.promise(async () => {
        await NodeFSP.writeFile(NodePath.join(root, "ok.txt"), "hello", "utf8");
        await NodeFSP.writeFile(NodePath.join(root, ".env"), "SECRET=123", "utf8");
      });
      const isInternal = () => Effect.succeed(false);

      const safe = yield* resolveSafeWorkspacePath({
        workspaceRoot: root,
        relativePath: "ok.txt",
        isServerInternalPath: isInternal,
      });
      expect(safe.relativePath).toBe("ok.txt");

      yield* expectFailureMessage(
        resolveSafeWorkspacePath({
          workspaceRoot: root,
          relativePath: "../outside.txt",
          isServerInternalPath: isInternal,
        }),
        /escapes/i,
      );
      yield* expectFailureMessage(
        resolveSafeWorkspacePath({
          workspaceRoot: root,
          relativePath: ".env",
          isServerInternalPath: isInternal,
        }),
        /sensitive/i,
      );
      yield* expectFailureMessage(
        resolveSafeWorkspacePath({
          workspaceRoot: root,
          relativePath: NodePath.join(root, "ok.txt"),
          isServerInternalPath: isInternal,
        }),
        /relative/i,
      );
    }),
  );

  it("redacts API keys, tokens, PEM blocks, and secret env assignments", () => {
    const input = [
      "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.secretpayload",
      "AWS=AKIA1234567890ABCDEF",
      "GH=ghp_1234567890abcdefghij1234567890",
      "OPENAI=sk-proj-abcdefghijklmnopqrstuvwxyz123456",
      "PASSWORD=supersecretpassword",
      "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----",
    ].join("\n");
    const redacted = redactSensitiveOutput(input);
    expect(redacted).not.toContain("secretpayload");
    expect(redacted).not.toContain("AKIA1234567890ABCDEF");
    expect(redacted).not.toContain("ghp_1234567890");
    expect(redacted).not.toContain("sk-proj-abcdef");
    expect(redacted).not.toContain("supersecretpassword");
    expect(redacted).not.toContain("MIIEowIBAAKCAQEA");
    expect(redacted).toContain("[REDACTED");
  });

  it.effect(
    "enforces command allowlist in standard mode and allows arbitrary commands in power mode",
    () =>
      Effect.gen(function* () {
        yield* validateExternalCommand({
          command: "vitest",
          args: ["run", "src/foo.test.ts"],
          profile: "standard",
          pauseWrites: false,
        });
        yield* validateExternalCommand({
          command: "git",
          args: ["status", "--short"],
          profile: "standard",
          pauseWrites: false,
        });

        yield* expectFailureMessage(
          validateExternalCommand({
            command: "bash",
            args: ["-c", "rm -rf /"],
            profile: "standard",
            pauseWrites: false,
          }),
          /allowlist/i,
        );
        yield* expectFailureMessage(
          validateExternalCommand({
            command: "git",
            args: ["push", "--force"],
            profile: "standard",
            pauseWrites: false,
          }),
          /read-only git/i,
        );
        yield* expectFailureMessage(
          validateExternalCommand({
            command: "git",
            args: ["-C", "..", "status"],
            profile: "standard",
            pauseWrites: false,
          }),
          /overrides/i,
        );
        yield* expectFailureMessage(
          validateExternalCommand({
            command: "node",
            args: ["-e", "console.log(1)"],
            profile: "standard",
            pauseWrites: false,
          }),
          /--test/i,
        );
        yield* expectFailureMessage(
          validateExternalCommand({
            command: "node",
            args: ["--test", "--import", "./evil.mjs"],
            profile: "standard",
            pauseWrites: false,
          }),
          /--test/i,
        );
        yield* expectFailureMessage(
          validateExternalCommand({
            command: "npx",
            args: ["-y", "malicious-pkg"],
            profile: "standard",
            pauseWrites: false,
          }),
          /npx/i,
        );
        yield* validateExternalCommand({
          command: "npx",
          args: ["vitest", "run"],
          profile: "standard",
          pauseWrites: false,
        });
        yield* expectFailureMessage(
          validateExternalCommand({
            command: "vitest",
            args: ["run", "foo; whoami"],
            profile: "standard",
            pauseWrites: false,
          }),
          /metacharacters/i,
        );

        yield* validateExternalCommand({
          command: "bash",
          args: ["-c", "echo ok"],
          profile: "power",
          pauseWrites: false,
        });

        yield* expectFailureMessage(
          validateExternalCommand({
            command: "bash",
            args: ["-c", "echo ok"],
            profile: "power",
            pauseWrites: true,
          }),
          /Pause writes/i,
        );

        yield* expectFailureMessage(
          validateExternalCommand({
            command: "./vitest",
            args: ["run"],
            profile: "standard",
            pauseWrites: false,
          }),
          /directory paths/i,
        );
        yield* expectFailureMessage(
          validateExternalCommand({
            command: "pnpm",
            args: ["exec", "python3", "-c", "print(1)"],
            profile: "standard",
            pauseWrites: false,
          }),
          /not allowed/i,
        );
        yield* expectFailureMessage(
          validateExternalCommand({
            command: "git",
            args: ["branch", "-D", "main"],
            profile: "standard",
            pauseWrites: false,
          }),
          /read-only listing flags/i,
        );
        yield* expectFailureMessage(
          validateExternalCommand({
            command: "git",
            args: ["diff", "--output=/tmp/leak.txt"],
            profile: "standard",
            pauseWrites: false,
          }),
          /overrides/i,
        );
      }),
  );

  it.effect(
    "clamps effective profile and exec capability using clientModeCeiling and plan limits",
    () =>
      Effect.gen(function* () {
        const powerSettings = {
          profile: "power" as const,
          pauseWrites: false,
          allowedProjectIds: [],
          mcpHubEnabled: false,
          allowedMcpServers: [],
        };
        const autoAcceptScope: McpInvocationContext.McpInvocationScope = {
          ...makeScope("auto"),
          client: { sessionId: "s-auto-accept", label: "Client", access: "auto-accept-edits" },
        };
        const writeOk = yield* assertProfileAllows(powerSettings, autoAcceptScope, "write");
        expect(writeOk.profile).toBe("standard");
        expect(writeOk.allowExec).toBe(false);
        yield* expectFailureMessage(
          assertProfileAllows(powerSettings, autoAcceptScope, "exec"),
          /exec/i,
        );

        const planScope: McpInvocationContext.McpInvocationScope = {
          ...makeScope("full-access"),
          client: {
            sessionId: "s-plan",
            label: "Client",
            access: "full-access",
            narrowedTo: { runtimeMode: "full-access", interactionMode: "plan" },
          },
        };
        yield* expectFailureMessage(
          assertProfileAllows(powerSettings, planScope, "write"),
          /readonly|non-plan/i,
        );

        const autoScope = makeScope("auto");
        const autoExec = yield* assertProfileAllows(powerSettings, autoScope, "exec");
        expect(autoExec.profile).toBe("standard");
      }),
  );

  it.effect("blocks mixed-backslash traversal even when parent segment does not exist", () =>
    Effect.gen(function* () {
      const root = yield* createTempDir();
      yield* expectFailureMessage(
        resolveSafeWorkspacePath({
          workspaceRoot: root,
          relativePath: "nonexistent\\..\\..\\escaped.txt",
          allowMissing: true,
          isServerInternalPath: () => Effect.succeed(false),
        }),
        /escapes the project workspace/i,
      );
    }),
  );
});
