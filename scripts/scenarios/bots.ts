// Bots for scenarios, made through the server's own RPC so a scenario starts from real state
// instead of clicking through the create dialog. The dialog has its own scenario when it breaks.
import { BotId, ProviderInstanceId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { T3_HOME } from "../e2e.config.ts";
import { makeState, rpcClient, runPromise, type T3Thread } from "./t3.ts";

export interface ScenarioBot {
  readonly id: string;
  readonly name: string;
  /** The thread the bot opens on, in the shape `t3.open` takes. */
  readonly home: T3Thread;
  readonly remove: () => Promise<void>;
  /** The K3 home of the server the bot lives on. */
  readonly serverHome: string;
}

export interface ScenarioBotInput {
  readonly name: string;
  /** A dev replay recording: showcase, todo-list, approval, question, multi-turn, command-output. */
  readonly model: string;
  readonly runtimeMode: "approval-required" | "full-access";
}

/**
 * `origin` is `app.baseUrl` on the web, or `t3.server.origin` on a phone, and `home` is
 * `t3.server.home`: the server the open app talks to.
 */
export async function createBot(
  origin: string,
  input: ScenarioBotInput,
  home: string = T3_HOME,
): Promise<ScenarioBot> {
  const created = await runPromise(
    Effect.gen(function* () {
      const client = yield* rpcClient(home, origin);
      return yield* client["bots.create"]({
        name: input.name,
        modelSelection: { instanceId: ProviderInstanceId.make("devReplay"), model: input.model },
        runtimeMode: input.runtimeMode,
        folders: [],
      });
    }).pipe(Effect.scoped),
  );
  const { bot } = created;
  return {
    id: bot.id,
    name: bot.name,
    home: { threadId: bot.homeThreadId },
    serverHome: home,
    // The server outlives the test, so the next one must not see this bot.
    remove: () =>
      runPromise(
        Effect.gen(function* () {
          const client = yield* rpcClient(home, origin);
          yield* client["bots.delete"]({ id: bot.id });
        }).pipe(Effect.scoped),
      ),
  };
}

/**
 * Sends a message to the bot's home thread and returns once the turn has finished or is waiting
 * on an approval or an answer (exit code 2), which a scenario may want to start from.
 */
export async function sendToBot(bot: ScenarioBot, message: string): Promise<void> {
  await runPromise(
    makeState(bot.serverHome).cli(
      ["thread", "send", bot.home.threadId, message, "--wait", "--json"],
      [0, 2],
    ),
  );
}

/** What the server holds in one of the bot's files, to check what the app wrote. */
export async function readBotFile(bot: ScenarioBot, path: "SOUL.md" | "MEMORY.md", origin: string) {
  const read = await runPromise(
    Effect.gen(function* () {
      const client = yield* rpcClient(bot.serverHome, origin);
      return yield* client["bots.readFile"]({ id: BotId.make(bot.id), path });
    }).pipe(Effect.scoped),
  );
  return read.contents;
}
