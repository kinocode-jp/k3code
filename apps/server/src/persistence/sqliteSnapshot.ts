import * as NodeSqlite from "node:sqlite";
import * as NodeWorkerThreads from "node:worker_threads";

import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export class SqliteSnapshotError extends Schema.TaggedError<SqliteSnapshotError>()(
  "SqliteSnapshotError",
  { sourcePath: Schema.String, snapshotPath: Schema.String, cause: Schema.Defect() },
) {
  override get message() {
    return `Could not copy the database at ${this.sourcePath} to ${this.snapshotPath}.`;
  }
}

// auto_vacuum のない古いファイルは、VACUUM INTO で詰めて incremental を有効にし、サーバーが空きページを
// 返せるようにする。設定済みのファイルは詰める必要がないので、ページをそのまま写すバックアップにする
// （数 GB で 3 倍ほど速い）。バックアップを少しずつ進めると、ほかのプロセスが書き込むたびに最初から
// やり直しになるので、一度に全部写す。どちらも数 GB のコピーで全接続が止まらないよう、別スレッドで実行する。
const snapshotWorkerSource = `
const { workerData } = require("node:worker_threads");
const { closeSync, openSync } = require("node:fs");
const { DatabaseSync, backup } = require("node:sqlite");
const database = new DatabaseSync(workerData.sourcePath, { readOnly: true });
const copy = async () => {
  if (database.prepare("PRAGMA auto_vacuum").get().auto_vacuum !== 0) {
    // VACUUM INTO と違い、バックアップは既存のファイルを上書きするので、先に新しく作れるかを確かめる。
    closeSync(openSync(workerData.snapshotPath, "wx"));
    // 全ページを 1 回で写す。SQLite の -1 と同じ意味だが、新しい Node は負の rate を受け付けない。
    await backup(database, workerData.snapshotPath, { rate: 0x7fffffff });
    return;
  }
  database.exec("PRAGMA auto_vacuum = INCREMENTAL");
  database.prepare("VACUUM INTO ?").run(workerData.snapshotPath);
};
copy().then(
  () => database.close(),
  (error) => {
    database.close();
    throw error;
  },
);
`;

/**
 * 写し終えたときの `snapshotPath` のおよその大きさと、詰め直すか。写している途中のファイルの大きさと
 * 比べて進み具合にし、取り込む前の見積もりにも使う。
 */
export const estimateSqliteSnapshot = (sourcePath: string) => {
  const database = new NodeSqlite.DatabaseSync(sourcePath, { readOnly: true });
  try {
    const pragma = (name: string) =>
      Number(Object.values(database.prepare(`PRAGMA ${name}`).get() ?? {})[0] ?? 0);
    const compacts = pragma("auto_vacuum") === 0;
    const pages = pragma("page_count") - (compacts ? pragma("freelist_count") : 0);
    return { bytes: Math.max(0, pages) * pragma("page_size"), compacts };
  } finally {
    database.close();
  }
};

/** `sourcePath` を詰めたコピーを `snapshotPath` に書く。`snapshotPath` はまだ存在してはいけない。 */
export const snapshotSqliteDatabase = (sourcePath: string, snapshotPath: string) =>
  Effect.callback<void, SqliteSnapshotError>((resume) => {
    const fail = (cause: unknown) =>
      resume(Effect.fail(new SqliteSnapshotError({ sourcePath, snapshotPath, cause })));
    const worker = new NodeWorkerThreads.Worker(snapshotWorkerSource, {
      eval: true,
      workerData: { sourcePath, snapshotPath },
    });
    worker.once("error", fail);
    worker.once("exit", (code) =>
      code === 0 ? resume(Effect.void) : fail(`Snapshot worker exited with ${code}`),
    );
    // 中断はワーカーの終了まで待つので、呼び出し側は書きかけのファイルを消せる。
    return Effect.promise(() => worker.terminate());
  });
