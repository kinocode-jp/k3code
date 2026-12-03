import {
  Bot,
  BotError,
  type BotDeleteInput,
  type BotDeleteResult,
  type BotId,
  type BotListResult,
  type BotUpsertInput,
  CommandId,
  ThreadId,
  botTag,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";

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
  created_by: Schema.String,
  creation_source: Schema.String,
  created_at: Schema.String,
  updated_at: Schema.String,
});

type BotRow = typeof BotRow.Type;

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
    readonly subscribeList: () => Stream.Stream<BotListResult, BotError>;
    readonly upsert: (input: BotUpsertInput) => Effect.Effect<{ bot: Bot }, BotError>;
    /** Removes the stored record and the tag on the bot's home thread. */
    readonly delete: (input: BotDeleteInput) => Effect.Effect<BotDeleteResult, BotError>;
  }
>()("t3/bots/BotService") {}

function botError(message: string, input?: { botId?: BotId; cause?: unknown }) {
  return new BotError({
    message,
    ...(input?.botId === undefined ? {} : { botId: input.botId }),
    ...(input?.cause === undefined ? {} : { cause: input.cause }),
  });
}

/** Rows a hand edit left undecodable are skipped, so a later schema change never fails the list. */
const decodeRow = (row: BotRow): Effect.Effect<Bot | null> =>
  decodeModelSelectionJson(row.model_selection_json).pipe(
    Effect.match({
      onFailure: () => null,
      onSuccess: (modelSelection) => ({
        id: row.bot_id as BotId,
        homeThreadId: row.home_thread_id as ThreadId,
        projectId: row.project_id as Bot["projectId"],
        name: row.name,
        ...(row.purpose === null ? {} : { purpose: row.purpose }),
        enabled: row.enabled !== 0,
        modelSelection,
        runtimeMode: row.runtime_mode as Bot["runtimeMode"],
        interactionMode: row.interaction_mode as Bot["interactionMode"],
        createdBy: row.created_by as Bot["createdBy"],
        creationSource: row.creation_source as Bot["creationSource"],
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }),
    }),
  );

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  // Notifications re-emit the full list; a slow subscriber needs only the newest dirty signal.
  const changesPubSub = yield* PubSub.sliding<void>(1);

  const notifyChanged = PubSub.publish(changesPubSub, undefined).pipe(Effect.asVoid);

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
        created_by,
        creation_source,
        created_at,
        updated_at
      FROM bots
      WHERE bot_id = ${id}
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError((cause) => botError("Could not read the bot.", { botId: id, cause }),
      ),
    );

  /** A row some other bot already claims as its home, which is what makes a re-create collide. */
  const homeOwner = (threadId: ThreadId) =>
    sql<{ bot_id: string }>`
      SELECT bot_id FROM bots WHERE home_thread_id = ${threadId}
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.map((rows) => (rows.length === 0 ? null : (rows[0]!.bot_id as BotId))),
      Effect.mapError((cause) =>
        botError("Could not read the bot's home thread.", { cause }),
      ),
    );

  const list: BotService["Service"]["list"] = () =>
    selectAllRows().pipe(
      Effect.flatMap((rows) => Effect.forEach(rows, (row) => decodeRow(row), { concurrency: 1 })),
      Effect.map((bots) => ({
        bots: bots.flatMap((bot) => (bot === null ? [] : [bot])),
      })),
      Effect.mapError((cause) => botError("Could not list bots.", { cause })),
    );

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

  const upsert: BotService["Service"]["upsert"] = Effect.fn("BotService.upsert")(function* (input) {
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
    const modelSelection = input.modelSelection ?? shell.modelSelection;
    const now = DateTime.formatIso(DateTime.toUtc(DateTime.nowUnsafe()));

    // One thread is at most one bot's home. A save that names a home another bot owns is a
    // mistake worth refusing, not a constraint violation the caller has to decode.
    const owner = yield* homeOwner(homeThreadId);
    if (owner !== null && owner !== input.id) {
      return yield* botError("That thread is already another bot's home.", { botId: input.id });
    }

    const previousHome =
      existing === undefined ? null : (existing.home_thread_id as ThreadId);
    const movedHome = previousHome !== null && previousHome !== homeThreadId;

    const write = existing === undefined
      ? sql`
          INSERT INTO bots (
            bot_id, home_thread_id, project_id, name, purpose, enabled,
            model_selection_json, runtime_mode, interaction_mode,
            created_by, creation_source, created_at, updated_at
          ) VALUES (
            ${input.id}, ${homeThreadId}, ${shell.projectId}, ${name}, ${purpose},
            ${input.enabled ? 1 : 0}, ${encodeModelSelectionJson(modelSelection)},
            ${shell.runtimeMode}, ${shell.interactionMode}, 'user', 'web', ${now}, ${now}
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
            Effect.fail(botError("Could not save the bot.", { botId: input.id, cause }),
            ),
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
    yield* notifyChanged;
    return { bot };
  });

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
      // The home thread keeps its messages; only the bot tag comes off it.
      yield* setBotTag(input.id, existing.home_thread_id as ThreadId, false).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Could not untag a deleted bot's thread; a later save repairs it.").pipe(
            Effect.annotateLogs({ botId: input.id, cause }),
          ),
        ),
      );
      yield* notifyChanged;
      return { deleted: true };
    },
  );

  return BotService.of({
    list,
    subscribeList,
    upsert,
    delete: deleteBot,
  });
});

export const layer = Layer.effect(BotService, make);
