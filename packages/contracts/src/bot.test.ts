import { describe, expect, it } from "vite-plus/test";

import {
  BOT_MEMORY_PATH,
  BOT_SOUL_PATH,
  BOT_TAG_PREFIX,
  botIdOfTags,
  botTag,
  isBotTag,
} from "./bot.ts";

describe("bot tags", () => {
  it("uses one prefix for every bot", () => {
    expect(botTag("orca")).toBe(`${BOT_TAG_PREFIX}orca`);
  });

  it("reads a bot id from the first bot tag on a thread", () => {
    expect(botIdOfTags(["deploy", "bot:orca"])).toBe("orca");
    expect(botIdOfTags(["bot:scout", "bot:orca"])).toBe("scout");
  });

  it("treats a thread with no bot tag as no bot", () => {
    expect(botIdOfTags(undefined)).toBeNull();
    expect(botIdOfTags([])).toBeNull();
    expect(botIdOfTags(["deploy", "nightly"])).toBeNull();
  });

  it("rejects malformed tags instead of inventing an id", () => {
    expect(botIdOfTags(["bot:"])).toBeNull();
    expect(botIdOfTags(["bot:has space"])).toBeNull();
    expect(isBotTag("bot:")).toBe(false);
    expect(isBotTag("bots:orca")).toBe(false);
  });

  it("keeps the bot's files where a reader looks for them", () => {
    expect(BOT_SOUL_PATH).toBe("SOUL.md");
    expect(BOT_MEMORY_PATH).toBe("MEMORY.md");
  });
});
