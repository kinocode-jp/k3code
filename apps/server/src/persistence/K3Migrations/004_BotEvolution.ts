import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Bot の連携ポリシー（他ボットからの呼び出し許可）と共有スキル購読設定を追加する。
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(bots)`;
  const names = new Set(columns.map((column) => column.name));
  if (!names.has("collaboration_policy")) {
    yield* sql`ALTER TABLE bots ADD COLUMN collaboration_policy TEXT NOT NULL DEFAULT 'all'`;
  }
  if (!names.has("allowed_caller_bot_ids_json")) {
    yield* sql`ALTER TABLE bots ADD COLUMN allowed_caller_bot_ids_json TEXT NOT NULL DEFAULT '[]'`;
  }
  if (!names.has("shared_skills_enabled")) {
    yield* sql`ALTER TABLE bots ADD COLUMN shared_skills_enabled INTEGER NOT NULL DEFAULT 1`;
  }
});
