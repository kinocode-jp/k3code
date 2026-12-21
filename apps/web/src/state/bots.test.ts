import { type Bot, type ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { botOfThread } from "./bots";

const bot = (id: string, projectId: string) => ({ id, projectId, name: id }) as unknown as Bot;

const thread = (projectId: string, tags?: ReadonlyArray<string>) => ({
  projectId: projectId as ProjectId,
  source: tags === undefined ? {} : { tags },
});

describe("botOfThread", () => {
  const bots = [bot("helper", "project:helper"), bot("release", "project:release")];

  it("takes every thread in a bot's own project as that bot's, tagged or not", () => {
    expect(botOfThread(bots, thread("project:helper"))?.id).toBe("helper");
    expect(botOfThread(bots, thread("project:release", ["pinned"]))?.id).toBe("release");
  });

  it("resolves a shared project by home or tag without guessing", () => {
    const shared = bots.map((b) => ({
      ...b,
      projectId: bots[0]!.projectId,
      homeThreadId: ThreadId.make(b.id),
    }));
    const tagged = thread("project:helper", ["bot:release"]);
    expect(botOfThread(shared, tagged)?.id).toBe("release");
    expect(botOfThread(shared, { ...tagged, id: ThreadId.make("helper") })?.id).toBe("helper");
    expect(botOfThread(shared, thread("project:helper"))).toBeNull();
    expect(botOfThread(bots, thread("project:helper", ["bot:deleted"]))).toBeNull();
  });

  it("falls back to the tag for a thread outside the bot's project", () => {
    expect(botOfThread(bots, thread("project:other", ["bot:release"]))?.id).toBe("release");
  });

  it("answers no bot for an ordinary thread, or a tag naming a bot that is gone", () => {
    expect(botOfThread(bots, thread("project:other"))).toBeNull();
    expect(botOfThread(bots, thread("project:other", ["bot:deleted"]))).toBeNull();
    expect(botOfThread(bots, { projectId: "project:other" as ProjectId })).toBeNull();
  });
});
