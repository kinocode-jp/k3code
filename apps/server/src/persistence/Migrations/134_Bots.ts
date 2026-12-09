import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A bot is a thread tagged `bot:<id>`. This table holds what the tag cannot: which thread is the
// bot's home, and the settings a new conversation from it starts with.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bots (
      bot_id TEXT PRIMARY KEY,
      home_thread_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      name TEXT NOT NULL,
      purpose TEXT,
      enabled INTEGER NOT NULL,
      model_selection_json TEXT NOT NULL,
      runtime_mode TEXT NOT NULL,
      interaction_mode TEXT NOT NULL,
      created_by TEXT NOT NULL,
      creation_source TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  // The home thread is unique: one thread can be at most one bot's home.
  yield* sql`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_bots_home_thread
    ON bots(home_thread_id)
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_bots_project
    ON bots(project_id, created_at)
  `;
});
