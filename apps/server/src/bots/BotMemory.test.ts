import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  BOT_MEMORY_PATH,
  BOT_SOUL_PATH,
  BOT_USER_PATH,
  BotId,
  BotSkillName,
  BotTopicName,
  ProjectId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerConfig } from "../config.ts";
import * as Migrations from "../persistence/Migrations.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { BOT_FILE_MAX_BYTES, BotMemory, agentInstructions, layer } from "./BotMemory.ts";
import * as BotSkillService from "./BotSkillService.ts";

const botId = BotId.make("helper-ab12");

const memoryLayer = layer.pipe(
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "k3-bot-memory-" })),
  Layer.provideMerge(NodeServices.layer),
);

const skillLayer = BotSkillService.layer.pipe(Layer.provideMerge(memoryLayer));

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
  assert.include(text, "You are Helper, a self-improving bot that runs in K3 Code.");
  assert.include(text, `read ${BOT_SOUL_PATH}, ${BOT_USER_PATH}, and ${BOT_MEMORY_PATH}`);
  assert.include(text, "t3_bot_memory");
  assert.include(text, "t3_bot_skill");
  assert.include(text, "t3_bot_ask");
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
    // Claude Code loads imports, so its file pulls in the instructions, the soul, user, and memory.
    assert.strictEqual(
      yield* fs.readFileString(path.join(home, "CLAUDE.md")),
      `@AGENTS.md\n@${BOT_SOUL_PATH}\n@${BOT_USER_PATH}\n@${BOT_MEMORY_PATH}\n`,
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
    const initialMemoryCopies = (yield* fs.readDirectory(history)).filter((name) =>
      name.startsWith("MEMORY-"),
    );
    assert.lengthOf(initialMemoryCopies, 1);

    yield* memory.writeFile(botId, BOT_MEMORY_PATH, "- 2026-12-03 Ship on Fridays.\n");
    yield* memory.snapshotMemory(tags);
    const copies = (yield* fs.readDirectory(history))
      .filter((name) => name.startsWith("MEMORY-"))
      .toSorted();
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
    const afterNonBotCopies = (yield* fs.readDirectory(history)).filter((name) =>
      name.startsWith("MEMORY-"),
    );
    assert.lengthOf(afterNonBotCopies, 2);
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

it.effect("serializes concurrent memory appends, supports topics, and searches across files", () =>
  Effect.gen(function* () {
    yield* insertBot;
    const memory = yield* BotMemory;
    yield* memory.writeHome({ botId, name: "Helper", purpose: null });

    yield* Effect.all(
      [
        memory.appendLine(botId, BOT_MEMORY_PATH, "Fact Alpha"),
        memory.appendLine(botId, BOT_MEMORY_PATH, "Fact Beta"),
        memory.appendLine(botId, BOT_USER_PATH, "Prefers concise Japanese replies"),
      ],
      { concurrency: "unbounded" },
    );

    const mem = yield* memory.readFile(botId, BOT_MEMORY_PATH);
    assert.include(mem.contents, "Fact Alpha");
    assert.include(mem.contents, "Fact Beta");

    const replaced = yield* memory.replaceLine(
      botId,
      BOT_MEMORY_PATH,
      "Fact Alpha",
      "Fact Alpha v2",
    );
    assert.isTrue(replaced.replaced);
    assert.include((yield* memory.readFile(botId, BOT_MEMORY_PATH)).contents, "Fact Alpha v2");

    yield* memory.writeTopic(
      botId,
      BotTopicName.make("deploy"),
      "# Deploy\nAlways run smoke tests.\n",
    );
    assert.deepStrictEqual([...(yield* memory.listTopics(botId))], ["deploy"]);
    const matches = yield* memory.search(botId, "smoke tests");
    assert.lengthOf(matches, 1);
    assert.strictEqual(matches[0]?.file, "memory/deploy.md");
  }).pipe(Effect.provide(memoryLayer)),
);

it.effect("saves, versions, promotes, and syncs bot skills into provider directories", () =>
  Effect.gen(function* () {
    yield* insertBot;
    const memory = yield* BotMemory;
    const skills = yield* BotSkillService.BotSkillService;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* memory.writeHome({ botId, name: "Helper", purpose: null });

    const name = BotSkillName.make("release-check");
    yield* skills.saveSkill({
      botId,
      name,
      scope: "bot",
      contents: "# Release Check\n1. Verify build\n",
    });
    yield* skills.saveSkill({
      botId,
      name,
      scope: "bot",
      contents: "# Release Check\n1. Verify build\n2. Run smoke test\n",
    });

    const read = yield* skills.readSkill({ botId, name, scope: "bot" });
    assert.isTrue(read.exists);
    assert.include(read.contents, "name: release-check");
    assert.lengthOf(read.versions, 1);

    const agentsCopy = path.join(memory.homeDir(botId), ".agents", "skills", name, "SKILL.md");
    const claudeCopy = path.join(memory.homeDir(botId), ".claude", "skills", name, "SKILL.md");
    assert.isTrue(yield* fs.exists(agentsCopy));
    assert.isTrue(yield* fs.exists(claudeCopy));

    const promoted = yield* skills.promoteSkill({ botId, name });
    assert.strictEqual(promoted.skill.scope, "shared");
    const listed = yield* skills.listSkills(botId);
    assert.isTrue(listed.skills.some((entry) => entry.name === name && entry.scope === "shared"));
  }).pipe(Effect.provide(skillLayer)),
);

it.effect("copies soul, memory, topics, and skills when inheriting from another bot", () =>
  Effect.gen(function* () {
    yield* insertBot;
    const sql = yield* SqlClient.SqlClient;
    const memory = yield* BotMemory;
    const skills = yield* BotSkillService.BotSkillService;
    const childId = BotId.make("child-ef56");
    yield* sql`
      INSERT INTO bots (
        bot_id, home_thread_id, project_id, name, purpose, enabled,
        model_selection_json, runtime_mode, interaction_mode,
        created_by, creation_source, created_at, updated_at
      ) VALUES (
        ${childId}, 'thread:child', 'project:child', 'Apprentice', NULL, 1,
        '{}', 'approval-required', 'default', 'user', 'web',
        '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'
      )
    `;

    yield* memory.writeHome({ botId, name: "Mentor", purpose: "Guides deploys." });
    yield* memory.writeFile(botId, BOT_SOUL_PATH, "# Mentor Soul\nAlways double-check.\n");
    yield* memory.writeFile(botId, BOT_MEMORY_PATH, "- Learned CI quirk.\n");
    yield* memory.writeFile(botId, BOT_USER_PATH, "- Prefers Japanese.\n");
    yield* memory.writeTopic(botId, BotTopicName.make("ops"), "# Ops\nCheck health endpoint.\n");
    yield* skills.saveSkill({
      botId,
      name: BotSkillName.make("deploy-flow"),
      scope: "bot",
      contents: "# Deploy Flow\n1. Run smoke check\n",
    });

    yield* memory.writeHome({ botId: childId, name: "Apprentice", purpose: null });
    yield* memory.copyFromBot({
      sourceBotId: botId,
      targetBotId: childId,
      includeSoul: true,
      includeMemory: true,
    });
    yield* skills.copyBotSkills({ sourceBotId: botId, targetBotId: childId });

    assert.include((yield* memory.readFile(childId, BOT_SOUL_PATH)).contents, "Mentor Soul");
    assert.include((yield* memory.readFile(childId, BOT_MEMORY_PATH)).contents, "Learned CI quirk");
    assert.include((yield* memory.readFile(childId, BOT_USER_PATH)).contents, "Prefers Japanese");
    assert.deepStrictEqual([...(yield* memory.listTopics(childId))], ["ops"]);
    const copiedSkill = yield* skills.readSkill({
      botId: childId,
      name: BotSkillName.make("deploy-flow"),
      scope: "bot",
    });
    assert.isTrue(copiedSkill.exists);
    assert.include(copiedSkill.contents, "Run smoke check");
  }).pipe(Effect.provide(skillLayer)),
);
