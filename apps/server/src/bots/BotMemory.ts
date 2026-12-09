import {
  BOT_MEMORY_PATH,
  BOT_SOUL_PATH,
  BotError,
  type BotFilePath,
  type BotId,
  BotMemoryVersion,
  type ProjectId,
  botIdOfTags,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerConfig } from "../config.ts";

/** What the editor accepts; a bot's file is notes, and a larger one would crowd every turn. */
export const BOT_FILE_MAX_BYTES = 64 * 1024;

const AGENTS_FILE = "AGENTS.md";
const CLAUDE_FILE = "CLAUDE.md";
const NOTES_FOLDER = "memory";
const HISTORY_FOLDER = ".history";
/** Enough to step back over a bad day; older copies go as new ones arrive. */
const HISTORY_MAX_COPIES = 20;

/**
 * A bot's home folder. It is the workspace of the bot's own project, so every conversation of the
 * bot starts there and each agent loads the instruction files in it the way it loads any
 * project's. That is what lets a bot keep one memory on every provider, with nothing passed to
 * the agent on the side.
 */
export class BotMemory extends Context.Service<
  BotMemory,
  {
    readonly homeDir: (botId: BotId) => string;
    /**
     * Makes the folder and writes the files K3 Code owns. A bot's own files are written only when
     * missing, so calling this again never touches what a bot or its owner wrote.
     */
    readonly writeHome: (input: {
      readonly botId: BotId;
      readonly name: string;
      readonly purpose: string | null;
      /** The first SOUL.md, for a bot started from a template. */
      readonly soul?: string | undefined;
      /** Optional persistent browser profile pinned to this bot. */
      readonly browserProfileId?: string | null | undefined;
    }) => Effect.Effect<void, BotError>;
    /**
     * Makes a new bot's empty home, failing if the folder is already there, so a new bot never
     * moves into (or, failing later, removes) a home another bot already has.
     */
    readonly claimHome: (botId: BotId) => Effect.Effect<void, BotError>;
    /** Removes a home folder that a bot which did not come to be left behind. Never fails. */
    readonly removeHome: (botId: BotId) => Effect.Effect<void>;
    /**
     * Keeps a copy of a bot's MEMORY.md as it stood before a turn, so a turn that loses facts
     * cannot lose them for good. Does nothing for a thread that is not a bot's.
     */
    readonly snapshotMemory: (thread: {
      readonly projectId: ProjectId;
      readonly tags?: ReadonlyArray<string> | undefined;
    }) => Effect.Effect<void>;
    readonly readFile: (
      botId: BotId,
      path: BotFilePath,
      /** An earlier copy of MEMORY.md to read instead of the file itself. */
      version?: BotMemoryVersion,
    ) => Effect.Effect<
      {
        readonly contents: string;
        readonly exists: boolean;
        /** Where the file is on the server's machine. */
        readonly location: string;
        /** Earlier copies of MEMORY.md, newest first. */
        readonly versions: ReadonlyArray<BotMemoryVersion>;
      },
      BotError
    >;
    readonly writeFile: (
      botId: BotId,
      path: BotFilePath,
      contents: string,
    ) => Effect.Effect<void, BotError>;
  }
>()("t3/bots/BotMemory") {}

/** The instructions every agent reads on starting in a bot's home. K3 Code rewrites this file. */
export function agentInstructions(name: string, browserProfileId?: string | null): string {
  const browserSection =
    browserProfileId && browserProfileId.trim().length > 0
      ? [
          "",
          `Your default persistent browser profile is \`${browserProfileId}\`.`,
          "- When automating web tasks in the background, call `preview_open` with `open: false` (this profile is selected automatically when `profileId` is omitted, and always runs against the server's persistent profile storage).",
          "- Do not switch to another account's browser profile unless your owner explicitly asks.",
        ]
      : [];
  return [
    `# ${name}`,
    "",
    `You are ${name}, a bot that runs in K3 Code. This folder is your home: every conversation with you starts here.`,
    "",
    `Before you answer the first message of a conversation, read ${BOT_SOUL_PATH} and ${BOT_MEMORY_PATH} in this folder.`,
    "",
    `- ${BOT_SOUL_PATH} says who you are and how you work. Change it only when your owner asks.`,
    `- ${BOT_MEMORY_PATH} is your memory across conversations: one line per fact, newest first, each starting with the date. Longer notes go in ${NOTES_FOLDER}/<topic>.md, with a one-line pointer in ${BOT_MEMORY_PATH}.`,
    `- When you are asked to remember something, it goes in this ${BOT_MEMORY_PATH}, not in any other memory your own tools offer. That file is the one every conversation with you reads.`,
    "- Keep your memory current. When you learn something that will matter in a later conversation (a decision, a preference, a pitfall that will come up again), add it before you finish. Replace a line that is no longer true instead of contradicting it. Never store secrets.",
    ...browserSection,
    "",
    "The folders you work on are the other folders of this project. Do your work there, and keep this folder for your own notes.",
    "",
    `K3 Code writes this file and ${CLAUDE_FILE}; edits to them are replaced.`,
    "",
  ].join("\n");
}

/** Claude Code loads imports, so it gets the bot's files with no read of its own. */
const CLAUDE_INSTRUCTIONS = `@${AGENTS_FILE}\n@${BOT_SOUL_PATH}\n@${BOT_MEMORY_PATH}\n`;

function seedSoul(name: string, purpose: string | null): string {
  return [
    `# ${name}`,
    "",
    purpose ?? "Describe what this bot is for.",
    "",
    "## How I work",
    "",
    "- I start by reading and reporting. I change things only when I am asked to.",
    "- I say what I checked and what I did not.",
    "- I ask before anything that cannot be undone.",
    "",
  ].join("\n");
}

const SEED_MEMORY = `# Memory\n\nOne line per fact, newest first. Longer notes go in ${NOTES_FOLDER}/<topic>.md.\n`;

const isMemoryVersion = Schema.is(BotMemoryVersion);

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig;

  const homeDir = (botId: BotId) => path.join(config.stateDir, "bots", botId);

  const fileError = (message: string, botId: BotId, cause: unknown) =>
    new BotError({ message, botId, cause });

  const writeHome: BotMemory["Service"]["writeHome"] = Effect.fn("BotMemory.writeHome")(
    function* (input) {
      const home = homeDir(input.botId);
      yield* fs.makeDirectory(path.join(home, NOTES_FOLDER), { recursive: true });
      yield* fs.writeFileString(
        path.join(home, AGENTS_FILE),
        agentInstructions(input.name, input.browserProfileId ?? null),
      );
      yield* fs.writeFileString(path.join(home, CLAUDE_FILE), CLAUDE_INSTRUCTIONS);
      const soul = path.join(home, BOT_SOUL_PATH);
      if (!(yield* fs.exists(soul))) {
        yield* fs.writeFileString(soul, input.soul ?? seedSoul(input.name, input.purpose));
      }
      const memory = path.join(home, BOT_MEMORY_PATH);
      if (!(yield* fs.exists(memory))) yield* fs.writeFileString(memory, SEED_MEMORY);
    },
    (effect, input) =>
      effect.pipe(
        Effect.mapError((cause) =>
          fileError("Could not write the bot's home folder.", input.botId, cause),
        ),
      ),
  );

  // Reads and writes that arrive over the wire name a bot by id, so an id nobody owns must not
  // get a folder of its own.
  const requireBot = (botId: BotId) =>
    sql<{ bot_id: string }>`SELECT bot_id FROM bots WHERE bot_id = ${botId}`.pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError((cause) => fileError("Could not read the bot.", botId, cause)),
      Effect.flatMap((rows) =>
        rows.length === 0
          ? Effect.fail(new BotError({ message: "That bot no longer exists.", botId }))
          : Effect.void,
      ),
    );

  const historyDir = (botId: BotId) => path.join(homeDir(botId), NOTES_FOLDER, HISTORY_FOLDER);

  const listCopies = Effect.fn("BotMemory.listCopies")(function* (botId: BotId) {
    const history = historyDir(botId);
    if (!(yield* fs.exists(history))) return [];
    return (yield* fs.readDirectory(history))
      .filter((name): name is BotMemoryVersion => isMemoryVersion(name))
      .toSorted();
  });

  const readFile: BotMemory["Service"]["readFile"] = Effect.fn("BotMemory.readFile")(
    function* (botId, file, version) {
      yield* requireBot(botId);
      return yield* Effect.gen(function* () {
        const versions = file === BOT_MEMORY_PATH ? (yield* listCopies(botId)).toReversed() : [];
        const location =
          version === undefined
            ? path.join(homeDir(botId), file)
            : path.join(historyDir(botId), version);
        const exists = yield* fs.exists(location);
        return {
          contents: exists ? yield* fs.readFileString(location) : "",
          exists,
          location,
          versions,
        };
      }).pipe(
        Effect.mapError((cause) => fileError("Could not read the bot's file.", botId, cause)),
      );
    },
  );

  /** Copies MEMORY.md into the history, unless the newest copy already holds what it holds. */
  const keepMemoryCopy = Effect.fn("BotMemory.keepMemoryCopy")(function* (botId: BotId) {
    const current = path.join(homeDir(botId), BOT_MEMORY_PATH);
    if (!(yield* fs.exists(current))) return;
    const contents = yield* fs.readFileString(current);
    const history = historyDir(botId);
    yield* fs.makeDirectory(history, { recursive: true });
    const copies = yield* listCopies(botId);
    const latest = copies.at(-1);
    // Most turns leave the memory alone, and those add no copy.
    if (
      latest !== undefined &&
      (yield* fs.readFileString(path.join(history, latest))) === contents
    ) {
      return;
    }
    const stamp = DateTime.formatIso(DateTime.toUtc(DateTime.nowUnsafe())).replace(/[:.]/g, "-");
    yield* fs.writeFileString(path.join(history, `MEMORY-${stamp}.md`), contents);
    for (const old of copies.slice(0, Math.max(0, copies.length + 1 - HISTORY_MAX_COPIES))) {
      yield* fs.remove(path.join(history, old));
    }
  });

  const writeFile: BotMemory["Service"]["writeFile"] = Effect.fn("BotMemory.writeFile")(
    function* (botId, file, contents) {
      if (Buffer.byteLength(contents) > BOT_FILE_MAX_BYTES) {
        return yield* new BotError({ message: "That file is too large to save.", botId });
      }
      yield* requireBot(botId);
      // Copies are otherwise kept before a turn, so text an owner's own save replaces would be in
      // none of them.
      if (file === BOT_MEMORY_PATH) {
        yield* Effect.gen(function* () {
          const target = path.join(homeDir(botId), file);
          // A save that changes nothing replaces nothing.
          if ((yield* fs.exists(target)) && (yield* fs.readFileString(target)) === contents) return;
          yield* keepMemoryCopy(botId);
        }).pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Could not keep a copy of a bot's memory.", { cause }),
          ),
        );
      }
      yield* fs.makeDirectory(homeDir(botId), { recursive: true }).pipe(
        Effect.andThen(fs.writeFileString(path.join(homeDir(botId), file), contents)),
        Effect.mapError((cause) => fileError("Could not save the bot's file.", botId, cause)),
      );
    },
  );

  const snapshotMemory: BotMemory["Service"]["snapshotMemory"] = Effect.fn(
    "BotMemory.snapshotMemory",
  )(
    function* (thread) {
      // Honor explicit bot tags before falling back to the project's owning bot.
      const taggedBotId = botIdOfTags(thread.tags);
      if (taggedBotId !== null) {
        yield* keepMemoryCopy(taggedBotId);
        return;
      }
      const owners = yield* sql<{ bot_id: string }>`
        SELECT bot_id FROM bots WHERE project_id = ${thread.projectId}
      `.pipe(NodeSqliteClient.readOnly);
      const botId = (owners[0]?.bot_id as BotId | undefined) ?? null;
      if (botId === null) return;
      yield* keepMemoryCopy(botId);
    },
    // A turn runs whether or not its memory could be copied.
    Effect.catch((cause) =>
      Effect.logWarning("Could not keep a copy of a bot's memory.", { cause }),
    ),
  );

  const claimHome: BotMemory["Service"]["claimHome"] = (botId) =>
    fs.makeDirectory(path.dirname(homeDir(botId)), { recursive: true }).pipe(
      // Not recursive: making the folder itself fails when it exists, with no check-then-act gap.
      Effect.andThen(fs.makeDirectory(homeDir(botId))),
      Effect.mapError((cause) => fileError("Could not make the bot's home folder.", botId, cause)),
    );

  const removeHome: BotMemory["Service"]["removeHome"] = (botId) =>
    fs.remove(homeDir(botId), { recursive: true, force: true }).pipe(Effect.ignore);

  return BotMemory.of({
    homeDir,
    writeHome,
    claimHome,
    removeHome,
    snapshotMemory,
    readFile,
    writeFile,
  });
});

export const layer = Layer.effect(BotMemory, make);
