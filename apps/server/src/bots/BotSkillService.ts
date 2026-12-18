import {
  BotError,
  type BotId,
  type BotSkillDeleteInput,
  type BotSkillDeleteResult,
  type BotSkillListResult,
  BotSkillName,
  type BotSkillPromoteInput,
  type BotSkillPromoteResult,
  type BotSkillReadInput,
  type BotSkillReadResult,
  type BotSkillSaveInput,
  type BotSkillSaveResult,
  type BotSkillScope,
  type BotSkillSummary,
  BotSkillVersion,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerConfig } from "../config.ts";
import { BotMemory } from "./BotMemory.ts";

export const BOT_SKILL_MAX_BYTES = 64 * 1024;
const SKILL_FILENAME = "SKILL.md";
const SKILLS_DIR = "skills";
const SHARED_SKILLS_DIR = "bot-skills";
const HISTORY_DIR = ".history";
const HISTORY_MAX_COPIES = 20;
const MANAGED_MARKER = ".k3-managed-skills.json";

const isSkillName = Schema.is(BotSkillName);
const isSkillVersion = Schema.is(BotSkillVersion);
const isBotError = Schema.is(BotError);
const decodeManagedList = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);
const encodeManagedList = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

function extractSkillDescription(contents: string): string {
  const match = FRONTMATTER_PATTERN.exec(contents);
  if (match) {
    const frontmatter = match[1] ?? "";
    for (const line of frontmatter.split(/\r?\n/)) {
      const desc = /^description\s*:\s*(.+)$/i.exec(line.trim());
      if (desc?.[1]) {
        return desc[1].trim().replace(/^["']|["']$/g, "");
      }
    }
  }
  const body = match ? contents.slice(match[0].length) : contents;
  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    return line.slice(0, 200);
  }
  return "";
}

function ensureSkillFrontmatter(name: BotSkillName, contents: string): string {
  if (FRONTMATTER_PATTERN.test(contents)) {
    return contents;
  }
  const description = extractSkillDescription(contents) || `Reusable procedure for ${name}`;
  const safeDescription = description.replace(/[\r\n]+/g, " ").replace(/"/g, '\\"');
  return `---\nname: ${name}\ndescription: "${safeDescription}"\n---\n\n${contents.trimStart()}`;
}

/**
 * Manages procedural Markdown skills (`SKILL.md`) for individual bots and the host-wide shared
 * bot skill pool, syncing active skills into each bot's `.agents/skills` and `.claude/skills`
 * directories so every provider discovers them automatically.
 */
export class BotSkillService extends Context.Service<
  BotSkillService,
  {
    readonly listSkills: (botId: BotId) => Effect.Effect<BotSkillListResult, BotError>;
    readonly readSkill: (input: BotSkillReadInput) => Effect.Effect<BotSkillReadResult, BotError>;
    readonly saveSkill: (input: BotSkillSaveInput) => Effect.Effect<BotSkillSaveResult, BotError>;
    readonly deleteSkill: (
      input: BotSkillDeleteInput,
    ) => Effect.Effect<BotSkillDeleteResult, BotError>;
    readonly promoteSkill: (
      input: BotSkillPromoteInput,
    ) => Effect.Effect<BotSkillPromoteResult, BotError>;
    readonly syncHomeSkills: (
      botId: BotId,
      sharedSkillsEnabled: boolean,
    ) => Effect.Effect<void, BotError>;
    readonly copyBotSkills: (input: {
      readonly sourceBotId: BotId;
      readonly targetBotId: BotId;
    }) => Effect.Effect<void, BotError>;
  }
>()("t3/bots/BotSkillService") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig;
  const memory = yield* BotMemory;

  // Serialize skill mutations and provider directory syncs to prevent race conditions across
  // parallel conversations or shared pool updates.
  const writeLock = Semaphore.makeUnsafe(1);

  const sharedRoot = () => path.join(config.stateDir, SHARED_SKILLS_DIR);
  const botSkillsRoot = (botId: BotId) => path.join(memory.homeDir(botId), SKILLS_DIR);
  const scopeRoot = (botId: BotId, scope: BotSkillScope) =>
    scope === "shared" ? sharedRoot() : botSkillsRoot(botId);
  const skillFilePath = (botId: BotId, scope: BotSkillScope, name: BotSkillName) =>
    path.join(scopeRoot(botId, scope), name, SKILL_FILENAME);
  const skillHistoryDir = (botId: BotId, scope: BotSkillScope, name: BotSkillName) =>
    path.join(scopeRoot(botId, scope), HISTORY_DIR, name);

  const skillError = (message: string, botId?: BotId, cause?: unknown) =>
    new BotError({
      message,
      ...(botId === undefined ? {} : { botId }),
      ...(cause === undefined ? {} : { cause }),
    });

  const requireBotRow = (botId: BotId) =>
    sql<{ readonly bot_id: string; readonly shared_skills_enabled: number }>`
      SELECT bot_id, shared_skills_enabled FROM bots WHERE bot_id = ${botId}
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError((cause) => skillError("Could not read the bot.", botId, cause)),
      Effect.flatMap((rows) =>
        rows.length === 0
          ? Effect.fail(new BotError({ message: "That bot no longer exists.", botId }))
          : Effect.succeed({
              botId: rows[0]!.bot_id as BotId,
              sharedSkillsEnabled: rows[0]!.shared_skills_enabled !== 0,
            }),
      ),
    );

  const listHistoryVersions = Effect.fn("BotSkillService.listHistoryVersions")(function* (
    botId: BotId,
    scope: BotSkillScope,
    name: BotSkillName,
  ) {
    const dir = skillHistoryDir(botId, scope, name);
    if (!(yield* fs.exists(dir))) return [];
    return (yield* fs.readDirectory(dir))
      .filter((entry): entry is BotSkillVersion => isSkillVersion(entry))
      .toSorted();
  });

  const keepSkillCopy = Effect.fn("BotSkillService.keepSkillCopy")(function* (
    botId: BotId,
    scope: BotSkillScope,
    name: BotSkillName,
  ) {
    const current = skillFilePath(botId, scope, name);
    if (!(yield* fs.exists(current))) return;
    const contents = yield* fs.readFileString(current);
    const history = skillHistoryDir(botId, scope, name);
    yield* fs.makeDirectory(history, { recursive: true });
    const copies = yield* listHistoryVersions(botId, scope, name);
    const latest = copies.at(-1);
    if (
      latest !== undefined &&
      (yield* fs.readFileString(path.join(history, latest))) === contents
    ) {
      return;
    }
    const stamp = DateTime.formatIso(DateTime.toUtc(DateTime.nowUnsafe())).replace(/[:.]/g, "-");
    yield* fs.writeFileString(path.join(history, `SKILL-${stamp}.md`), contents);
    for (const old of copies.slice(0, Math.max(0, copies.length + 1 - HISTORY_MAX_COPIES))) {
      yield* fs.remove(path.join(history, old));
    }
  });

  const scanScopeSkills = Effect.fn("BotSkillService.scanScopeSkills")(function* (
    botId: BotId,
    scope: BotSkillScope,
  ) {
    const root = scopeRoot(botId, scope);
    if (!(yield* fs.exists(root))) return [] as BotSkillSummary[];
    const entries = (yield* fs.readDirectory(root))
      .filter((entry) => !entry.startsWith(".") && isSkillName(entry))
      .toSorted();
    const summaries: BotSkillSummary[] = [];
    for (const entry of entries) {
      const location = path.join(root, entry, SKILL_FILENAME);
      if (!(yield* fs.exists(location))) continue;
      const contents = yield* fs.readFileString(location);
      const stat = yield* fs.stat(location);
      const mtime =
        stat.mtime._tag === "Some"
          ? stat.mtime.value.toISOString()
          : DateTime.formatIso(DateTime.nowUnsafe());
      summaries.push({
        name: entry as BotSkillName,
        scope,
        description: extractSkillDescription(contents),
        location,
        updatedAt: mtime,
      });
    }
    return summaries;
  });

  const syncProviderDir = Effect.fn("BotSkillService.syncProviderDir")(function* (
    targetRoot: string,
    effectiveSkills: ReadonlyMap<BotSkillName, string>,
  ) {
    const markerPath = path.join(targetRoot, MANAGED_MARKER);
    const previousManaged = (yield* fs.exists(markerPath))
      ? yield* fs.readFileString(markerPath).pipe(
          Effect.flatMap((raw) => decodeManagedList(raw)),
          Effect.orElseSucceed(() => [] as ReadonlyArray<string>),
        )
      : [];

    if (effectiveSkills.size === 0 && previousManaged.length === 0) {
      return;
    }

    yield* fs.makeDirectory(targetRoot, { recursive: true });
    for (const oldName of previousManaged) {
      if (!effectiveSkills.has(oldName as BotSkillName)) {
        yield* fs.remove(path.join(targetRoot, oldName), { recursive: true, force: true });
      }
    }

    const nextManaged: string[] = [];
    for (const [name, contents] of effectiveSkills) {
      const dir = path.join(targetRoot, name);
      yield* fs.makeDirectory(dir, { recursive: true });
      yield* fs.writeFileString(path.join(dir, SKILL_FILENAME), contents);
      nextManaged.push(name);
    }

    yield* fs.writeFileString(markerPath, encodeManagedList(nextManaged.toSorted()));
  });

  const syncHomeSkillsUnlocked = Effect.fn("BotSkillService.syncHomeSkillsUnlocked")(function* (
    botId: BotId,
    sharedSkillsEnabled: boolean,
  ) {
    const effective = new Map<BotSkillName, string>();
    if (sharedSkillsEnabled) {
      const shared = yield* scanScopeSkills(botId, "shared");
      for (const item of shared) {
        const contents = yield* fs.readFileString(item.location);
        effective.set(item.name, contents);
      }
    }
    // Bot-private skills override shared skills of the same name.
    const own = yield* scanScopeSkills(botId, "bot");
    for (const item of own) {
      const contents = yield* fs.readFileString(item.location);
      effective.set(item.name, contents);
    }

    const home = memory.homeDir(botId);
    yield* syncProviderDir(path.join(home, ".agents", "skills"), effective);
    yield* syncProviderDir(path.join(home, ".claude", "skills"), effective);
  });

  const syncHomeSkills: BotSkillService["Service"]["syncHomeSkills"] = Effect.fn(
    "BotSkillService.syncHomeSkills",
  )(function* (botId, sharedSkillsEnabled) {
    yield* writeLock.withPermits(1)(
      syncHomeSkillsUnlocked(botId, sharedSkillsEnabled).pipe(
        Effect.mapError((cause) => skillError("Could not sync bot skills.", botId, cause)),
      ),
    );
  });

  const syncAllSubscribedBotsUnlocked = Effect.fn("BotSkillService.syncAllSubscribedBotsUnlocked")(
    function* () {
      const rows = yield* sql<{ readonly bot_id: string }>`
      SELECT bot_id FROM bots WHERE shared_skills_enabled <> 0
    `.pipe(
        NodeSqliteClient.readOnly,
        Effect.orElseSucceed(() => [] as ReadonlyArray<{ readonly bot_id: string }>),
      );
      for (const row of rows) {
        yield* syncHomeSkillsUnlocked(row.bot_id as BotId, true).pipe(Effect.ignore);
      }
    },
  );

  const listSkills: BotSkillService["Service"]["listSkills"] = Effect.fn(
    "BotSkillService.listSkills",
  )(function* (botId) {
    const bot = yield* requireBotRow(botId);
    return yield* Effect.gen(function* () {
      const own = yield* scanScopeSkills(botId, "bot");
      const shared = bot.sharedSkillsEnabled ? yield* scanScopeSkills(botId, "shared") : [];
      return { skills: [...own, ...shared] };
    }).pipe(Effect.mapError((cause) => skillError("Could not list bot skills.", botId, cause)));
  });

  const readSkill: BotSkillService["Service"]["readSkill"] = Effect.fn("BotSkillService.readSkill")(
    function* (input) {
      const bot = yield* requireBotRow(input.botId);
      return yield* Effect.gen(function* () {
        let resolvedScope: BotSkillScope = input.scope ?? "bot";
        if (input.scope === undefined) {
          const ownPath = skillFilePath(input.botId, "bot", input.name);
          if (!(yield* fs.exists(ownPath)) && bot.sharedSkillsEnabled) {
            const sharedPath = skillFilePath(input.botId, "shared", input.name);
            if (yield* fs.exists(sharedPath)) {
              resolvedScope = "shared";
            }
          }
        }
        const versions = (yield* listHistoryVersions(
          input.botId,
          resolvedScope,
          input.name,
        )).toReversed();
        const location =
          input.version === undefined
            ? skillFilePath(input.botId, resolvedScope, input.name)
            : path.join(skillHistoryDir(input.botId, resolvedScope, input.name), input.version);
        const exists = yield* fs.exists(location);
        const contents = exists ? yield* fs.readFileString(location) : "";
        return {
          name: input.name,
          scope: resolvedScope,
          description: exists ? extractSkillDescription(contents) : "",
          contents,
          exists,
          location,
          versions,
        };
      }).pipe(
        Effect.mapError((cause) => skillError("Could not read bot skill.", input.botId, cause)),
      );
    },
  );

  const saveSkill: BotSkillService["Service"]["saveSkill"] = Effect.fn("BotSkillService.saveSkill")(
    function* (input) {
      const bot = yield* requireBotRow(input.botId);
      const normalized = ensureSkillFrontmatter(input.name, input.contents);
      if (Buffer.byteLength(normalized) > BOT_SKILL_MAX_BYTES) {
        return yield* skillError("That skill is too large to save.", input.botId);
      }
      return yield* writeLock.withPermits(1)(
        Effect.gen(function* () {
          const location = skillFilePath(input.botId, input.scope, input.name);
          const alreadySame =
            (yield* fs.exists(location)) && (yield* fs.readFileString(location)) === normalized;
          if (!alreadySame) {
            yield* keepSkillCopy(input.botId, input.scope, input.name).pipe(Effect.ignore);
            yield* fs.makeDirectory(path.dirname(location), { recursive: true });
            yield* fs.writeFileString(location, normalized);
          }
          if (input.scope === "shared") {
            yield* syncAllSubscribedBotsUnlocked();
          } else {
            yield* syncHomeSkillsUnlocked(input.botId, bot.sharedSkillsEnabled);
          }
          const updatedAt = DateTime.formatIso(yield* DateTime.now);
          return {
            skill: {
              name: input.name,
              scope: input.scope,
              description: extractSkillDescription(normalized),
              location,
              updatedAt,
            },
          };
        }).pipe(
          Effect.mapError((cause) => skillError("Could not save bot skill.", input.botId, cause)),
        ),
      );
    },
  );

  const deleteSkill: BotSkillService["Service"]["deleteSkill"] = Effect.fn(
    "BotSkillService.deleteSkill",
  )(function* (input) {
    const bot = yield* requireBotRow(input.botId);
    return yield* writeLock.withPermits(1)(
      Effect.gen(function* () {
        const dir = path.join(scopeRoot(input.botId, input.scope), input.name);
        if (!(yield* fs.exists(dir))) {
          return { deleted: false };
        }
        yield* keepSkillCopy(input.botId, input.scope, input.name).pipe(Effect.ignore);
        yield* fs.remove(dir, { recursive: true, force: true });
        if (input.scope === "shared") {
          yield* syncAllSubscribedBotsUnlocked();
        } else {
          yield* syncHomeSkillsUnlocked(input.botId, bot.sharedSkillsEnabled);
        }
        return { deleted: true };
      }).pipe(
        Effect.mapError((cause) => skillError("Could not delete bot skill.", input.botId, cause)),
      ),
    );
  });

  const promoteSkill: BotSkillService["Service"]["promoteSkill"] = Effect.fn(
    "BotSkillService.promoteSkill",
  )(function* (input) {
    yield* requireBotRow(input.botId);
    return yield* writeLock.withPermits(1)(
      Effect.gen(function* () {
        const sourcePath = skillFilePath(input.botId, "bot", input.name);
        if (!(yield* fs.exists(sourcePath))) {
          return yield* skillError("That bot skill does not exist.", input.botId);
        }
        const contents = yield* fs.readFileString(sourcePath);
        const targetPath = skillFilePath(input.botId, "shared", input.name);
        yield* keepSkillCopy(input.botId, "shared", input.name).pipe(Effect.ignore);
        yield* fs.makeDirectory(path.dirname(targetPath), { recursive: true });
        yield* fs.writeFileString(targetPath, contents);
        yield* syncAllSubscribedBotsUnlocked();
        const updatedAt = DateTime.formatIso(yield* DateTime.now);
        return {
          skill: {
            name: input.name,
            scope: "shared" as const,
            description: extractSkillDescription(contents),
            location: targetPath,
            updatedAt,
          },
        };
      }).pipe(
        Effect.mapError((cause) =>
          isBotError(cause) ? cause : skillError("Could not share bot skill.", input.botId, cause),
        ),
      ),
    );
  });

  const copyBotSkills: BotSkillService["Service"]["copyBotSkills"] = Effect.fn(
    "BotSkillService.copyBotSkills",
  )(function* (input) {
    if (input.sourceBotId === input.targetBotId) return;
    yield* writeLock.withPermits(1)(
      Effect.gen(function* () {
        const sourceRoot = botSkillsRoot(input.sourceBotId);
        if (!(yield* fs.exists(sourceRoot))) return;
        const entries = yield* fs
          .readDirectory(sourceRoot)
          .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<string>));
        for (const entry of entries) {
          if (entry === HISTORY_DIR || !isSkillName(entry)) continue;
          const sourceFile = path.join(sourceRoot, entry, SKILL_FILENAME);
          if (!(yield* fs.exists(sourceFile))) continue;
          const contents = yield* fs.readFileString(sourceFile);
          const targetFile = path.join(botSkillsRoot(input.targetBotId), entry, SKILL_FILENAME);
          yield* fs.makeDirectory(path.dirname(targetFile), { recursive: true });
          yield* fs.writeFileString(targetFile, contents);
        }
      }).pipe(
        Effect.mapError((cause) =>
          isBotError(cause)
            ? cause
            : skillError("Could not copy skills from the source bot.", input.targetBotId, cause),
        ),
      ),
    );
  });

  return BotSkillService.of({
    listSkills,
    readSkill,
    saveSkill,
    deleteSkill,
    promoteSkill,
    syncHomeSkills,
    copyBotSkills,
  });
});

export const layer = Layer.effect(BotSkillService, make);
