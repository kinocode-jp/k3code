import { BotId, EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { BotSettingsPage } from "../bots/useBotActions";

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeBotId = Schema.decodeUnknownOption(BotId);
const PAGES: readonly BotSettingsPage[] = ["settings", "history", "automations", "memory"];

export function validateBotSettingsSearch(raw: Record<string, unknown>): {
  botHost?: EnvironmentId | undefined;
  botId?: BotId | undefined;
  page?: BotSettingsPage | undefined;
} {
  // 不正な値は undefined を明示して、ルーターの search の合成に生の値を残さない。
  return {
    botHost: Option.getOrUndefined(decodeEnvironmentId(raw.botHost)),
    botId: Option.getOrUndefined(decodeBotId(raw.botId)),
    page: PAGES.find((page) => page === raw.page),
  };
}
