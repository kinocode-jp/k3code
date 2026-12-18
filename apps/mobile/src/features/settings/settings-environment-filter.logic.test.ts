import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { sharedHostTargets, toggleSettingsEnvironment } from "./settings-environment-filter.logic";

describe("settings selection across disconnected environments", () => {
  const a = EnvironmentId.make("a");
  const b = EnvironmentId.make("b");
  const c = EnvironmentId.make("c");
  const d = EnvironmentId.make("d");
  const all = [a, b, c, d].map((environmentId) => ({ environmentId }));
  const connected = all.filter((entry) => entry.environmentId !== b);

  it("targets all writable hosts except the one using individual settings", () => {
    const hosts = all.map((t) => ({
      ...t,
      serverConfig: { settings: { mobileSettingsOverride: t.environmentId === c } },
    }));
    expect(sharedHostTargets(hosts, new Set([a, b, c])).map((t) => t.environmentId)).toEqual([
      a,
      b,
    ]);
    expect(sharedHostTargets(hosts, new Set([c]))).toEqual([]);
  });
  it.each([
    {
      name: "keeps offline environments selected from All",
      selected: null,
      toggles: [c],
      expected: [a, b, d],
    },
  ])("$name", ({ selected, toggles, expected }) => {
    let next: ReadonlySet<EnvironmentId> | null = selected;
    for (const id of toggles) {
      next = toggleSettingsEnvironment(next, connected, id, all);
    }
    expect(next).toEqual(expected === null ? null : new Set(expected));
  });
});
