import { RENAMED_PROVIDER_SLUG } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

const COLUMNS = {
  provider_session_runtime: ["provider_name", "adapter_key", "provider_instance_id"],
  orchestration_v2_projection_threads: ["default_provider", "provider_instance_id"],
  orchestration_v2_projection_runs: ["provider", "provider_instance_id"],
  orchestration_v2_projection_run_attempts: ["provider", "provider_instance_id"],
  orchestration_v2_projection_provider_sessions: ["provider", "driver", "provider_instance_id"],
  orchestration_v2_projection_provider_threads: ["provider", "driver", "provider_instance_id"],
  orchestration_v2_projection_subagents: ["provider", "driver", "provider_instance_id"],
  orchestration_v2_projection_context_transfers: [
    "source_provider",
    "target_provider",
    "source_provider_instance_id",
    "target_provider_instance_id",
  ],
} as const;

/**
 * SQL が直接比べる値だけを新しい名前にする。履歴と本文の JSON は読むときに読み替えるため、
 * 10 GB を超えることもある表の全行は書き換えない。
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { from, to } = RENAMED_PROVIDER_SLUG;
  for (const table of [
    "orchestration_v2_projection_threads",
    "orchestration_v2_projection_runs",
  ] as const) {
    yield* sql`
      UPDATE ${sql(table)}
      SET payload_json = json_set(payload_json, '$.modelSelection.instanceId', ${to})
      WHERE provider_instance_id = ${from}
        AND json_valid(payload_json)
        AND json_extract(payload_json, '$.modelSelection.instanceId') = ${from}
    `;
  }
  for (const [table, columns] of Object.entries(COLUMNS)) {
    yield* sql`
      UPDATE ${sql(table)}
      SET ${sql.csv(
        columns.map(
          (column) =>
            sql`${sql(column)} = CASE ${sql(column)} WHEN ${from} THEN ${to} ELSE ${sql(column)} END`,
        ),
      )}
      WHERE ${sql.or(columns.map((column) => sql`${sql(column)} = ${from}`))}
    `;
  }
});
