import { isLegacyGuideId, isSetupGuide } from "@t3tools/shared/k3GuideBot";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(bots)`;
  if (columns.some((column) => column.name === "setup_guide")) return;
  yield* sql`ALTER TABLE bots ADD COLUMN setup_guide INTEGER DEFAULT 0`;
  const bots = yield* sql<{
    id: string;
    name: string;
    purpose: string | null;
  }>`SELECT bot_id AS id, name, purpose FROM bots`;
  for (const bot of bots) {
    if (isSetupGuide({ ...bot, purpose: bot.purpose ?? undefined })) {
      yield* sql`UPDATE bots SET setup_guide = 1 WHERE bot_id = ${bot.id}`;
    } else if (isLegacyGuideId(bot.id)) {
      // 名前と説明が編集済みの場合は BotService で元の SOUL.md を確認する。
      yield* sql`UPDATE bots SET setup_guide = NULL WHERE bot_id = ${bot.id}`;
    }
  }
});
