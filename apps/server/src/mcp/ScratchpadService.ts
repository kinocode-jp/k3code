import {
  IsoDateTime,
  SCRATCHPAD_MAX_CONTENT_BYTES,
  SCRATCHPAD_MAX_ENTRIES_PER_SCOPE,
  ScratchpadFailure,
  type ScratchpadEntry,
  type ScratchpadReadInput,
  type ScratchpadReadResult,
  type ScratchpadWriteInput,
  type ScratchpadWriteResult,
  ThreadId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import type { McpInvocationScope } from "./McpInvocationContext.ts";

interface ScratchpadRow {
  readonly scope_thread_id: string;
  readonly entry_key: string;
  readonly content: string;
  readonly updated_by_thread_id: string;
  readonly updated_at: string;
}

const failure = (code: ScratchpadFailure["code"], message: string) =>
  new ScratchpadFailure({ code, message });

/**
 * Shared key-value scratchpad scoped by a thread lineage's `rootThreadId`, allowing parent and
 * sibling subagent threads to exchange notes passively without starting conversational turns.
 */
export class ScratchpadService extends Context.Service<
  ScratchpadService,
  {
    readonly write: (
      scope: McpInvocationScope,
      input: ScratchpadWriteInput,
    ) => Effect.Effect<ScratchpadWriteResult, ScratchpadFailure>;
    readonly read: (
      scope: McpInvocationScope,
      input: ScratchpadReadInput,
    ) => Effect.Effect<ScratchpadReadResult, ScratchpadFailure>;
  }
>()("t3/mcp/ScratchpadService") {}

export const make = Effect.fnUntraced(function* ({
  threads,
}: {
  readonly threads: Pick<ThreadManagement.ThreadManagementService["Service"], "getThreadShell">;
}) {
  const sql = yield* SqlClient.SqlClient;

  const resolveScope = Effect.fn("ScratchpadService.resolveScope")(function* (
    scope: McpInvocationScope,
    requestedThreadId: ThreadId | undefined,
  ) {
    if (!scope.capabilities.has("orchestration")) {
      return yield* failure(
        "capability_denied",
        "This credential cannot access thread scratchpads.",
      );
    }
    const loadShell = (threadId: ThreadId) =>
      threads.getThreadShell(threadId).pipe(
        Effect.mapError(() => failure("operation_failed", `Unable to load thread '${threadId}'.`)),
        Effect.filterOrFail(
          (shell): shell is NonNullable<typeof shell> => shell !== null && shell.deletedAt === null,
          () => failure("thread_not_found", `Thread '${threadId}' was not found.`),
        ),
      );
    const caller = scope.thread === undefined ? null : yield* loadShell(scope.thread.threadId);
    const targetId = requestedThreadId ?? scope.thread?.threadId;
    if (targetId === undefined) {
      return yield* failure(
        "thread_credential_required",
        "Pass `threadId` when calling scratchpad tools from outside a thread session.",
      );
    }
    const target = caller !== null && caller.id === targetId ? caller : yield* loadShell(targetId);
    const sameWorkflowRun =
      caller !== null &&
      caller.workflowRun !== undefined &&
      target.workflowRun !== undefined &&
      caller.workflowRun.runId === target.workflowRun.runId;
    if (
      caller !== null &&
      target.lineage.rootThreadId !== caller.lineage.rootThreadId &&
      !sameWorkflowRun
    ) {
      return yield* failure(
        "capability_denied",
        "A thread can only access the scratchpad of its own thread lineage or workflow run.",
      );
    }
    const scopeThreadId =
      target.workflowRun !== undefined
        ? ThreadId.make(`workflow:${target.workflowRun.runId}`)
        : target.lineage.rootThreadId;
    return {
      scopeThreadId,
      actorThreadId: caller?.id ?? target.id,
    };
  });

  const write: ScratchpadService["Service"]["write"] = Effect.fn("ScratchpadService.write")(
    function* (scope, input) {
      const { scopeThreadId, actorThreadId } = yield* resolveScope(scope, input.threadId);
      const now = DateTime.formatIso(
        DateTime.makeUnsafe(yield* Clock.currentTimeMillis),
      ) as IsoDateTime;

      return yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const existingRows = yield* sql<ScratchpadRow>`
              SELECT scope_thread_id, entry_key, content, updated_by_thread_id, updated_at
              FROM thread_scratchpad_entries
              WHERE scope_thread_id = ${scopeThreadId}
              ORDER BY updated_at DESC
            `;

            const existing = existingRows.find((row) => row.entry_key === input.key);
            if (existing === undefined && existingRows.length >= SCRATCHPAD_MAX_ENTRIES_PER_SCOPE) {
              return yield* failure(
                "limit_exceeded",
                `Scratchpad scope '${scopeThreadId}' already has the maximum of ${SCRATCHPAD_MAX_ENTRIES_PER_SCOPE} entries.`,
              );
            }

            const nextContent =
              input.append && existing !== undefined && existing.content.length > 0
                ? `${existing.content}\n${input.content}`
                : input.content;
            const sizeBytes = Buffer.byteLength(nextContent, "utf8");
            if (sizeBytes > SCRATCHPAD_MAX_CONTENT_BYTES) {
              return yield* failure(
                "limit_exceeded",
                `Scratchpad entry exceeds ${SCRATCHPAD_MAX_CONTENT_BYTES} bytes (${sizeBytes} bytes).`,
              );
            }

            yield* sql`
              INSERT INTO thread_scratchpad_entries (
                scope_thread_id, entry_key, content, updated_by_thread_id, updated_at
              )
              VALUES (${scopeThreadId}, ${input.key}, ${nextContent}, ${actorThreadId}, ${now})
              ON CONFLICT (scope_thread_id, entry_key) DO UPDATE SET
                content = excluded.content,
                updated_by_thread_id = excluded.updated_by_thread_id,
                updated_at = excluded.updated_at
            `;

            return {
              scopeThreadId,
              key: input.key,
              updatedByThreadId: actorThreadId,
              updatedAt: now,
              sizeBytes,
            } satisfies ScratchpadWriteResult;
          }),
        )
        .pipe(
          Effect.catchTags({
            SqlError: () =>
              Effect.fail(failure("operation_failed", "Failed to save scratchpad entry.")),
          }),
        );
    },
  );

  const read: ScratchpadService["Service"]["read"] = Effect.fn("ScratchpadService.read")(
    function* (scope, input) {
      const { scopeThreadId } = yield* resolveScope(scope, input.threadId);
      const rows = yield* sql<ScratchpadRow>`
        SELECT scope_thread_id, entry_key, content, updated_by_thread_id, updated_at
        FROM thread_scratchpad_entries
        WHERE scope_thread_id = ${scopeThreadId}
        ORDER BY updated_at DESC
      `.pipe(
        NodeSqliteClient.readOnly,
        Effect.mapError(() => failure("operation_failed", "Failed to read scratchpad entries.")),
      );

      const entries: ReadonlyArray<ScratchpadEntry> = rows
        .filter((row) => {
          if (input.key !== undefined) return row.entry_key === input.key;
          if (input.prefix !== undefined) return row.entry_key.startsWith(input.prefix);
          return true;
        })
        .map((row) => ({
          key: row.entry_key as ScratchpadEntry["key"],
          content: row.content,
          updatedByThreadId: ThreadId.make(row.updated_by_thread_id),
          updatedAt: row.updated_at as IsoDateTime,
        }));

      return { scopeThreadId, entries } satisfies ScratchpadReadResult;
    },
  );

  return ScratchpadService.of({ write, read });
});

export const layer = Layer.effect(
  ScratchpadService,
  Effect.gen(function* () {
    return yield* make({ threads: yield* ThreadManagement.ThreadManagementService });
  }),
);
