import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { BOT_MEMORY_PATH, BOT_SOUL_PATH, BotId, ProjectId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerConfig } from "../config.ts";
import * as Migrations from "../persistence/Migrations.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { BOT_FILE_MAX_BYTES, BotMemory, agentInstructions, layer } from "./BotMemory.ts";

const botId = BotId.make("helper-ab12");

const memoryLayer = layer.pipe(
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "k3-bot-memory-" })),
  Layer.provideMerge(NodeServices.layer),
);

const insertBot = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* Migrations.runMigrations();
  yield* sql`
    INSERT INTO bots (
      bot_id, home_thread_id, project_id, name, purpose, enabled,
      model_selection_json, runtime_mode, interaction_mode,
      created_by, creation_source, created_at, updated_at
    ) VALUES (
      ${botId}, 'thread:home', 'project:test', 'Helper', 'Watches releases.', 1,
      '{}', 'approval-required', 'default', 'user', 'web',
      '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'
    )
  `;
});

it("tells an agent who it is and to read its own files first", () => {
  const text = agentInstructions("Helper");
  assert.include(text, "You are Helper, a bot that runs in K3 Code.");
  assert.include(text, `read ${BOT_SOUL_PATH} and ${BOT_MEMORY_PATH}`);
  assert.include(text, "Never store secrets.");
  assert.notInclude(text, "default persistent browser profile");
});

it("includes persistent browser profile guidance when pinned to a bot", () => {
  const text = agentInstructions("X Official Bot", "x-official");
  assert.include(text, "Your default persistent browser profile is `x-official`.");
  assert.include(text, "open: false");
});

it.effect("writes the files an agent loads, and never overwrites what the bot wrote", () =>
  Effect.gen(function* () {
    yield* insertBot;
    const memory = yield* BotMemory;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const home = memory.homeDir(botId);

    const before = yield* memory.readFile(botId, BOT_SOUL_PATH);
    assert.isFalse(before.exists);
    assert.strictEqual(before.location, path.join(home, BOT_SOUL_PATH));

    yield* memory.writeHome({ botId, name: "Helper", purpose: "Watches releases." });
    assert.include(yield* fs.readFileString(path.join(home, "AGENTS.md")), "You are Helper");
    // Claude Code loads imports, so its file pulls in the instructions, the soul and the memory.
    assert.strictEqual(
      yield* fs.readFileString(path.join(home, "CLAUDE.md")),
      `@AGENTS.md\n@${BOT_SOUL_PATH}\n@${BOT_MEMORY_PATH}\n`,
    );
    assert.isTrue(yield* fs.exists(path.join(home, "memory")));
    assert.include((yield* memory.readFile(botId, BOT_SOUL_PATH)).contents, "Watches releases.");

    yield* memory.writeFile(botId, BOT_MEMORY_PATH, "- 2026-12-03 Ship on Fridays.\n");
    yield* memory.writeFile(botId, BOT_SOUL_PATH, "# Helper\nMine now.\n");
    yield* memory.writeHome({ botId, name: "Helper 2", purpose: null });
    assert.include(yield* fs.readFileString(path.join(home, "AGENTS.md")), "You are Helper 2");
    assert.strictEqual(
      (yield* memory.readFile(botId, BOT_MEMORY_PATH)).contents,
      "- 2026-12-03 Ship on Fridays.\n",
    );
    assert.strictEqual(
      (yield* memory.readFile(botId, BOT_SOUL_PATH)).contents,
      "# Helper\nMine now.\n",
    );

    const stranger = yield* memory
      .writeFile(BotId.make("nobody"), BOT_MEMORY_PATH, "x")
      .pipe(Effect.flip);
    assert.strictEqual(stranger.message, "That bot no longer exists.");
    assert.isFalse(yield* fs.exists(memory.homeDir(BotId.make("nobody"))));
  }).pipe(Effect.provide(memoryLayer)),
);

it.effect("starts a bot from a template's soul, and keeps a copy of its memory before a turn", () =>
  Effect.gen(function* () {
    yield* insertBot;
    const memory = yield* BotMemory;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const history = path.join(memory.homeDir(botId), "memory", ".history");
    // The first call names the bot by its project, the way an untagged thread in it would.
    const byProject = { projectId: ProjectId.make("project:test") };
    const tags = { projectId: ProjectId.make("project:elsewhere"), tags: [`bot:${botId}`] };

    yield* memory.writeHome({
      botId,
      name: "Helper",
      purpose: null,
      soul: "# Helper\nFrom a template.\n",
    });
    assert.strictEqual(
      (yield* memory.readFile(botId, BOT_SOUL_PATH)).contents,
      "# Helper\nFrom a template.\n",
    );

    yield* memory.snapshotMemory(byProject);
    yield* memory.snapshotMemory(tags);
    assert.lengthOf(yield* fs.readDirectory(history), 1);

    yield* memory.writeFile(botId, BOT_MEMORY_PATH, "- 2026-12-03 Ship on Fridays.\n");
    yield* memory.snapshotMemory(tags);
    const copies = (yield* fs.readDirectory(history)).toSorted();
    assert.lengthOf(copies, 2);
    assert.strictEqual(
      yield* fs.readFileString(path.join(history, copies[1]!)),
      "- 2026-12-03 Ship on Fridays.\n",
    );

    // The editor lists the copies newest first, and can read one back.
    const now = yield* memory.readFile(botId, BOT_MEMORY_PATH);
    assert.deepStrictEqual([...now.versions], copies.toReversed());
    const first = yield* memory.readFile(botId, BOT_MEMORY_PATH, now.versions.at(-1));
    assert.notInclude(first.contents, "Ship on Fridays.");
    assert.deepStrictEqual([...(yield* memory.readFile(botId, BOT_SOUL_PATH)).versions], []);

    // A thread that is not a bot's leaves nothing behind.
    yield* memory.snapshotMemory({
      projectId: ProjectId.make("project:elsewhere"),
      tags: ["other"],
    });
    yield* memory.snapshotMemory({ projectId: ProjectId.make("project:elsewhere") });
    assert.lengthOf(yield* fs.readDirectory(history), 2);
  }).pipe(Effect.provide(memoryLayer)),
);

it.effect("keeps the text an owner's own save replaces, so the editor can bring it back", () =>
  Effect.gen(function* () {
    yield* insertBot;
    const memory = yield* BotMemory;
    yield* memory.writeHome({ botId, name: "Helper", purpose: null });

    yield* memory.writeFile(botId, BOT_MEMORY_PATH, "- First.\n");
    yield* memory.writeFile(botId, BOT_MEMORY_PATH, "- Second.\n");
    // A save that changes nothing adds no copy.
    yield* memory.writeFile(botId, BOT_MEMORY_PATH, "- Second.\n");

    const now = yield* memory.readFile(botId, BOT_MEMORY_PATH);
    assert.strictEqual(now.contents, "- Second.\n");
    // Newest first: what the second save replaced, then the seed the first one replaced.
    assert.lengthOf(now.versions, 2);
    assert.strictEqual(
      (yield* memory.readFile(botId, BOT_MEMORY_PATH, now.versions[0])).contents,
      "- First.\n",
    );
    // The soul keeps no copies.
    yield* memory.writeFile(botId, BOT_SOUL_PATH, "# One\n");
    yield* memory.writeFile(botId, BOT_SOUL_PATH, "# Two\n");
    assert.deepStrictEqual([...(yield* memory.readFile(botId, BOT_SOUL_PATH)).versions], []);
  }).pipe(Effect.provide(memoryLayer)),
);

it.effect("refuses a file larger than the editor's limit", () =>
  Effect.gen(function* () {
    const memory = yield* BotMemory;
    const result = yield* memory
      .writeFile(botId, BOT_MEMORY_PATH, "x".repeat(BOT_FILE_MAX_BYTES + 1))
      .pipe(Effect.flip);
    assert.strictEqual(result.message, "That file is too large to save.");
  }).pipe(Effect.provide(memoryLayer)),
);

it.effect("claims a new bot's home only when nothing is there yet", () =>
  Effect.gen(function* () {
    const memory = yield* BotMemory;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const fresh = BotId.make("fresh-cd34");

    yield* memory.claimHome(fresh);
    yield* memory.writeHome({ botId: fresh, name: "Fresh", purpose: null });
    const taken = yield* memory.claimHome(fresh).pipe(Effect.flip);
    assert.strictEqual(taken.message, "Could not make the bot's home folder.");
    assert.isTrue(yield* fs.exists(path.join(memory.homeDir(fresh), BOT_MEMORY_PATH)));
  }).pipe(Effect.provide(memoryLayer)),
);
