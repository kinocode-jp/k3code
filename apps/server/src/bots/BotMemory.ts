import {
  BOT_ICON_MAX_BYTES,
  BOT_MEMORY_PATH,
  BOT_SOUL_PATH,
  BOT_USER_PATH,
  BotError,
  type BotFilePath,
  type BotId,
  BotMemoryVersion,
  type BotTopicName,
  ProjectFaviconPath,
  type ProjectId,
  botIdOfTags,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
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

/** What the editor accepts; a bot's file is notes, and a larger one would crowd every turn. */
export const BOT_FILE_MAX_BYTES = 64 * 1024;

const AGENTS_FILE = "AGENTS.md";
const CLAUDE_FILE = "CLAUDE.md";
const NOTES_FOLDER = "memory";
const HISTORY_FOLDER = ".history";
/** Enough to step back over a bad day; older copies go as new ones arrive. */
const HISTORY_MAX_COPIES = 20;

export type BotWritableMemoryFile = typeof BOT_MEMORY_PATH | typeof BOT_USER_PATH;

export interface BotMemorySearchMatch {
  readonly file: string;
  readonly lineNumber: number;
  readonly line: string;
}

/**
 * A bot's home folder. It is the workspace of the bot's own project, so every conversation of the
 * bot starts there and each agent loads the instruction files in it the way it loads any
 * project's. Writes through this service are serialized per bot so parallel conversations never
 * clobber each other's updates.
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
     * Keeps a copy of a bot's MEMORY.md and USER.md as they stood before a turn, so a turn that
     * loses facts cannot lose them for good. Does nothing for a thread that is not a bot's.
     */
    readonly snapshotMemory: (thread: {
      readonly projectId: ProjectId;
      readonly tags?: ReadonlyArray<string> | undefined;
    }) => Effect.Effect<void>;
    readonly readFile: (
      botId: BotId,
      path: BotFilePath,
      /** An earlier copy of MEMORY.md or USER.md to read instead of the file itself. */
      version?: BotMemoryVersion,
    ) => Effect.Effect<
      {
        readonly contents: string;
        readonly exists: boolean;
        /** Where the file is on the server's machine. */
        readonly location: string;
        /** Earlier copies of the file, newest first. Empty for SOUL.md, which keeps none. */
        readonly versions: ReadonlyArray<BotMemoryVersion>;
      },
      BotError
    >;
    readonly writeFile: (
      botId: BotId,
      path: BotFilePath,
      contents: string,
    ) => Effect.Effect<void, BotError>;
    readonly appendLine: (
      botId: BotId,
      file: BotWritableMemoryFile,
      line: string,
    ) => Effect.Effect<{ readonly added: boolean; readonly line: string }, BotError>;
    readonly replaceLine: (
      botId: BotId,
      file: BotWritableMemoryFile,
      match: string,
      replacement: string | null,
    ) => Effect.Effect<
      { readonly replaced: boolean; readonly matchedLine: string | null },
      BotError
    >;
    readonly listTopics: (botId: BotId) => Effect.Effect<ReadonlyArray<string>, BotError>;
    readonly readTopic: (
      botId: BotId,
      topic: BotTopicName,
    ) => Effect.Effect<
      { readonly exists: boolean; readonly contents: string; readonly location: string },
      BotError
    >;
    readonly writeTopic: (
      botId: BotId,
      topic: BotTopicName,
      contents: string,
    ) => Effect.Effect<{ readonly location: string }, BotError>;
    readonly search: (
      botId: BotId,
      query: string,
      limit?: number,
    ) => Effect.Effect<ReadonlyArray<BotMemorySearchMatch>, BotError>;
    readonly writeIcon: (input: {
      readonly botId: BotId;
      readonly filename: string;
      readonly contentBase64: string;
    }) => Effect.Effect<ProjectFaviconPath, BotError>;
    readonly copyFromBot: (input: {
      readonly sourceBotId: BotId;
      readonly targetBotId: BotId;
      readonly includeSoul: boolean;
      readonly includeMemory: boolean;
    }) => Effect.Effect<void, BotError>;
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
    `You are ${name}, a self-improving bot that runs in K3 Code. This folder is your home: every conversation with you starts here, and multiple conversations with you may run in parallel.`,
    "",
    `Before you answer the first message of a conversation, read ${BOT_SOUL_PATH}, ${BOT_USER_PATH}, and ${BOT_MEMORY_PATH} in this folder.`,
    "",
    "## Memory (shared across parallel conversations)",
    "",
    `- ${BOT_SOUL_PATH} defines who you are, your job, and your hard rules. Never rewrite ${BOT_SOUL_PATH} on your own; if you believe it should evolve, propose the exact edit and reason to your owner in your home thread for approval.`,
    `- ${BOT_USER_PATH} records your owner's preferences, habits, communication style, and recurring expectations.`,
    `- ${BOT_MEMORY_PATH} is your lightweight cross-conversation index: one line per fact, newest first, each starting with the date. Longer notes go in ${NOTES_FOLDER}/<topic>.md, with a one-line pointer in ${BOT_MEMORY_PATH}.`,
    `- Prefer the \`t3_bot_memory\` MCP tool (\`append\`, \`replace_line\`, \`write_topic\`, \`read_topic\`, \`search\`) for memory updates so parallel conversations never overwrite each other. Never store secrets.`,
    "- Use `t3_thread_search` on your own project when you need to recall details from earlier conversations.",
    "",
    "## Skills & self-improvement loop",
    "",
    "- Reusable multi-step procedures belong in your skills library (`t3_bot_skill`), stored as `SKILL.md` playbooks and automatically loaded across all providers.",
    '- When you finish a non-trivial multi-step workflow that is likely to recur, distill it into a skill with `t3_bot_skill` (`action: "save"`).',
    "- When an existing skill hits a pitfall, edge case, or better method, refine that skill immediately so future conversations benefit.",
    "- When your owner corrects your approach or states a preference, capture the lesson in `USER.md` or `MEMORY.md` before finishing the turn.",
    "",
    "## Collaborating with other bots",
    "",
    "- Use `t3_bot_list` to discover other bots on this host and `t3_bot_ask` to ask another bot for help, review, or domain work when its role fits.",
    ...browserSection,
    "",
    "The folders you work on are the other folders of this project. Do your work there, and keep this folder for your own notes and skills.",
    "",
    `K3 Code writes this file and ${CLAUDE_FILE}; edits to them are replaced.`,
    "",
  ].join("\n");
}

/** Claude Code loads imports, so it gets the bot's files with no read of its own. */
const CLAUDE_INSTRUCTIONS = `@${AGENTS_FILE}\n@${BOT_SOUL_PATH}\n@${BOT_USER_PATH}\n@${BOT_MEMORY_PATH}\n`;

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

const SEED_USER = `# User\n\nOwner preferences, working style, and recurring expectations.\n`;
const SEED_MEMORY = `# Memory\n\nOne line per fact, newest first. Longer notes go in ${NOTES_FOLDER}/<topic>.md.\n`;

const isMemoryVersion = Schema.is(BotMemoryVersion);
const isBotError = Schema.is(BotError);

function historyPrefixFor(file: BotFilePath): "MEMORY-" | "USER-" | null {
  if (file === BOT_MEMORY_PATH) return "MEMORY-";
  if (file === BOT_USER_PATH) return "USER-";
  return null;
}

function normalizeFactLine(line: string, todayIsoDate: string): string {
  const trimmed = line.replace(/\r?\n/g, " ").trim();
  const withoutBullet = trimmed.replace(/^[-*]\s+/, "");
  if (/^\d{4}-\d{2}-\d{2}\b/.test(withoutBullet)) {
    return `- ${withoutBullet}`;
  }
  return `- ${todayIsoDate}: ${withoutBullet}`;
}

function prependLineAfterHeader(
  existing: string,
  formattedLine: string,
  defaultSeed: string,
): {
  readonly next: string;
  readonly added: boolean;
} {
  const base = existing.trim().length > 0 ? existing : defaultSeed;
  const lines = base.replace(/\r\n/g, "\n").split("\n");
  const normalizedCandidate = formattedLine.trim().toLowerCase();
  if (lines.some((entry) => entry.trim().toLowerCase() === normalizedCandidate)) {
    return { next: base, added: false };
  }
  let insertIndex = lines.findIndex((entry) => entry.trimStart().startsWith("- "));
  if (insertIndex === -1) {
    // Insert after the leading heading / intro paragraph.
    insertIndex = lines.length;
    while (insertIndex > 0 && lines[insertIndex - 1]?.trim() === "") {
      insertIndex -= 1;
    }
    const prefix = lines.slice(0, insertIndex);
    const suffix = lines.slice(insertIndex);
    const needsBlank = prefix.length > 0 && prefix[prefix.length - 1]?.trim() !== "";
    const combined = [
      ...prefix,
      ...(needsBlank ? [""] : []),
      formattedLine,
      ...suffix.filter((entry, idx) => !(idx === 0 && entry === "")),
    ];
    return { next: `${combined.join("\n").trimEnd()}\n`, added: true };
  }
  const combined = [...lines.slice(0, insertIndex), formattedLine, ...lines.slice(insertIndex)];
  return { next: `${combined.join("\n").trimEnd()}\n`, added: true };
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig;

  const botLocks = new Map<BotId, Semaphore.Semaphore>();
  const withBotLock = <A, E, R>(botId: BotId, effect: Effect.Effect<A, E, R>) => {
    let lock = botLocks.get(botId);
    if (lock === undefined) {
      lock = Semaphore.makeUnsafe(1);
      botLocks.set(botId, lock);
    }
    return lock.withPermits(1)(effect);
  };

  const homeDir = (botId: BotId) => path.join(config.stateDir, "bots", botId);

  const fileError = (message: string, botId: BotId, cause?: unknown) =>
    new BotError({
      message,
      botId,
      ...(cause === undefined ? {} : { cause }),
    });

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
      const user = path.join(home, BOT_USER_PATH);
      if (!(yield* fs.exists(user))) {
        yield* fs.writeFileString(user, SEED_USER);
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

  const listCopies = Effect.fn("BotMemory.listCopies")(function* (botId: BotId, file: BotFilePath) {
    const prefix = historyPrefixFor(file);
    if (prefix === null) return [];
    const history = historyDir(botId);
    if (!(yield* fs.exists(history))) return [];
    return (yield* fs.readDirectory(history))
      .filter((name): name is BotMemoryVersion => name.startsWith(prefix) && isMemoryVersion(name))
      .toSorted();
  });

  const readFile: BotMemory["Service"]["readFile"] = Effect.fn("BotMemory.readFile")(
    function* (botId, file, version) {
      yield* requireBot(botId);
      return yield* Effect.gen(function* () {
        const versions = (yield* listCopies(botId, file)).toReversed();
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

  /** Copies MEMORY.md or USER.md into the history, unless the newest copy already matches it. */
  const keepFileCopy = Effect.fn("BotMemory.keepFileCopy")(function* (
    botId: BotId,
    file: BotWritableMemoryFile,
  ) {
    const prefix = historyPrefixFor(file);
    if (prefix === null) return;
    const current = path.join(homeDir(botId), file);
    if (!(yield* fs.exists(current))) return;
    const contents = yield* fs.readFileString(current);
    const history = historyDir(botId);
    yield* fs.makeDirectory(history, { recursive: true });
    const copies = yield* listCopies(botId, file);
    const latest = copies.at(-1);
    // Most turns leave the file alone, and those add no copy.
    if (
      latest !== undefined &&
      (yield* fs.readFileString(path.join(history, latest))) === contents
    ) {
      return;
    }
    const stamp = DateTime.formatIso(DateTime.toUtc(DateTime.nowUnsafe())).replace(/[:.]/g, "-");
    yield* fs.writeFileString(path.join(history, `${prefix}${stamp}.md`), contents);
    for (const old of copies.slice(0, Math.max(0, copies.length + 1 - HISTORY_MAX_COPIES))) {
      yield* fs.remove(path.join(history, old));
    }
  });

  const writeFileUnlocked = Effect.fn("BotMemory.writeFileUnlocked")(function* (
    botId: BotId,
    file: BotFilePath,
    contents: string,
  ) {
    if (Buffer.byteLength(contents) > BOT_FILE_MAX_BYTES) {
      return yield* new BotError({ message: "That file is too large to save.", botId });
    }
    if (file === BOT_MEMORY_PATH || file === BOT_USER_PATH) {
      yield* Effect.gen(function* () {
        const target = path.join(homeDir(botId), file);
        if ((yield* fs.exists(target)) && (yield* fs.readFileString(target)) === contents) return;
        yield* keepFileCopy(botId, file);
      }).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Could not keep a copy of a bot's memory file.").pipe(
            Effect.annotateLogs({ botId, file, cause }),
          ),
        ),
      );
    }
    yield* fs.makeDirectory(homeDir(botId), { recursive: true }).pipe(
      Effect.andThen(fs.writeFileString(path.join(homeDir(botId), file), contents)),
      Effect.mapError((cause) => fileError("Could not save the bot's file.", botId, cause)),
    );
  });

  const writeFile: BotMemory["Service"]["writeFile"] = Effect.fn("BotMemory.writeFile")(
    function* (botId, file, contents) {
      if (Buffer.byteLength(contents) > BOT_FILE_MAX_BYTES) {
        return yield* new BotError({ message: "That file is too large to save.", botId });
      }
      yield* requireBot(botId);
      yield* withBotLock(botId, writeFileUnlocked(botId, file, contents));
    },
  );

  const appendLine: BotMemory["Service"]["appendLine"] = Effect.fn("BotMemory.appendLine")(
    function* (botId, file, line) {
      yield* requireBot(botId);
      const trimmed = line.trim();
      if (trimmed.length === 0) {
        return yield* fileError("Memory entry cannot be empty.", botId);
      }
      return yield* withBotLock(
        botId,
        Effect.gen(function* () {
          const target = path.join(homeDir(botId), file);
          const existing = (yield* fs.exists(target)) ? yield* fs.readFileString(target) : "";
          const today = DateTime.formatIso(DateTime.toUtc(yield* DateTime.now)).slice(0, 10);
          const formatted = normalizeFactLine(trimmed, today);
          const seed = file === BOT_USER_PATH ? SEED_USER : SEED_MEMORY;
          const { next, added } = prependLineAfterHeader(existing, formatted, seed);
          if (added) {
            yield* writeFileUnlocked(botId, file, next);
          }
          return { added, line: formatted };
        }).pipe(
          Effect.mapError((cause) =>
            isBotError(cause)
              ? cause
              : fileError("Could not append to the bot's memory.", botId, cause),
          ),
        ),
      );
    },
  );

  const replaceLine: BotMemory["Service"]["replaceLine"] = Effect.fn("BotMemory.replaceLine")(
    function* (botId, file, match, replacement) {
      yield* requireBot(botId);
      const needle = match.trim();
      if (needle.length === 0) {
        return yield* fileError("Match text cannot be empty.", botId);
      }
      return yield* withBotLock(
        botId,
        Effect.gen(function* () {
          const target = path.join(homeDir(botId), file);
          if (!(yield* fs.exists(target))) {
            return { replaced: false, matchedLine: null };
          }
          const existing = yield* fs.readFileString(target);
          const lines = existing.replace(/\r\n/g, "\n").split("\n");
          const needleLower = needle.toLowerCase();
          const index = lines.findIndex((entry) => entry.toLowerCase().includes(needleLower));
          if (index === -1) {
            return { replaced: false, matchedLine: null };
          }
          const matchedLine = lines[index] ?? null;
          if (replacement === null || replacement.trim().length === 0) {
            lines.splice(index, 1);
          } else {
            const today = DateTime.formatIso(DateTime.toUtc(yield* DateTime.now)).slice(0, 10);
            lines[index] = normalizeFactLine(replacement, today);
          }
          const next = `${lines.join("\n").trimEnd()}\n`;
          yield* writeFileUnlocked(botId, file, next);
          return { replaced: true, matchedLine };
        }).pipe(
          Effect.mapError((cause) =>
            isBotError(cause)
              ? cause
              : fileError("Could not update the bot's memory.", botId, cause),
          ),
        ),
      );
    },
  );

  const listTopics: BotMemory["Service"]["listTopics"] = Effect.fn("BotMemory.listTopics")(
    function* (botId) {
      yield* requireBot(botId);
      return yield* Effect.gen(function* () {
        const dir = path.join(homeDir(botId), NOTES_FOLDER);
        if (!(yield* fs.exists(dir))) return [];
        const entries = yield* fs.readDirectory(dir);
        return entries
          .filter((name) => name.endsWith(".md") && !name.startsWith("."))
          .map((name) => name.slice(0, -3))
          .toSorted();
      }).pipe(Effect.mapError((cause) => fileError("Could not list memory topics.", botId, cause)));
    },
  );

  const readTopic: BotMemory["Service"]["readTopic"] = Effect.fn("BotMemory.readTopic")(
    function* (botId, topic) {
      yield* requireBot(botId);
      return yield* Effect.gen(function* () {
        const location = path.join(homeDir(botId), NOTES_FOLDER, `${topic}.md`);
        const exists = yield* fs.exists(location);
        return {
          exists,
          contents: exists ? yield* fs.readFileString(location) : "",
          location,
        };
      }).pipe(Effect.mapError((cause) => fileError("Could not read memory topic.", botId, cause)));
    },
  );

  const writeTopic: BotMemory["Service"]["writeTopic"] = Effect.fn("BotMemory.writeTopic")(
    function* (botId, topic, contents) {
      yield* requireBot(botId);
      if (Buffer.byteLength(contents) > BOT_FILE_MAX_BYTES) {
        return yield* new BotError({ message: "That topic note is too large to save.", botId });
      }
      return yield* withBotLock(
        botId,
        Effect.gen(function* () {
          const dir = path.join(homeDir(botId), NOTES_FOLDER);
          yield* fs.makeDirectory(dir, { recursive: true });
          const location = path.join(dir, `${topic}.md`);
          yield* fs.writeFileString(location, contents);
          return { location };
        }).pipe(
          Effect.mapError((cause) => fileError("Could not save memory topic.", botId, cause)),
        ),
      );
    },
  );

  const search: BotMemory["Service"]["search"] = Effect.fn("BotMemory.search")(function* (
    botId,
    query,
    limit = 25,
  ) {
    yield* requireBot(botId);
    const needle = query.trim().toLowerCase();
    if (needle.length === 0) return [];
    const capped = Math.max(1, Math.min(limit, 100));
    return yield* Effect.gen(function* () {
      const matches: BotMemorySearchMatch[] = [];
      // Per-file helper covered by the enclosing BotMemory.search span.
      const scanFile = Effect.fnUntraced(function* (label: string, fullPath: string) {
        if (matches.length >= capped || !(yield* fs.exists(fullPath))) return;
        const text = yield* fs.readFileString(fullPath);
        const lines = text.replace(/\r\n/g, "\n").split("\n");
        for (let index = 0; index < lines.length && matches.length < capped; index += 1) {
          const line = lines[index] ?? "";
          if (line.toLowerCase().includes(needle)) {
            matches.push({ file: label, lineNumber: index + 1, line });
          }
        }
      });
      const home = homeDir(botId);
      yield* scanFile(BOT_MEMORY_PATH, path.join(home, BOT_MEMORY_PATH));
      yield* scanFile(BOT_USER_PATH, path.join(home, BOT_USER_PATH));
      const topicsDir = path.join(home, NOTES_FOLDER);
      if (yield* fs.exists(topicsDir)) {
        const entries = (yield* fs.readDirectory(topicsDir))
          .filter((name) => name.endsWith(".md") && !name.startsWith("."))
          .toSorted();
        for (const entry of entries) {
          if (matches.length >= capped) break;
          yield* scanFile(`${NOTES_FOLDER}/${entry}`, path.join(topicsDir, entry));
        }
      }
      return matches;
    }).pipe(Effect.mapError((cause) => fileError("Could not search bot memory.", botId, cause)));
  });

  const snapshotMemory: BotMemory["Service"]["snapshotMemory"] = Effect.fn(
    "BotMemory.snapshotMemory",
  )(
    function* (thread) {
      let botId = botIdOfTags(thread.tags);
      if (botId === null) {
        const owners = yield* sql<{ bot_id: string }>`
          SELECT bot_id FROM bots WHERE project_id = ${thread.projectId}
        `.pipe(NodeSqliteClient.readOnly);
        botId = (owners[0]?.bot_id as BotId | undefined) ?? null;
      }
      if (botId === null) return;
      yield* withBotLock(
        botId,
        Effect.gen(function* () {
          yield* keepFileCopy(botId, BOT_MEMORY_PATH);
          yield* keepFileCopy(botId, BOT_USER_PATH);
        }),
      );
    },
    // A turn runs whether or not its memory could be copied.
    Effect.catch((cause) =>
      Effect.logWarning("Could not keep a copy of a bot's memory.").pipe(
        Effect.annotateLogs({ cause }),
      ),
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

  const ALLOWED_ICON_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"]);
  const writeIcon: BotMemory["Service"]["writeIcon"] = Effect.fn("BotMemory.writeIcon")(
    function* (input) {
      const ext = path.extname(input.filename.trim()).toLowerCase();
      if (!ALLOWED_ICON_EXTS.has(ext)) {
        return yield* new BotError({
          message: "Unsupported image format. Use PNG, JPG, WebP, GIF, or SVG.",
          botId: input.botId,
        });
      }
      const cleaned = input.contentBase64.replace(/^data:[^;]+;base64,/, "").replaceAll(/\s+/g, "");
      const bytes = Buffer.from(cleaned, "base64");
      if (bytes.byteLength === 0) {
        return yield* new BotError({
          message: "Image file is empty.",
          botId: input.botId,
        });
      }
      if (bytes.byteLength > BOT_ICON_MAX_BYTES) {
        return yield* new BotError({
          message: "Image is too large. Choose an image under 512 KB.",
          botId: input.botId,
        });
      }
      return yield* withBotLock(
        input.botId,
        Effect.gen(function* () {
          const iconDir = path.join(homeDir(input.botId), ".t3");
          yield* fs
            .makeDirectory(iconDir, { recursive: true })
            .pipe(
              Effect.mapError((cause) =>
                fileError("Could not prepare the bot's icon folder.", input.botId, cause),
              ),
            );
          const existing = yield* fs
            .readDirectory(iconDir)
            .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<string>));
          for (const entry of existing) {
            if (entry.startsWith("bot-icon-")) {
              yield* fs.remove(path.join(iconDir, entry), { force: true }).pipe(Effect.ignore);
            }
          }
          const now = yield* Clock.currentTimeMillis;
          const relativeName = `.t3/bot-icon-${now}${ext}`;
          const targetPath = path.join(homeDir(input.botId), relativeName);
          yield* fs
            .writeFile(targetPath, new Uint8Array(bytes))
            .pipe(
              Effect.mapError((cause) =>
                fileError("Could not save the bot icon.", input.botId, cause),
              ),
            );
          return ProjectFaviconPath.make(relativeName);
        }),
      );
    },
  );

  const copyFromBot: BotMemory["Service"]["copyFromBot"] = Effect.fn("BotMemory.copyFromBot")(
    function* (input) {
      if (input.sourceBotId === input.targetBotId) return;
      if (!input.includeSoul && !input.includeMemory) return;
      const copyOneFile = Effect.fn("BotMemory.copyOneFile")(function* (relativePath: string) {
        const sourcePath = path.join(homeDir(input.sourceBotId), relativePath);
        if (!(yield* fs.exists(sourcePath))) return;
        const contents = yield* fs.readFileString(sourcePath);
        const targetPath = path.join(homeDir(input.targetBotId), relativePath);
        yield* fs.makeDirectory(path.dirname(targetPath), { recursive: true });
        yield* fs.writeFileString(targetPath, contents);
      });
      const [firstId, secondId] =
        input.sourceBotId < input.targetBotId
          ? [input.sourceBotId, input.targetBotId]
          : [input.targetBotId, input.sourceBotId];
      yield* withBotLock(
        firstId,
        withBotLock(
          secondId,
          Effect.gen(function* () {
            if (input.includeSoul) {
              yield* copyOneFile(BOT_SOUL_PATH);
            }
            if (input.includeMemory) {
              yield* copyOneFile(BOT_MEMORY_PATH);
              yield* copyOneFile(BOT_USER_PATH);
              const sourceNotesDir = path.join(homeDir(input.sourceBotId), NOTES_FOLDER);
              if (yield* fs.exists(sourceNotesDir)) {
                const entries = yield* fs
                  .readDirectory(sourceNotesDir)
                  .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<string>));
                for (const entry of entries) {
                  if (!entry.endsWith(".md")) continue;
                  yield* copyOneFile(path.join(NOTES_FOLDER, entry));
                }
              }
            }
          }).pipe(
            Effect.mapError((cause) =>
              fileError("Could not copy memory from the source bot.", input.targetBotId, cause),
            ),
          ),
        ),
      );
    },
  );

  return BotMemory.of({
    homeDir,
    writeHome,
    claimHome,
    removeHome,
    snapshotMemory,
    readFile,
    writeFile,
    appendLine,
    replaceLine,
    listTopics,
    readTopic,
    writeTopic,
    search,
    writeIcon,
    copyFromBot,
  });
});

export const layer = Layer.effect(BotMemory, make);
