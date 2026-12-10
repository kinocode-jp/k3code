import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE IF NOT EXISTS thread_scratchpad_entries (
      scope_thread_id TEXT NOT NULL,
      entry_key TEXT NOT NULL,
      content TEXT NOT NULL,
      updated_by_thread_id TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (scope_thread_id, entry_key)
    )
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_thread_scratchpad_updated
    ON thread_scratchpad_entries(scope_thread_id, updated_at)
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS thread_spend_extensions (
      thread_id TEXT PRIMARY KEY,
      extra_usd REAL NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
});
