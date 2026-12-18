import type { GoogleUsageRequest, GoogleUsageResult } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { ServerConfig } from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import { workspace } from "./GoogleWorkspace.ts";
import { readCredits } from "./googleCredits.ts";

class GoogleUsage extends Context.Service<
  GoogleUsage,
  {
    readonly run: (input: GoogleUsageRequest) => Effect.Effect<GoogleUsageResult>;
  }
>()("t3/mcpApps/GoogleUsage") {}

const decodeServices = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        config: Schema.Struct({ name: Schema.String, title: Schema.optional(Schema.String) }),
      }),
    ),
  ),
);
const decodeBilling = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      billingAccountName: Schema.optional(Schema.String),
      billingEnabled: Schema.optional(Schema.Boolean),
    }),
  ),
);
const isSpawnError = Schema.is(ProcessRunner.ProcessSpawnError);
const browserLock = Semaphore.makeUnsafe(1);
type Reason = Extract<GoogleUsageResult, { kind: "error" }>["reason"];
const error = (reason: Reason): GoogleUsageResult => ({ kind: "error", reason });

export function geminiUsage(text: string): GoogleUsageResult {
  const rows = text.split(/\r?\n/).flatMap((line) => {
    const match = /^• (.+?): (N\/A|\d+%)(?: remaining \(\d+% used\))?(?: \(resets: (.+)\))?$/.exec(
      line.trim(),
    );
    return match
      ? [
          {
            label: match[1] ?? "",
            remaining: match[2] ?? "",
            until: match[3] ?? "",
            scope: "",
            status: "",
          },
        ]
      : [];
  });
  if (!rows.length && !text.includes("No active quota limits reported"))
    return error("unavailable");
  return { kind: "balances", account: /^Gemini Subscription: (.+)$/m.exec(text)?.[1] ?? "", rows };
}

export const make = Effect.fn("GoogleUsage.make")(function* () {
  const runWorkspace = yield* Effect.context<Effect.Services<ReturnType<typeof workspace>>>();
  const runner = yield* ProcessRunner.make();
  const config = yield* ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  const profile = path.join(config.stateDir, "google-billing-browser");
  const execute = Effect.fn("GoogleUsage.execute")(function* (
    command: string,
    args: readonly string[],
  ) {
    const cloudConfig = path.join(config.stateDir, "google-cloud-sdk");
    const isolated =
      command === "gcloud" &&
      (args[0] === "auth" ||
        (yield* fs.exists(cloudConfig).pipe(Effect.orElseSucceed(() => false))));
    const result = yield* runner
      .run({
        command,
        args,
        cwd: config.stateDir,
        env: {
          ...(isolated ? { CLOUDSDK_CONFIG: cloudConfig } : {}),
          CLOUDSDK_CORE_DISABLE_PROMPTS: "1",
          CLOUDSDK_COMPONENT_MANAGER_DISABLE_UPDATE_CHECK: "1",
          PYTHONIOENCODING: "utf-8",
        },
        timeout: "180 seconds",
        maxOutputBytes: 5_000_000,
      })
      .pipe(Effect.mapError((cause) => error(isSpawnError(cause) ? "missing" : "failed")));
    if (result.code !== 0) {
      if (/PERMISSION_DENIED|does not have permission|forbidden/i.test(result.stderr))
        return yield* Effect.fail(error("permission"));
      if (/login|sign in|authenticat|invalid_grant|active account/i.test(result.stderr))
        return yield* Effect.fail(error("auth"));
      return yield* Effect.fail(error("failed"));
    }
    return result.stdout.trim();
  });
  const gcloud = (...args: string[]) => execute("gcloud", [...args, "--quiet"]);
  const run = Effect.fn("GoogleUsage.run")(
    function* (input: GoogleUsageRequest): Effect.fn.Return<GoogleUsageResult, GoogleUsageResult> {
      switch (input.action) {
        case "accounts":
        case "connectWorkspace":
        case "forgetWorkspace":
        case "workspace":
          return yield* workspace(input).pipe(Effect.provide(runWorkspace));
        case "login":
          yield* gcloud("auth", "login");
          return { kind: "done" };
        case "gemini":
        case "connectGemini": {
          const cli = ["-y", "mcp-gemini-app@0.1.17"];
          if (input.action === "connectGemini") yield* execute("npx", [...cli, "login"]);
          else if (
            !(yield* fs
              .exists(path.join(home, ".gemini-app2api-mcp", "auth.json"))
              .pipe(Effect.orElseSucceed(() => false)))
          )
            return error("auth");
          return geminiUsage(yield* execute("npx", [...cli, "quota"]));
        }
        case "projects": {
          const [list, current] = yield* Effect.all(
            [
              gcloud("projects", "list", "--format=value(projectId)"),
              gcloud("config", "get", "project").pipe(Effect.orElseSucceed(() => "")),
            ],
            { concurrency: 2 },
          );
          const projects = list
            .split(/\r?\n/)
            .filter((id) => /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(id));
          return { kind: "projects", projects, current: projects.includes(current) ? current : "" };
        }
        case "services":
        case "catalog": {
          const text = yield* gcloud(
            "services",
            "list",
            input.action === "services" ? "--enabled" : "--available",
            "--project=" + input.project,
            "--format=json(config.name,config.title)",
          );
          const data = yield* decodeServices(text).pipe(
            Effect.mapError(() => error("unavailable")),
          );
          const services = data.flatMap(({ config }) =>
            /^[a-z0-9][a-z0-9.-]{0,220}\.googleapis\.com$/.test(config.name)
              ? [{ name: config.name, title: config.title ?? config.name }]
              : [],
          );
          return { kind: "services", services };
        }
        case "enable":
        case "disable":
          yield* gcloud("services", input.action, input.service, "--project=" + input.project);
          return { kind: "done" };
        case "disconnect":
        case "connectCredits":
        case "credits": {
          const action = input.action;
          const read = Effect.gen(function* (): Effect.fn.Return<
            GoogleUsageResult,
            GoogleUsageResult
          > {
            if (!("project" in input)) {
              yield* fs
                .remove(profile, { recursive: true, force: true })
                .pipe(Effect.mapError(() => error("failed")));
              return { kind: "done" };
            }
            if (
              action === "credits" &&
              !(yield* fs.exists(profile).pipe(Effect.orElseSucceed(() => false)))
            )
              return error("auth");
            const raw = yield* gcloud(
              "billing",
              "projects",
              "describe",
              input.project,
              "--format=json(billingAccountName,billingEnabled)",
            );
            const info = yield* decodeBilling(raw).pipe(Effect.mapError(() => error("billing")));
            const account = /^billingAccounts\/([A-Z0-9]{6}-[A-Z0-9]{6}-[A-Z0-9]{6})$/i.exec(
              info.billingAccountName ?? "",
            )?.[1];
            if (!info.billingEnabled || !account) return error("billing");
            yield* fs
              .makeDirectory(profile, { recursive: true, mode: 0o700 })
              .pipe(Effect.mapError(() => error("browser")));
            return yield* Effect.acquireUseRelease(
              Effect.sync(() => {
                const controller = new AbortController();
                const done = readCredits(
                  profile,
                  account,
                  action === "connectCredits",
                  controller.signal,
                ).catch(() => error("unavailable"));
                return { controller, done };
              }),
              ({ done }) => Effect.promise(() => done),
              ({ controller, done }) =>
                Effect.promise(async () => {
                  controller.abort();
                  await done;
                }),
            );
          });
          return yield* browserLock
            .withPermitsIfAvailable(1)(read)
            .pipe(Effect.map((result) => (result._tag === "Some" ? result.value : error("busy"))));
        }
      }
    },
    Effect.catch((reason) => Effect.succeed(reason)),
  );
  return GoogleUsage.of({ run });
});
