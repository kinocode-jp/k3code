import type { ServerProviderUsageLimits } from "@t3tools/contracts";
import {
  OPENDESIGN_EXTERNAL_USAGE,
  OpenDesignPreflightResponse,
  parseOpenDesignPreflight,
} from "@t3tools/provider-core/server/openDesignUsage";
import { makeUnavailableUsageLimits } from "@t3tools/provider-core/server/usageLimits";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Schema from "effect/Schema";

const WorkspaceDirectoryItem = Schema.Struct({
  workspaceId: Schema.String,
  isDefault: Schema.optionalKey(Schema.Boolean),
  lifecycleState: Schema.optionalKey(Schema.String),
});

const WorkspaceDirectoryResponse = Schema.Struct({
  items: Schema.optionalKey(Schema.Array(Schema.Unknown)),
  activeWorkspaceId: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
export type OpenDesignWorkspaceDirectory = typeof WorkspaceDirectoryResponse.Type;

const PreflightEnvelope = Schema.Struct({
  preflight: OpenDesignPreflightResponse,
});

const unavailableMessage = "OpenDesign の利用枠を取得できません。";

export type OpenDesignDaemonAuthStatus = "authenticated" | "unauthenticated" | "unknown";

export interface OpenDesignDaemonUsage {
  readonly authStatus: OpenDesignDaemonAuthStatus;
  readonly workspaceId?: string;
  readonly planLabel?: string;
  readonly limits: ServerProviderUsageLimits;
}

const unavailableUsage = (input: {
  readonly checkedAt: string;
  readonly authStatus: OpenDesignDaemonAuthStatus;
  readonly workspaceId?: string;
}): OpenDesignDaemonUsage => ({
  authStatus: input.authStatus,
  ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
  limits: {
    ...makeUnavailableUsageLimits({
      checkedAt: input.checkedAt,
      reason: "probeFailed",
      message: unavailableMessage,
    }),
    externalUsage: OPENDESIGN_EXTERNAL_USAGE,
  },
});

export const openDesignDaemonUsageUnavailable: Effect.Effect<OpenDesignDaemonUsage> = Effect.map(
  DateTime.now,
  (now) => unavailableUsage({ checkedAt: DateTime.formatIso(now), authStatus: "unknown" }),
);

// アクティブなワークスペースを優先し、無ければ既定、次に先頭の有効なものを選ぶ。
export function selectOpenDesignWorkspaceId(
  directory: OpenDesignWorkspaceDirectory,
): string | undefined {
  const active = directory.activeWorkspaceId?.trim();
  if (active) return active;
  const items = (directory.items ?? [])
    .filter(Schema.is(WorkspaceDirectoryItem))
    .filter((item) => item.lifecycleState === undefined || item.lifecycleState === "active");
  const chosen = items.find((item) => item.isDefault === true) ?? items[0];
  const workspaceId = chosen?.workspaceId.trim();
  return workspaceId ? workspaceId : undefined;
}

const workspaceFingerprint = (workspaceId: string) =>
  Effect.promise(async () => {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`opendesign\0${workspaceId}`),
    );
    return Buffer.from(digest).toString("hex");
  });

/** デスクトップのローカルデーモンから OpenDesign のプラン利用枠を読み取る。 */
export const readOpenDesignDaemonUsage = Effect.fn("readOpenDesignDaemonUsage")(function* (
  baseUrl: string,
) {
  const checkedAt = DateTime.formatIso(yield* DateTime.now);
  const client = yield* HttpClient.HttpClient;
  const get = (path: string) =>
    client
      .execute(
        HttpClientRequest.get(`${baseUrl}${path}`).pipe(
          HttpClientRequest.setHeader("Accept", "application/json"),
        ),
      )
      .pipe(Effect.timeout("8 seconds"));

  const directoryResponse = yield* get("/api/workspace/directory").pipe(Effect.result);
  if (directoryResponse._tag === "Failure") {
    return unavailableUsage({ checkedAt, authStatus: "unknown" });
  }
  const directoryStatus = directoryResponse.success.status;
  if (directoryStatus === 401 || directoryStatus === 403) {
    return unavailableUsage({ checkedAt, authStatus: "unauthenticated" });
  }
  const directory = yield* HttpClientResponse.filterStatusOk(directoryResponse.success).pipe(
    Effect.flatMap(HttpClientResponse.schemaBodyJson(WorkspaceDirectoryResponse)),
    Effect.result,
  );
  if (directory._tag === "Failure") {
    return unavailableUsage({ checkedAt, authStatus: "unknown" });
  }
  const workspaceId = selectOpenDesignWorkspaceId(directory.success);
  if (workspaceId === undefined) {
    return unavailableUsage({ checkedAt, authStatus: "authenticated" });
  }

  const preflight = yield* Effect.gen(function* () {
    const response = yield* get(
      `/api/workspace/billing/preflight?workspaceId=${encodeURIComponent(workspaceId)}`,
    ).pipe(Effect.flatMap(HttpClientResponse.filterStatusOk));
    const envelope = yield* HttpClientResponse.schemaBodyJson(PreflightEnvelope)(response);
    const credentialFingerprint = yield* workspaceFingerprint(workspaceId);
    const parsed = parseOpenDesignPreflight(envelope.preflight, workspaceId, {
      checkedAt,
      credentialFingerprint,
    });
    return {
      authStatus: "authenticated",
      workspaceId,
      planLabel: parsed.planLabel,
      limits: parsed.limits,
    } satisfies OpenDesignDaemonUsage;
  }).pipe(Effect.result);

  return preflight._tag === "Success"
    ? preflight.success
    : unavailableUsage({ checkedAt, authStatus: "authenticated", workspaceId });
});
