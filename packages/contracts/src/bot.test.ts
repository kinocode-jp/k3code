import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  BOT_MEMORY_PATH,
  BOT_SOUL_PATH,
  BOT_TAG_PREFIX,
  botIdOfTags,
  botTag,
  isBotTag,
  isBotThread,
} from "./bot.ts";
import { ThreadId } from "./baseSchemas.ts";
import { isOlderSettledThreadShell } from "./orchestrationV2.ts";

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

  it("identifies bot threads by tag or bot home project", () => {
    const botProjectKeys = new Set(["env:1:project:bot-home"]);
    expect(
      isBotThread(
        {
          environmentId: "env:1",
          projectId: "project:bot-home",
        },
        botProjectKeys,
      ),
    ).toBe(true);
    expect(
      isBotThread(
        {
          environmentId: "env:1",
          projectId: "project:other",
          source: { tags: ["bot:orca"] },
        },
        botProjectKeys,
      ),
    ).toBe(true);
    expect(
      isBotThread(
        {
          environmentId: "env:1",
          projectId: "project:other",
          source: { tags: ["deploy"] },
        },
        botProjectKeys,
      ),
    ).toBe(false);
    expect(
      isBotThread(
        {
          environmentId: "env:2",
          projectId: "project:bot-home",
        },
        botProjectKeys,
      ),
    ).toBe(false);
    // Tag-only matches are limited to environments whose bots are shown separately.
    const botEnvs = new Set(["env:1"]);
    expect(
      isBotThread(
        {
          environmentId: "env:2",
          projectId: "project:other",
          source: { tags: ["bot:orca"] },
        },
        botProjectKeys,
        botEnvs,
      ),
    ).toBe(false);
    expect(
      isBotThread(
        {
          environmentId: "env:1",
          projectId: "project:other",
          source: { tags: ["bot:orca"] },
        },
        botProjectKeys,
        botEnvs,
      ),
    ).toBe(true);
  });

  it("excludes bot-tagged threads from older settled counts", () => {
    const lineage = {
      rootThreadId: ThreadId.make("thread:1"),
      parentThreadId: null,
      relationshipToParent: null,
    } as const;
    const settledAt = DateTime.makeUnsafe("2026-01-01T00:00:00.000Z");
    const beforeMs = Date.parse("2026-02-01T00:00:00.000Z");

    expect(
      isOlderSettledThreadShell(
        { lineage, settledOverride: "settled", settledAt, tags: ["deploy"] },
        beforeMs,
      ),
    ).toBe(true);
    expect(
      isOlderSettledThreadShell(
        { lineage, settledOverride: "settled", settledAt, tags: ["bot:orca"] },
        beforeMs,
      ),
    ).toBe(false);
    expect(
      isOlderSettledThreadShell(
        { lineage, settledOverride: "settled", settledAt, isBotTagged: true },
        beforeMs,
      ),
    ).toBe(false);
  });
});
