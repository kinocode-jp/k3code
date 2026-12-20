import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import { BotError, BotId, ProjectId, ThreadId } from "@t3tools/contracts";
import { k3GuideBotSoul } from "@t3tools/shared/k3GuideBot";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";

import * as Migrations from "../persistence/Migrations.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as BotService from "./BotService.ts";

const projectId = ProjectId.make("project:test");
const home = ThreadId.make("thread:home");
const modelSelection = { instanceId: "codex", model: "gpt-5" } as never;

interface TagChange {
  readonly threadId: string;
  readonly tag: string;
  readonly tagged: boolean;
}

type Shells = ReadonlyMap<string, { readonly title: string; readonly deleted?: boolean }>;

type Dependencies = Parameters<typeof BotService.make>[0];
const threadManagement = (
  shells: Shells,
  changes: Ref.Ref<ReadonlyArray<TagChange>>,
  failTag: boolean,
): Dependencies["threads"] => ({
  getThreadShell: (threadId: ThreadId) => {
    const shell = shells.get(String(threadId));
    return Effect.succeed(
      shell === undefined
        ? null
        : ({
            id: threadId,
            projectId,
            title: shell.title,
            modelSelection,
            runtimeMode: "ask",
            interactionMode: "default",
            deletedAt: shell.deleted === true ? "2026-12-01T00:00:00.000Z" : null,
          } as never),
    );
  },
  dispatch: (command: { readonly type: string }) => {
    if (command.type !== "thread.tag.set") {
      return Effect.succeed({ sequence: 1 } as never);
    }
    if (failTag) return Effect.fail(new Error("tag failed") as never);
    const { threadId, tag, tagged } = command as unknown as TagChange;
    return Ref.update(changes, (rows) => [...rows, { threadId, tag, tagged }]).pipe(
      Effect.as({ sequence: 1 } as never),
    );
  },
});

/** Look around tasks the service was asked to delete. */
const deletedTaskIds: string[] = [];
const scheduledTasks: Dependencies["scheduledTasks"] = {
  delete: (input: { readonly id: string }) =>
    Effect.sync(() => {
      deletedTaskIds.push(String(input.id));
      return { id: input.id } as never;
    }),
};

const botLayer = (
  threads: Dependencies["threads"],
  memory: Partial<Dependencies["memory"]> = {},
  projects: Partial<Dependencies["projects"]> = {},
) =>
  Layer.effect(
    BotService.BotService,
    BotService.make({
      threads,
      scheduledTasks,
      memory: {
        homeDir: (id) => `/state/bots/${id}`,
        writeHome: () => Effect.void,
        claimHome: () => Effect.void,
        removeHome: () => Effect.void,
        ...memory,
      },
      projects: {
        getById: () => Effect.succeedNone,
        create: () => Effect.die("想定外のプロジェクト作成"),
        update: () => Effect.die("想定外のプロジェクト更新"),
        delete: () => Effect.die("想定外のプロジェクト削除"),
        ...projects,
      },
    }),
  ).pipe(Layer.provide(NodeCrypto.layer));

const withBots = <A, E, R = never>(
  input: { readonly shells: Shells; readonly failTag?: boolean },
  body: (
    bot: BotService.BotService["Service"],
    changes: Ref.Ref<ReadonlyArray<TagChange>>,
  ) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const changes = yield* Ref.make<ReadonlyArray<TagChange>>([]);
    return yield* Effect.gen(function* () {
      yield* Migrations.runMigrations();
      const bot = yield* BotService.BotService;
      return yield* body(bot, changes);
    }).pipe(
      Effect.provide(botLayer(threadManagement(input.shells, changes, input.failTag ?? false))),
    );
  }).pipe(Effect.provide(SqlitePersistence.layerMemory));

it.effect("tags the home thread when it first saves a bot", () =>
  withBots({ shells: new Map([["thread:home", { title: "Orca" }]]) }, (bot, changes) =>
    Effect.gen(function* () {
      const saved = yield* bot.upsert({
        id: BotId.make("orca"),
        homeThreadId: home,
        name: "Orca",
        enabled: true,
      });
      assert.equal(saved.bot.name, "Orca");
      assert.equal(String(saved.bot.homeThreadId), "thread:home");
      assert.deepEqual(yield* Ref.get(changes), [
        { threadId: "thread:home", tag: "bot:orca", tagged: true },
      ]);
      assert.deepEqual(yield* bot.list(), { bots: [saved.bot] });
    }),
  ),
);

it.effect("refuses to save a bot whose home another bot already claims", () =>
  withBots({ shells: new Map([["thread:home", { title: "Orca" }]]) }, (bot) =>
    Effect.gen(function* () {
      yield* bot.upsert({ id: BotId.make("orca"), homeThreadId: home, enabled: true });
      const failure = yield* bot
        .upsert({ id: BotId.make("second"), homeThreadId: home, enabled: true })
        .pipe(Effect.flip);
      assert.include(failure.message, "already another bot");
    }),
  ),
);

it.effect("a save for a deleted thread is refused", () =>
  withBots({ shells: new Map([["thread:home", { title: "Orca", deleted: true }]]) }, (bot) =>
    Effect.gen(function* () {
      const failure = yield* bot
        .upsert({ id: BotId.make("orca"), homeThreadId: home, enabled: true })
        .pipe(Effect.flip);
      assert.include(failure.message, "no longer exists");
    }),
  ),
);

it.effect("deleting a bot removes the record and untags the thread", () =>
  withBots({ shells: new Map([["thread:home", { title: "Orca" }]]) }, (bot, changes) =>
    Effect.gen(function* () {
      yield* bot.upsert({ id: BotId.make("orca"), homeThreadId: home, enabled: true });
      deletedTaskIds.length = 0;
      const result = yield* bot.delete({ id: BotId.make("orca") });
      assert.equal(result.deleted, true);
      assert.deepEqual(yield* bot.list(), { bots: [] });
      // Its look around and reflection tasks go with it: nothing else would stop them.
      assert.deepEqual(deletedTaskIds, ["bot-look-around-orca", "bot-reflect-orca"]);
      assert.deepEqual(yield* Ref.get(changes), [
        { threadId: "thread:home", tag: "bot:orca", tagged: true },
        { threadId: "thread:home", tag: "bot:orca", tagged: false },
      ]);
    }),
  ),
);

it.effect("a failed tag leaves no record behind", () =>
  withBots({ shells: new Map([["thread:home", { title: "Orca" }]]), failTag: true }, (bot) =>
    Effect.gen(function* () {
      const failure = yield* bot
        .upsert({ id: BotId.make("orca"), homeThreadId: home, enabled: true })
        .pipe(Effect.flip);
      assert.include(failure.message, "Could not tag");
      assert.deepEqual(yield* bot.list(), { bots: [] });
    }),
  ),
);

it.effect("a save that only renames keeps the bot's own model and permissions", () =>
  withBots({ shells: new Map([["thread:home", { title: "Orca" }]]) }, (bot) =>
    Effect.gen(function* () {
      const picked = { instanceId: "claude", model: "opus" } as never;
      yield* bot.upsert({
        id: BotId.make("orca"),
        homeThreadId: home,
        enabled: true,
        modelSelection: picked,
        runtimeMode: "approval-required",
      });
      const renamed = yield* bot.upsert({ id: BotId.make("orca"), name: "Orca 2", enabled: true });
      assert.equal(renamed.bot.name, "Orca 2");
      assert.deepEqual(renamed.bot.modelSelection, picked);
      assert.equal(renamed.bot.runtimeMode, "approval-required");

      const loosened = yield* bot.upsert({
        id: BotId.make("orca"),
        enabled: true,
        runtimeMode: "full-access",
      });
      assert.equal(loosened.bot.runtimeMode, "full-access");
    }),
  ),
);

it.effect("名前と説明を変更した旧ガイドを初回の読み込みで復元する", () =>
  Effect.gen(function* () {
    yield* Migrations.runMigrations();
    const changes = yield* Ref.make<ReadonlyArray<TagChange>>([]);
    const threads = threadManagement(new Map([[String(home), { title: "相談" }]]), changes, false);
    let reads = 0;
    let unavailable = true;
    const layer = botLayer(threads, {
      readFile: () =>
        unavailable
          ? Effect.fail(new BotError({ message: "読み取り失敗" }))
          : Effect.sync(() => {
              reads++;
              return {
                contents: k3GuideBotSoul({ locale: "ja" }),
                exists: true,
                location: "SOUL.md",
                versions: [],
              };
            }),
    });
    yield* Effect.gen(function* () {
      const bot = yield* BotService.BotService;
      const sql = yield* SqlClient.SqlClient;
      const id = BotId.make("k3-abc123");
      yield* bot.upsert({
        id,
        homeThreadId: home,
        name: "相談",
        purpose: "変更済み",
        enabled: true,
      });
      yield* sql`UPDATE bots SET setup_guide = NULL WHERE bot_id = ${id}`;
      const setup = () =>
        bot.create({
          setupGuide: true,
          name: "K3",
          modelSelection,
          runtimeMode: "approval-required",
          folders: [],
        });
      const failure = yield* Effect.flip(setup());
      assert.equal(failure.botId, id);
      unavailable = false;
      assert.equal((yield* setup()).bot.id, id);
      assert.equal((yield* bot.list()).bots[0]?.setupGuide, true);
      assert.equal((yield* bot.getById(id))?.setupGuide, true);
      assert.equal(reads, 1);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("設定用Botの同時作成は同じプロジェクトとホームスレッドを返す", () =>
  Effect.gen(function* () {
    const changes = yield* Ref.make<ReadonlyArray<TagChange>>([]);
    const calls = yield* Ref.make<ReadonlyArray<Record<string, unknown>>>([]);
    const created = yield* Ref.make<ReadonlyArray<Record<string, unknown>>>([]);
    const shells = yield* Ref.make<ReadonlyMap<string, string>>(new Map());

    const threads: Dependencies["threads"] = {
      getThreadShell: (threadId: ThreadId) =>
        Ref.get(shells).pipe(
          Effect.map((known) => {
            const project = known.get(String(threadId));
            return project === undefined
              ? null
              : ({
                  id: threadId,
                  projectId: project,
                  title: "Releases",
                  modelSelection,
                  runtimeMode: "approval-required",
                  interactionMode: "default",
                  deletedAt: null,
                } as never);
          }),
        ),
      dispatch: (command: Record<string, unknown>) =>
        Effect.gen(function* () {
          if (command.type === "thread.create") {
            yield* Ref.update(created, (rows) => [...rows, command]);
            yield* Ref.update(shells, (known) =>
              new Map(known).set(String(command.threadId), String(command.projectId)),
            );
          } else {
            const { threadId, tag, tagged } = command as unknown as TagChange;
            yield* Ref.update(changes, (rows) => [...rows, { threadId, tag, tagged }]);
          }
          return { sequence: 1 } as never;
        }),
    };
    const layer = botLayer(
      threads,
      {},
      {
        create: (input) =>
          Ref.update(calls, (rows) => [...rows, input as never]).pipe(Effect.as({} as never)),
      },
    );

    yield* Effect.gen(function* () {
      yield* Migrations.runMigrations();
      const bot = yield* BotService.BotService;
      const createGuide = () =>
        bot.create({
          setupGuide: true,
          name: "Releases",
          purpose: "Watches releases.",
          modelSelection,
          runtimeMode: "approval-required",
          folders: [{ path: "/work/app", name: "app" }],
        });

      const [{ bot: saved }, second] = yield* Effect.all([createGuide(), createGuide()], {
        concurrency: 2,
      });
      assert.equal(second.bot.id, saved.id);
      assert.equal((yield* Ref.get(calls)).length, 1);
      assert.equal((yield* Ref.get(created)).length, 1);
      assert.match(saved.id, /^releases-[0-9a-f]{6}$/);
      assert.equal(saved.purpose, "Watches releases.");
      assert.equal(saved.setupGuide, true);
      assert.equal(saved.runtimeMode, "approval-required");

      const [project] = yield* Ref.get(calls);
      assert.equal(project?.workspaceRoot, `/state/bots/${saved.id}`);
      assert.equal(project?.createWorkspaceRootIfMissing, true);
      assert.deepEqual(project?.trackedFolders, [{ path: "/work/app", name: "app" }]);
      assert.equal(String(saved.projectId), String(project?.projectId));

      const [thread] = yield* Ref.get(created);
      assert.equal(String(thread?.projectId), String(saved.projectId));
      assert.equal(thread?.worktreePath, null);
      assert.deepEqual(yield* Ref.get(changes), [
        { threadId: String(saved.homeThreadId), tag: `bot:${saved.id}`, tagged: true },
      ]);
      const edited = yield* bot.upsert({
        id: saved.id,
        name: "相談",
        purpose: "新しい説明",
        enabled: true,
      });
      assert.equal(edited.bot.setupGuide, true);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("a bot that fails to come to be leaves no home folder and no record", () =>
  Effect.gen(function* () {
    const removed = yield* Ref.make<ReadonlyArray<string>>([]);
    const layer = botLayer(
      threadManagement(new Map(), yield* Ref.make<ReadonlyArray<TagChange>>([]), false),
      { removeHome: (id) => Ref.update(removed, (rows) => [...rows, String(id)]) },
      {
        create: () => Effect.fail(new Error("the folder is not usable") as never),
      },
    );

    yield* Effect.gen(function* () {
      yield* Migrations.runMigrations();
      const bot = yield* BotService.BotService;
      const failure = yield* Effect.flip(
        bot.create({
          name: "Releases",
          modelSelection,
          runtimeMode: "approval-required",
          folders: [{ path: "/work/missing", name: "missing" }],
        }),
      );
      assert.equal(failure._tag, "BotError");
      assert.deepEqual(yield* bot.list(), { bots: [] });
      const folders = yield* Ref.get(removed);
      assert.lengthOf(folders, 1);
      assert.match(folders[0]!, /^releases-[0-9a-f]{6}$/);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("a bot whose home folder is already taken leaves that folder alone", () =>
  Effect.gen(function* () {
    const touched = yield* Ref.make<ReadonlyArray<string>>([]);
    const record = (what: string) => Ref.update(touched, (rows) => [...rows, what]);
    const layer = botLayer(
      threadManagement(new Map(), yield* Ref.make<ReadonlyArray<TagChange>>([]), false),
      {
        claimHome: (botId) =>
          Effect.fail(new BotError({ message: "Could not make the bot's home folder.", botId })),
        writeHome: () => record("writeHome"),
        removeHome: () => record("removeHome"),
      },
      {
        create: () => record("createProject").pipe(Effect.as({} as never)),
      },
    );

    yield* Effect.gen(function* () {
      yield* Migrations.runMigrations();
      const bot = yield* BotService.BotService;
      const failure = yield* Effect.flip(
        bot.create({
          name: "Releases",
          modelSelection,
          runtimeMode: "approval-required",
          folders: [{ path: "/work/app", name: "app" }],
        }),
      );
      assert.equal(failure._tag, "BotError");
      assert.deepEqual(yield* Ref.get(touched), []);
      assert.deepEqual(yield* bot.list(), { bots: [] });
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("persists, updates, clears, and resolves a bot's browserProfileId", () =>
  withBots({ shells: new Map([["thread:home", { title: "X Official" }]]) }, (bot) =>
    Effect.gen(function* () {
      const created = yield* bot.upsert({
        id: BotId.make("x-official"),
        homeThreadId: home,
        name: "X Official",
        enabled: true,
        browserProfileId: "profile-x-main" as never,
      });
      assert.equal(created.bot.browserProfileId, "profile-x-main");
      assert.equal(yield* bot.resolveBrowserProfileForThread(home), "profile-x-main");

      // Omitting browserProfileId preserves the stored value.
      const renamed = yield* bot.upsert({
        id: BotId.make("x-official"),
        name: "X Official Bot",
        enabled: true,
      });
      assert.equal(renamed.bot.browserProfileId, "profile-x-main");

      // Passing null clears the pinned profile (multi-account mode).
      const cleared = yield* bot.upsert({
        id: BotId.make("x-official"),
        enabled: true,
        browserProfileId: null,
      });
      assert.isUndefined(cleared.bot.browserProfileId);
      assert.isNull(yield* bot.resolveBrowserProfileForThread(home));
    }),
  ),
);

it.effect("rejects pinning the incognito browser profile to a bot", () =>
  withBots({ shells: new Map([["thread:home", { title: "X Official" }]]) }, (bot) =>
    Effect.gen(function* () {
      const failure = yield* Effect.flip(
        bot.upsert({
          id: BotId.make("x-official"),
          homeThreadId: home,
          name: "X Official",
          enabled: true,
          browserProfileId: "incognito" as never,
        }),
      );
      assert.equal(failure._tag, "BotError");
      assert.include(failure.message, "incognito");
    }),
  ),
);

it.effect("resolves thread browser profiles without leaking across bots in the same project", () =>
  withBots(
    {
      shells: new Map([
        ["thread:bot-a-home", { title: "Bot A" }],
        ["thread:bot-b-home", { title: "Bot B" }],
      ]),
    },
    (bot) =>
      Effect.gen(function* () {
        const botAHome = ThreadId.make("thread:bot-a-home");
        const botBHome = ThreadId.make("thread:bot-b-home");
        const botAChild = ThreadId.make("thread:bot-a-child");
        const botBChild = ThreadId.make("thread:bot-b-child");
        const plainThread = ThreadId.make("thread:plain");

        yield* bot.upsert({
          id: BotId.make("bot-a"),
          homeThreadId: botAHome,
          name: "Bot A",
          enabled: true,
          browserProfileId: "profile-a" as never,
        });
        yield* bot.upsert({
          id: BotId.make("bot-b"),
          homeThreadId: botBHome,
          name: "Bot B",
          enabled: true,
        });

        const sql = yield* SqlClient.SqlClient;
        const insertThread = (id: ThreadId, payloadJson: string) => sql`
          INSERT INTO orchestration_v2_projection_threads (
            thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
            active_provider_thread_id, created_at, updated_at, archived_at, deleted_at, payload_json
          ) VALUES (
            ${id}, ${projectId}, 'Thread', 'codex', 'ask', 'default',
            NULL, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', NULL, NULL, ${payloadJson}
          )
        `;
        yield* insertThread(botAChild, JSON.stringify({ tags: ["bot:bot-a"] }));
        yield* insertThread(botBChild, JSON.stringify({ tags: ["bot:bot-b"] }));
        yield* insertThread(plainThread, JSON.stringify({ tags: [] }));

        assert.equal(yield* bot.resolveBrowserProfileForThread(botAHome), "profile-a");
        // Unpinned Bot B must never inherit Bot A's profile even though both share projectId.
        assert.isNull(yield* bot.resolveBrowserProfileForThread(botBHome));
        assert.equal(yield* bot.resolveBrowserProfileForThread(botAChild), "profile-a");
        assert.isNull(yield* bot.resolveBrowserProfileForThread(botBChild));
        assert.isNull(yield* bot.resolveBrowserProfileForThread(plainThread));
      }),
  ),
);
