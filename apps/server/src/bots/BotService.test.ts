import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Scheduler from "../scheduling/Scheduler.ts";
import { assert, it } from "@effect/vitest";
import { BotId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

import * as Migrations from "../persistence/Migrations.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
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

/** A thread-management stand-in: it answers shells and records the tag commands it is sent. */
const threadManagement = (
  shells: Shells,
  changes: Ref.Ref<ReadonlyArray<TagChange>>,
  failTag: boolean,
) =>
  Layer.mock(ThreadManagementService.ThreadManagementService)({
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
      return Ref.update(changes, (rows) => [...rows, command as unknown as TagChange]).pipe(
        Effect.as({ sequence: 1 } as never),
      );
    },
  });

const botLayer = (
  shells: Shells,
  changes: Ref.Ref<ReadonlyArray<TagChange>>,
  failTag = false,
) =>
  BotService.layer.pipe(
    Layer.provide(
      Layer.mergeAll(threadManagement(shells, changes, failTag), Scheduler.layer, NodeCrypto.layer),
    ),
  );

/**
 * Runs the body against a migrated in-memory database. The tag-change ref is made first so the
 * mock records into the same one the assertions read.
 */
const withBots = <A, E>(
  input: { readonly shells: Shells; readonly failTag?: boolean },
  body: (
    bot: BotService.BotService["Service"],
    changes: Ref.Ref<ReadonlyArray<TagChange>>,
  ) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const changes = yield* Ref.make<ReadonlyArray<TagChange>>([]);
    return yield* Effect.gen(function* () {
      yield* Migrations.runMigrations();
      const bot = yield* BotService.BotService;
      return yield* body(bot, changes);
    }).pipe(Effect.provide(botLayer(input.shells, changes, input.failTag)));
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
      const result = yield* bot.delete({ id: BotId.make("orca") });
      assert.equal(result.deleted, true);
      assert.deepEqual(yield* bot.list(), { bots: [] });
      assert.deepEqual(yield* Ref.get(changes), [
        { threadId: "thread:home", tag: "bot:orca", tagged: true },
        { threadId: "thread:home", tag: "bot:orca", tagged: false },
      ]);
    }),
  ),
);

it.effect("a failed tag leaves no record behind", () =>
  withBots(
    { shells: new Map([["thread:home", { title: "Orca" }]]), failTag: true },
    (bot) =>
      Effect.gen(function* () {
        const failure = yield* bot
          .upsert({ id: BotId.make("orca"), homeThreadId: home, enabled: true })
          .pipe(Effect.flip);
        assert.include(failure.message, "Could not tag");
        assert.deepEqual(yield* bot.list(), { bots: [] });
      }),
  ),
);
