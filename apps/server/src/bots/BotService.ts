import {
  BOT_SOUL_PATH,
  Bot,
  BotBrowserProfileId,
  BotCollaborationPolicy,
  BotError,
  type BotCreateInput,
  type BotDeleteInput,
  type BotDeleteResult,
  type BotIconUploadInput,
  type BotIconUploadResult,
  type BotId,
  type BotListResult,
  type BotUpsertInput,
  type BrowserProfileId,
  CommandId,
  DEFAULT_BOT_COLLABORATION_POLICY,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  INCOGNITO_BROWSER_PROFILE_ID,
  ProjectId,
  ScheduledTaskId,
  ThreadId,
  botIdOfTags,
  botOfThread,
  botLookAroundTaskId,
  botReflectTaskId,
  botTag,
} from "@t3tools/contracts";
import { OrchestratorV2 } from "../orchestration-v2/Orchestrator.ts";
import { truncate } from "@t3tools/shared/String";
import { isLegacyGuideSoul } from "@t3tools/shared/k3GuideBot";
import * as Semaphore from "effect/Semaphore";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { ProjectService } from "../project/ProjectService.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import { BotMemory } from "./BotMemory.ts";
import { BotSkillService } from "./BotSkillService.ts";

const BotRow = Schema.Struct({
  bot_id: Schema.String,
  home_thread_id: Schema.String,
  project_id: Schema.String,
  name: Schema.String,
  purpose: Schema.NullOr(Schema.String),
  enabled: Schema.Number,
  model_selection_json: Schema.String,
  runtime_mode: Schema.String,
  interaction_mode: Schema.String,
  browser_profile_id: Schema.NullOr(Schema.String),
  collaboration_policy: Schema.optional(Schema.NullOr(Schema.String)),
  allowed_caller_bot_ids_json: Schema.optional(Schema.NullOr(Schema.String)),
  setup_guide: Schema.NullOr(Schema.Number),
  shared_skills_enabled: Schema.optional(Schema.NullOr(Schema.Number)),
  created_by: Schema.String,
  creation_source: Schema.String,
  created_at: Schema.String,
  updated_at: Schema.String,
});

type BotRow = typeof BotRow.Type;

const decodeStringArrayJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);
const encodeStringArrayJson = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const isCollaborationPolicy = Schema.is(BotCollaborationPolicy);

const decodeModelSelectionJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Bot.fields.modelSelection),
);
const encodeModelSelectionJson = Schema.encodeSync(
  Schema.fromJsonString(Bot.fields.modelSelection),
);

/**
 * Bots are threads tagged `bot:<id>`, so the thread collection already owns their messages, runs
 * and worktrees. This service owns only what the tag cannot carry: which thread is the bot's home,
 * and the settings a new conversation from it starts with.
 */
export class BotService extends Context.Service<
  BotService,
  {
    readonly list: () => Effect.Effect<BotListResult, BotError>;
    readonly getById: (id: BotId) => Effect.Effect<Bot | null, BotError>;
    readonly subscribeList: () => Stream.Stream<BotListResult, BotError>;
    /**
     * Makes a bot from nothing: its home folder, the project that folder is, and the home thread
     * in it. The folders it is given become that project's, so its agent can work in them.
     */
    readonly create: (input: BotCreateInput) => Effect.Effect<{ bot: Bot }, BotError>;
    readonly upsert: (input: BotUpsertInput) => Effect.Effect<{ bot: Bot }, BotError>;
    /** Removes the stored record and the tag on the bot's home thread. */
    readonly delete: (input: BotDeleteInput) => Effect.Effect<BotDeleteResult, BotError>;
    /** Resolves which bot owns `threadId`, if any. */
    readonly resolveBotForThread: (threadId: ThreadId) => Effect.Effect<Bot | null>;
    /** Returns the pinned persistent browser profile for a bot thread, or null when unpinned. */
    readonly resolveBrowserProfileForThread: (
      threadId: ThreadId,
    ) => Effect.Effect<BrowserProfileId | null>;
    /** Saves a custom icon image in the bot's home folder and binds it to the bot's project. */
    readonly uploadIcon: (
      input: BotIconUploadInput,
    ) => Effect.Effect<BotIconUploadResult, BotError>;
  }
>()("t3/bots/BotService") {}

const isBotError = Schema.is(BotError);
const isValidBotBrowserProfileId = Schema.is(BotBrowserProfileId);

function normalizePinnedProfile(value: string | null | undefined): BrowserProfileId | null {
  if (!value) return null;
  const trimmed = value.trim();
  return isValidBotBrowserProfileId(trimmed) ? trimmed : null;
}

function botError(message: string, input?: { botId?: BotId; cause?: unknown }) {
  return new BotError({
    message,
    ...(input?.botId === undefined ? {} : { botId: input.botId }),
    ...(input?.cause === undefined ? {} : { cause: input.cause }),
  });
}

/** Rows a hand edit left undecodable are skipped, so a later schema change never fails the list. */
// Per-row decoder covered by the enclosing BotService.list / getById / upsert span.
const decodeBot = Effect.fnUntraced(function* (row: BotRow): Effect.fn.Return<Bot | null> {
  const modelSelection = yield* decodeModelSelectionJson(row.model_selection_json).pipe(
    Effect.orElseSucceed(() => null),
  );
  if (modelSelection === null) return null;
  const browserProfileId = normalizePinnedProfile(row.browser_profile_id);
  const collaborationPolicy =
    row.collaboration_policy && isCollaborationPolicy(row.collaboration_policy)
      ? row.collaboration_policy
      : DEFAULT_BOT_COLLABORATION_POLICY;
  const allowedCallerBotIds =
    row.allowed_caller_bot_ids_json != null
      ? ((yield* decodeStringArrayJson(row.allowed_caller_bot_ids_json).pipe(
          Effect.orElseSucceed(() => [] as ReadonlyArray<string>),
        )) as ReadonlyArray<BotId>)
      : ([] as ReadonlyArray<BotId>);
  const sharedSkillsEnabled =
    row.shared_skills_enabled === undefined || row.shared_skills_enabled === null
      ? true
      : row.shared_skills_enabled !== 0;
  return {
    id: row.bot_id as BotId,
    homeThreadId: row.home_thread_id as ThreadId,
    projectId: row.project_id as Bot["projectId"],
    name: row.name,
    ...(row.purpose === null ? {} : { purpose: row.purpose }),
    enabled: row.enabled !== 0,
    modelSelection,
    runtimeMode: row.runtime_mode as Bot["runtimeMode"],
    interactionMode: row.interaction_mode as Bot["interactionMode"],
    ...(browserProfileId === null ? {} : { browserProfileId }),
    collaborationPolicy,
    allowedCallerBotIds,
    setupGuide: row.setup_guide === 1,
    sharedSkillsEnabled,
    createdBy: row.created_by as Bot["createdBy"],
    creationSource: row.creation_source as Bot["creationSource"],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
});

export const make = Effect.fnUntraced(function* ({
  threads,
  memory,
  skills,
  projects,
  scheduledTasks,
}: {
  readonly threads: Pick<
    ThreadManagementService.ThreadManagementService["Service"],
    "getThreadShell" | "dispatch"
  >;
  readonly memory: Pick<
    BotMemory["Service"],
    "homeDir" | "claimHome" | "writeHome" | "removeHome"
  > & {
    readonly readFile?: BotMemory["Service"]["readFile"];
    readonly writeIcon?: BotMemory["Service"]["writeIcon"] | undefined;
    readonly copyFromBot?: BotMemory["Service"]["copyFromBot"] | undefined;
  };
  readonly skills?:
    | (Pick<BotSkillService["Service"], "syncHomeSkills"> & {
        readonly copyBotSkills?: BotSkillService["Service"]["copyBotSkills"] | undefined;
      })
    | undefined;
  readonly projects: Pick<ProjectService["Service"], "getById" | "create" | "update" | "delete">;
  readonly scheduledTasks: Pick<ScheduledTaskService.ScheduledTaskService["Service"], "delete">;
}) {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  // Notifications re-emit the full list; a slow subscriber needs only the newest dirty signal.
  const changesPubSub = yield* PubSub.sliding<void>(1);

  const notifyChanged = PubSub.publish(changesPubSub, undefined).pipe(Effect.asVoid);

  const decodeRow = Effect.fnUntraced(function* (row: BotRow) {
    const bot = yield* decodeBot(row);
    if (!bot || row.setup_guide !== null || !memory.readFile) return bot;
    const soul = yield* memory
      .readFile(bot.id, BOT_SOUL_PATH)
      .pipe(Effect.orElseSucceed(() => null));
    if (!soul) return bot;
    const setupGuide = soul.exists && isLegacyGuideSoul(soul.contents);
    yield* sql`UPDATE bots SET setup_guide = ${setupGuide ? 1 : 0}
       WHERE bot_id = ${bot.id} AND setup_guide IS NULL`.pipe(Effect.ignore);
    return { ...bot, setupGuide };
  });

  const selectAllRows = () =>
    sql<BotRow>`
      SELECT
        bot_id,
        home_thread_id,
        project_id,
        name,
        purpose,
        enabled,
        model_selection_json,
        runtime_mode,
        interaction_mode,
        browser_profile_id,
        collaboration_policy,
        allowed_caller_bot_ids_json,
        shared_skills_enabled, setup_guide,
        created_by,
        creation_source,
        created_at,
        updated_at
      FROM bots
      ORDER BY created_at ASC, bot_id ASC
    `.pipe(NodeSqliteClient.readOnly);

  const rowsFor = (id: BotId) =>
    sql<BotRow>`
      SELECT
        bot_id,
        home_thread_id,
        project_id,
        name,
        purpose,
        enabled,
        model_selection_json,
        runtime_mode,
        interaction_mode,
        browser_profile_id,
        collaboration_policy,
        allowed_caller_bot_ids_json,
        shared_skills_enabled, setup_guide,
        created_by,
        creation_source,
        created_at,
        updated_at
      FROM bots
      WHERE bot_id = ${id}
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError((cause) => botError("Could not read the bot.", { botId: id, cause })),
    );

  /** A row some other bot already claims as its home, which is what makes a re-create collide. */
  const homeOwner = (threadId: ThreadId) =>
    sql<{ bot_id: string }>`
      SELECT bot_id FROM bots WHERE home_thread_id = ${threadId}
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.map((rows) => (rows.length === 0 ? null : (rows[0]!.bot_id as BotId))),
      Effect.mapError((cause) => botError("Could not read the bot's home thread.", { cause })),
    );

  const list: BotService["Service"]["list"] = () =>
    selectAllRows().pipe(
      Effect.flatMap((rows) => Effect.forEach(rows, (row) => decodeRow(row), { concurrency: 1 })),
      Effect.map((bots) => ({
        bots: bots.flatMap((bot) => (bot === null ? [] : [bot])),
      })),
      Effect.mapError((cause) => botError("Could not list bots.", { cause })),
    );

  const getById: BotService["Service"]["getById"] = Effect.fn("BotService.getById")(function* (id) {
    const [row] = yield* rowsFor(id);
    if (row === undefined) return null;
    return yield* decodeRow(row);
  });

  const subscribeList: BotService["Service"]["subscribeList"] = () =>
    Stream.unwrap(
      Effect.gen(function* () {
        // Subscribe before reading, so a change made in between is not lost.
        const subscription = yield* PubSub.subscribe(changesPubSub);
        return Stream.concat(
          Stream.fromEffect(list()),
          Stream.fromSubscription(subscription).pipe(Stream.mapEffect(() => list())),
        );
      }),
    );

  /**
   * Marks or unmarks a thread as a bot's home. The command id comes from the server so a retry of
   * the same save writes the same tag change rather than a second one.
   */
  const setBotTag = (botId: BotId, threadId: ThreadId, tagged: boolean) =>
    random.uuidV4().pipe(
      Effect.flatMap((id) =>
        threads.dispatch({
          type: "thread.tag.set",
          commandId: CommandId.make(id),
          threadId,
          tag: botTag(botId),
          tagged,
        }),
      ),
      Effect.mapError((cause) => botError("Could not tag the bot's thread.", { botId, cause })),
    );

  const commandId = random.uuidV4().pipe(Effect.map((id) => CommandId.make(id)));

  /** A bot's own project carries its name; a project it only lives in keeps its own. */
  const renameHomeProject = Effect.fn("BotService.renameHomeProject")(function* (bot: Bot) {
    const project = yield* projects.getById(bot.projectId);
    if (Option.isNone(project) || project.value.workspaceRoot !== memory.homeDir(bot.id)) return;
    yield* projects.update({
      commandId: yield* commandId,
      projectId: bot.projectId,
      title: bot.name,
    });
  });

  const upsert = Effect.fn("BotService.upsert")(function* (
    input: BotUpsertInput & { readonly setupGuide?: true },
  ) {
    const [existing] = yield* rowsFor(input.id);

    // A bot's first save names the thread that becomes its home, so the tag and the record
    // start together; a later save edits settings on that home.
    const homeThreadId = (input.homeThreadId ??
      existing?.home_thread_id ??
      null) as ThreadId | null;
    if (homeThreadId === null) {
      return yield* botError("A bot needs a home thread.", { botId: input.id });
    }

    const shell = yield* threads
      .getThreadShell(homeThreadId)
      .pipe(
        Effect.mapError((cause) =>
          botError("Could not read the bot's thread.", { botId: input.id, cause }),
        ),
      );
    if (shell === null || shell.deletedAt !== null) {
      return yield* botError("That thread no longer exists.", { botId: input.id });
    }

    const name = input.name ?? existing?.name ?? shell.title;
    const purpose = input.purpose === undefined ? (existing?.purpose ?? null) : input.purpose;
    const browserProfileId =
      input.browserProfileId === undefined
        ? (existing?.browser_profile_id ?? null)
        : input.browserProfileId;
    if (browserProfileId === INCOGNITO_BROWSER_PROFILE_ID) {
      return yield* botError("Cannot pin the incognito browser profile to a bot.", {
        botId: input.id,
      });
    }
    const storedModelSelection =
      existing === undefined
        ? null
        : yield* decodeModelSelectionJson(existing.model_selection_json).pipe(
            Effect.orElseSucceed(() => null),
          );
    // A save that names no model keeps the bot's own; only a new bot takes its thread's.
    const modelSelection = input.modelSelection ?? storedModelSelection ?? shell.modelSelection;
    const runtimeMode = input.runtimeMode ?? existing?.runtime_mode ?? shell.runtimeMode;
    const collaborationPolicy =
      input.collaborationPolicy ??
      (existing?.collaboration_policy && isCollaborationPolicy(existing.collaboration_policy)
        ? existing.collaboration_policy
        : DEFAULT_BOT_COLLABORATION_POLICY);
    const allowedCallerBotIdsJson =
      input.allowedCallerBotIds !== undefined
        ? encodeStringArrayJson([...new Set(input.allowedCallerBotIds)])
        : (existing?.allowed_caller_bot_ids_json ?? "[]");
    const sharedSkillsEnabled =
      input.sharedSkillsEnabled ??
      (existing?.shared_skills_enabled === undefined || existing?.shared_skills_enabled === null
        ? true
        : existing.shared_skills_enabled !== 0);
    const now = DateTime.formatIso(yield* DateTime.now);

    // One thread is at most one bot's home. A save that names a home another bot owns is a
    // mistake worth refusing, not a constraint violation the caller has to decode.
    const owner = yield* homeOwner(homeThreadId);
    if (owner !== null && owner !== input.id) {
      return yield* botError("That thread is already another bot's home.", { botId: input.id });
    }

    const previousHome = existing === undefined ? null : (existing.home_thread_id as ThreadId);
    const movedHome = previousHome !== null && previousHome !== homeThreadId;

    const write =
      existing === undefined
        ? sql`
          INSERT INTO bots (
            bot_id, home_thread_id, project_id, name, purpose, enabled,
            model_selection_json, runtime_mode, interaction_mode, browser_profile_id,
            collaboration_policy, allowed_caller_bot_ids_json, shared_skills_enabled, setup_guide,
            created_by, creation_source, created_at, updated_at
          ) VALUES (
            ${input.id}, ${homeThreadId}, ${shell.projectId}, ${name}, ${purpose},
            ${input.enabled ? 1 : 0}, ${encodeModelSelectionJson(modelSelection)},
            ${runtimeMode}, ${shell.interactionMode}, ${browserProfileId},
            ${collaborationPolicy}, ${allowedCallerBotIdsJson}, ${sharedSkillsEnabled ? 1 : 0}, ${input.setupGuide ? 1 : 0},
            'user', 'web', ${now}, ${now}
          )
        `
        : sql`
          UPDATE bots SET
            home_thread_id = ${homeThreadId},
            project_id = ${shell.projectId},
            name = ${name},
            purpose = ${purpose},
            enabled = ${input.enabled ? 1 : 0},
            model_selection_json = ${encodeModelSelectionJson(modelSelection)},
            runtime_mode = ${runtimeMode},
            browser_profile_id = ${browserProfileId},
            collaboration_policy = ${collaborationPolicy},
            allowed_caller_bot_ids_json = ${allowedCallerBotIdsJson},
            shared_skills_enabled = ${sharedSkillsEnabled ? 1 : 0},
            updated_at = ${now}
          WHERE bot_id = ${input.id}
        `;

    // The tag goes on before the record and comes off again if the write fails, so a retry finds
    // a clean thread instead of a tag with no record behind it.
    const alreadyTagged = existing !== undefined && !movedHome;
    if (!alreadyTagged) yield* setBotTag(input.id, homeThreadId, true);

    yield* write.pipe(
      Effect.catch((cause) =>
        (alreadyTagged ? Effect.void : setBotTag(input.id, homeThreadId, false)).pipe(
          Effect.andThen(
            Effect.fail(botError("Could not save the bot.", { botId: input.id, cause })),
          ),
        ),
      ),
    );

    // A bot that moved home leaves its old thread behind as an ordinary thread.
    if (movedHome && previousHome !== null) {
      yield* setBotTag(input.id, previousHome, false).pipe(Effect.catch(() => Effect.void));
    }

    const [row] = yield* rowsFor(input.id);
    const bot = row === undefined ? null : yield* decodeRow(row);
    if (bot === null) return yield* botError("Could not read the saved bot.", { botId: input.id });
    // The instruction file names the bot, so it is written again on every save. A bot whose
    // folder could not be written still exists; its next save tries again.
    yield* memory
      .writeHome({
        botId: bot.id,
        name: bot.name,
        purpose: bot.purpose ?? null,
        browserProfileId: bot.browserProfileId ?? null,
      })
      .pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Could not write a bot's home folder.").pipe(
            Effect.annotateLogs({ botId: bot.id, cause }),
          ),
        ),
      );
    if (skills !== undefined) {
      yield* skills
        .syncHomeSkills(bot.id, bot.sharedSkillsEnabled)
        .pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Could not sync a bot's skills.").pipe(
              Effect.annotateLogs({ botId: bot.id, cause }),
            ),
          ),
        );
    }
    if (existing !== undefined && existing.name !== bot.name) {
      yield* renameHomeProject(bot).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Could not rename a bot's project.").pipe(
            Effect.annotateLogs({ botId: bot.id, cause }),
          ),
        ),
      );
    }
    yield* notifyChanged;
    return { bot };
  });

  const createNew: BotService["Service"]["create"] = Effect.fn("BotService.create")(
    function* (input) {
      if (input.browserProfileId === INCOGNITO_BROWSER_PROFILE_ID) {
        return yield* botError("Cannot pin the incognito browser profile to a bot.");
      }
      if (input.inheritFrom !== undefined) {
        const sourceBot = yield* getById(input.inheritFrom.sourceBotId);
        if (sourceBot === null) {
          return yield* botError("Source bot to inherit from was not found.", {
            botId: input.inheritFrom.sourceBotId,
          });
        }
      }
      const slug = input.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 24);
      const botId =
        `${slug.length === 0 ? "bot" : slug}-${(yield* random.uuidV4()).slice(0, 6)}` as BotId;
      const projectId = ProjectId.make(yield* random.uuidV4());
      const threadId = ThreadId.make(yield* random.uuidV4());
      const purpose = input.purpose ?? null;

      // Outside the cleanup below: a folder this bot did not make is never this bot's to remove.
      yield* memory.claimHome(botId);
      const made = yield* Effect.gen(function* () {
        // The files go in first, so the bot's first turn already finds its instructions.
        yield* memory.writeHome({
          botId,
          name: input.name,
          purpose,
          soul: input.soul,
          browserProfileId: input.browserProfileId ?? null,
        });
        if (input.inheritFrom !== undefined) {
          if (
            (input.inheritFrom.soul || input.inheritFrom.memory) &&
            memory.copyFromBot !== undefined
          ) {
            yield* memory.copyFromBot({
              sourceBotId: input.inheritFrom.sourceBotId,
              targetBotId: botId,
              includeSoul: input.inheritFrom.soul,
              includeMemory: input.inheritFrom.memory,
            });
          }
          if (input.inheritFrom.skills && skills?.copyBotSkills !== undefined) {
            yield* skills.copyBotSkills({
              sourceBotId: input.inheritFrom.sourceBotId,
              targetBotId: botId,
            });
          }
        }
        yield* projects.create({
          commandId: yield* commandId,
          projectId,
          title: input.name,
          workspaceRoot: memory.homeDir(botId),
          createWorkspaceRootIfMissing: true,
          trackedFolders: input.folders,
        });
        return yield* Effect.gen(function* () {
          yield* threads.dispatch({
            type: "thread.create",
            commandId: yield* commandId,
            threadId,
            projectId,
            title: "New thread",
            modelSelection: input.modelSelection,
            runtimeMode: input.runtimeMode,
            interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
            branch: null,
            worktreePath: null,
            createdBy: "user",
            creationSource: "web",
          });
          return yield* upsert({
            ...(input.setupGuide ? { setupGuide: true as const } : {}),
            id: botId,
            homeThreadId: threadId,
            name: input.name,
            ...(purpose === null ? {} : { purpose }),
            enabled: true,
            modelSelection: input.modelSelection,
            runtimeMode: input.runtimeMode,
            ...(input.browserProfileId === undefined
              ? {}
              : { browserProfileId: input.browserProfileId }),
            ...(input.collaborationPolicy === undefined
              ? {}
              : { collaborationPolicy: input.collaborationPolicy }),
            ...(input.allowedCallerBotIds === undefined
              ? {}
              : { allowedCallerBotIds: input.allowedCallerBotIds }),
            ...(input.sharedSkillsEnabled === undefined
              ? {}
              : { sharedSkillsEnabled: input.sharedSkillsEnabled }),
          });
        }).pipe(
          // A bot that did not come to be leaves no project behind for its owner to wonder about.
          Effect.tapError(() =>
            commandId.pipe(
              Effect.flatMap((id) => projects.delete({ commandId: id, projectId, force: true })),
              Effect.ignore,
            ),
          ),
        );
      }).pipe(
        // Nor a folder: the files went in before the project did, and any step after can fail.
        Effect.tapError(() => memory.removeHome(botId)),
      );
      return made;
    },
    Effect.mapError((cause) =>
      isBotError(cause) ? cause : botError("Could not create the bot.", { cause }),
    ),
  );

  const setupLock = Semaphore.makeUnsafe(1);
  const create: BotService["Service"]["create"] = (input) => {
    if (!input.setupGuide) return createNew(input);
    return setupLock.withPermits(1)(
      Effect.gen(function* () {
        const existing = (yield* list()).bots.find((bot) => bot.setupGuide);
        if (existing) return { bot: existing };
        // 旧ガイドの読み取りに失敗した場合も、未確認のまま新規作成しない。
        const [pending] = yield* sql<{ bot_id: string }>`SELECT bot_id FROM bots
          WHERE setup_guide IS NULL OR setup_guide = 1 LIMIT 1`.pipe(
          Effect.mapError((cause) => botError("Could not check the setup guide.", { cause })),
        );
        if (pending)
          return yield* botError("Could not verify the existing setup guide. Please retry.", {
            botId: pending.bot_id as BotId,
          });
        return yield* createNew(input);
      }),
    );
  };

  const deleteBot: BotService["Service"]["delete"] = Effect.fn("BotService.delete")(
    function* (input) {
      const [existing] = yield* rowsFor(input.id);
      if (existing === undefined) return { deleted: false };
      // The record goes first: a failed untag then leaves a thread still tagged as this bot,
      // which the next save or delete repairs, rather than a record with no tag.
      yield* sql`DELETE FROM bots WHERE bot_id = ${input.id}`.pipe(
        Effect.mapError((cause) =>
          botError("Could not delete the bot.", { botId: input.id, cause }),
        ),
      );
      // Look around is an ordinary scheduled task, and nothing would stop it once the bot's card is
      // gone: it would keep starting turns in the old home thread.
      yield* scheduledTasks
        .delete({ id: ScheduledTaskId.make(botLookAroundTaskId(input.id)) })
        .pipe(Effect.ignore);
      yield* scheduledTasks
        .delete({ id: ScheduledTaskId.make(botReflectTaskId(input.id)) })
        .pipe(Effect.ignore);
      // Its other conversations stop being a bot's too, so a later bot cannot inherit them.
      const others = yield* sql<{ thread_id: string }>`
        SELECT t.thread_id
        FROM orchestration_v2_projection_threads t, json_each(json_extract(t.payload_json, '$.tags')) tag
        WHERE tag.value = ${botTag(input.id)} AND t.thread_id <> ${existing.home_thread_id}
      `.pipe(
        NodeSqliteClient.readOnly,
        Effect.orElseSucceed(() => [] as ReadonlyArray<{ thread_id: string }>),
      );
      yield* Effect.forEach(
        others,
        (row) => setBotTag(input.id, row.thread_id as ThreadId, false).pipe(Effect.ignore),
        { discard: true },
      );
      // The home thread keeps its messages; only the bot tag comes off it.
      yield* setBotTag(input.id, existing.home_thread_id as ThreadId, false).pipe(
        Effect.catch((cause) =>
          Effect.logWarning(
            "Could not untag a deleted bot's thread; a later save repairs it.",
          ).pipe(Effect.annotateLogs({ botId: input.id, cause })),
        ),
      );
      yield* notifyChanged;
      return { deleted: true };
    },
  );

  /**
   * Resolves the bot that owns `threadId`.
   * Priority: (1) bot home thread, (2) `bot:<id>` tag on the thread, (3) single-bot home project.
   */
  const resolveBotForThread: BotService["Service"]["resolveBotForThread"] = Effect.fn(
    "BotService.resolveBotForThread",
  )(
    function* (threadId) {
      // 1. Direct match on the bot's home thread.
      const homeRows = yield* sql<BotRow>`
        SELECT
          bot_id, home_thread_id, project_id, name, purpose, enabled,
          model_selection_json, runtime_mode, interaction_mode, browser_profile_id,
          collaboration_policy, allowed_caller_bot_ids_json, shared_skills_enabled, setup_guide,
          created_by, creation_source, created_at, updated_at
        FROM bots
        WHERE home_thread_id = ${threadId}
        LIMIT 1
      `.pipe(NodeSqliteClient.readOnly);
      if (homeRows.length > 0) {
        return yield* decodeRow(homeRows[0]!);
      }

      // 2. Inspect thread projection safely (guarding against malformed JSON or non-array tags).
      const threadRows = yield* sql<{
        readonly project_id: string | null;
        readonly tags_json: string | null;
      }>`
        SELECT
          project_id,
          CASE
            WHEN json_valid(payload_json) AND json_type(payload_json, '$.tags') = 'array'
            THEN json_extract(payload_json, '$.tags')
            ELSE NULL
          END AS tags_json
        FROM orchestration_v2_projection_threads
        WHERE thread_id = ${threadId}
        LIMIT 1
      `.pipe(NodeSqliteClient.readOnly);
      const threadRow = threadRows[0];
      if (!threadRow) return null;

      if (threadRow.tags_json !== null) {
        const tags = yield* decodeStringArrayJson(threadRow.tags_json).pipe(
          Effect.orElseSucceed(() => [] as ReadonlyArray<string>),
        );
        const taggedBotId = botIdOfTags(tags);
        if (taggedBotId !== null) {
          return yield* getById(taggedBotId);
        }
      }

      // 3. Fallback only when the thread lives inside a single bot's own project.
      if (!threadRow.project_id) return null;
      const projectBots = yield* sql<BotRow>`
        SELECT
          bot_id, home_thread_id, project_id, name, purpose, enabled,
          model_selection_json, runtime_mode, interaction_mode, browser_profile_id,
          collaboration_policy, allowed_caller_bot_ids_json, shared_skills_enabled, setup_guide,
          created_by, creation_source, created_at, updated_at
        FROM bots
        WHERE project_id = ${threadRow.project_id}
        ORDER BY bot_id ASC
        LIMIT 2
      `.pipe(NodeSqliteClient.readOnly);
      if (projectBots.length !== 1) return null;
      return yield* decodeRow(projectBots[0]!);
    },
    Effect.orElseSucceed(() => null),
  );

  const resolveBrowserProfileForThread: BotService["Service"]["resolveBrowserProfileForThread"] =
    Effect.fn("BotService.resolveBrowserProfileForThread")(function* (threadId) {
      const bot = yield* resolveBotForThread(threadId);
      return bot?.browserProfileId ?? null;
    });

  const uploadIcon: BotService["Service"]["uploadIcon"] = Effect.fn("BotService.uploadIcon")(
    function* (input) {
      if (memory.writeIcon === undefined) {
        return yield* botError("Icon upload is not available.", { botId: input.botId });
      }
      const bot = yield* getById(input.botId);
      if (bot === null) {
        return yield* botError("Bot not found.", { botId: input.botId });
      }
      const faviconPath = yield* memory.writeIcon({
        botId: bot.id,
        filename: input.filename,
        contentBase64: input.contentBase64,
      });
      const now = yield* Clock.currentTimeMillis;
      const commandId = CommandId.make(`bot-icon:${bot.id}:${now}`);
      yield* projects
        .update({
          commandId,
          projectId: bot.projectId,
          faviconPath,
          projectIcon: null,
        })
        .pipe(
          Effect.mapError((cause) =>
            botError("Could not update the bot's icon.", { botId: bot.id, cause }),
          ),
        );
      return { faviconPath };
    },
  );

  return BotService.of({
    list,
    getById,
    subscribeList,
    create,
    upsert,
    delete: deleteBot,
    resolveBotForThread,
    resolveBrowserProfileForThread,
    uploadIcon,
  });
});

export const repairBotTitles = Effect.fn("BotService.repairBotTitles")(function* (
  bots: readonly Bot[],
) {
  if (!bots.length) return;
  const sql = yield* SqlClient.SqlClient;
  const orchestrator = yield* OrchestratorV2;
  const rows = yield* sql<{
    thread_id: string;
    project_id: string;
    title: string;
    tags: string | null;
    prompt: string | null;
    has_messages: number;
  }>`
    SELECT t.thread_id, t.project_id, t.title, json_extract(t.payload_json, '$.tags') AS tags,
      EXISTS (
        SELECT 1 FROM orchestration_v2_projection_messages m WHERE m.thread_id = t.thread_id
      ) AS has_messages,
      (
        SELECT substr(json_extract(m.payload_json, '$.text'), 1, 4096)
        FROM orchestration_v2_projection_messages m
        WHERE m.thread_id = t.thread_id AND m.role = 'user'
          AND json_extract(m.payload_json, '$.createdBy') = 'user'
          AND json_extract(m.payload_json, '$.workflowScript') IS NOT 1
          AND json_extract(m.payload_json, '$.scheduledTaskId') IS NULL
          AND trim(json_extract(m.payload_json, '$.text')) NOT IN ('', '/compact')
        ORDER BY m.created_at, m.message_id LIMIT 1
      ) AS prompt
    FROM orchestration_v2_projection_threads t
    WHERE t.deleted_at IS NULL AND t.title IN (SELECT name FROM bots)
      AND json_extract(t.payload_json, '$.titleRenamed') IS NULL
      AND json_extract(t.payload_json, '$.titleRegeneration') IS NULL
      AND json_extract(t.payload_json, '$.createdBy') = 'user'
  `.pipe(NodeSqliteClient.readOnly);
  for (const row of rows) {
    const threadId = ThreadId.make(row.thread_id);
    const tags = row.tags
      ? yield* decodeStringArrayJson(row.tags).pipe(
          Effect.orElseSucceed(() => [] as readonly string[]),
        )
      : [];
    const bot = botOfThread(bots, {
      id: threadId,
      projectId: ProjectId.make(row.project_id),
      source: { tags },
    });
    if (bot?.name !== row.title || (!row.prompt && row.has_messages)) continue;
    const title = row.prompt
      ? truncate(row.prompt.replace(/\s+/gu, " ").normalize("NFC"))
      : "New thread";
    if (!title || title === row.title) continue;
    yield* orchestrator
      .replaceBotPlaceholder(threadId, row.title, title)
      .pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Bot会話名を更新できませんでした", { threadId, cause }),
        ),
      );
  }
});
export const layer = Layer.effect(
  BotService,
  Effect.gen(function* () {
    const skills = yield* Effect.serviceOption(BotSkillService);
    const service = yield* make({
      threads: yield* ThreadManagementService.ThreadManagementService,
      memory: yield* BotMemory,
      ...(skills._tag === "Some" ? { skills: skills.value } : {}),
      projects: yield* ProjectService,
      scheduledTasks: yield* ScheduledTaskService.ScheduledTaskService,
    });
    yield* service.list().pipe(
      Effect.flatMap(({ bots }) => repairBotTitles(bots)),
      Effect.catch((cause) => Effect.logWarning("Bot会話名を確認できませんでした", { cause })),
    );
    return service;
  }),
);
