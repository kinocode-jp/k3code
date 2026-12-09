import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Bot ごとに既定の永続ブラウザプロファイル（例：X/Twitter のアカウント別プロファイル）を紐づける。
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(bots)`;
  if (columns.some((column) => column.name === "browser_profile_id")) {
    return;
  }
  yield* sql`ALTER TABLE bots ADD COLUMN browser_profile_id TEXT`;
});
