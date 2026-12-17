import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import { resolveSelectedModelUsageSummary } from "@t3tools/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";

import { m } from "../../i18n/messages";
import {
  deleteQuickPrompt,
  resolveQuickPrompts,
  resolveVisibleQuickPrompts,
  setQuickPromptEnabled,
  toStoredQuickPrompts,
  upsertQuickPrompt,
} from "./quickPrompts";

function makeProvider(overrides: Partial<ServerProvider>): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make("codex"),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    models: [],
    slashCommands: [],
    skills: [],
    version: "1.0.0",
    supports: {},
    ...overrides,
  } as unknown as ServerProvider;
}

describe("quickPrompts helpers", () => {
  it("resolves default quick prompts and honors global and per-item visibility", () => {
    const defaults = resolveQuickPrompts(undefined, m);
    expect(defaults.length).toBeGreaterThanOrEqual(5);
    expect(defaults.every((item) => item.enabled && item.isBuiltin)).toBe(true);

    const toggled = setQuickPromptEnabled(defaults, "tests", false);
    const stored = toStoredQuickPrompts(toggled);
    const visible = resolveVisibleQuickPrompts(true, stored, m);
    expect(visible.some((item) => item.id === "tests")).toBe(false);
    expect(visible.some((item) => item.id === "continue")).toBe(true);

    expect(resolveVisibleQuickPrompts(false, stored, m)).toEqual([]);
  });

  it("creates, edits, normalizes icons, and deletes prompts", () => {
    const base = resolveQuickPrompts(undefined, m);
    const created = upsertQuickPrompt(
      base,
      {
        label: "Lint",
        prompt: "Run lint and fix issues.",
        icon: "terminal",
      },
      "custom-lint",
    );
    expect(created.at(-1)).toMatchObject({
      id: "custom-lint",
      label: "Lint",
      prompt: "Run lint and fix issues.",
      icon: "terminal",
      enabled: true,
      isBuiltin: false,
    });

    const edited = upsertQuickPrompt(created, {
      id: "custom-lint",
      label: "Typecheck",
      prompt: "Run typecheck.",
      icon: "checkmark.circle",
    });
    expect(edited.find((item) => item.id === "custom-lint")?.label).toBe("Typecheck");

    const normalized = resolveQuickPrompts(
      [
        {
          id: "bad-icon",
          label: "Custom",
          prompt: "Do thing",
          icon: "not.a.valid.icon",
          enabled: true,
        },
      ],
      m,
    );
    expect(normalized[0]?.icon).toBe("bolt.circle");

    const deleted = deleteQuickPrompt(edited, "custom-lint");
    expect(deleted.some((item) => item.id === "custom-lint")).toBe(false);
  });

  it("summarizes remaining usage quota for the selected model", () => {
    const now = Date.parse("2026-12-09T12:00:00Z");
    const codex = makeProvider({
      instanceId: ProviderInstanceId.make("codex"),
      driver: ProviderDriverKind.make("codex"),
      usageLimits: {
        checkedAt: "2026-12-09T11:55:00Z",
        windows: [
          { id: "primary", kind: "session", label: "5h", usedPercent: 18 },
          { id: "secondary", kind: "weekly", label: "7d", usedPercent: 75 },
        ],
      },
    });
    const antigravity = makeProvider({
      instanceId: ProviderInstanceId.make("antigravity"),
      driver: ProviderDriverKind.make("antigravity"),
      models: [{ slug: "gemini-2.5-pro", aliases: ["gemini-pro"] } as never],
      usageLimits: {
        checkedAt: "2026-12-09T11:55:00Z",
        windows: [
          { id: "gemini-pro", kind: "session", label: "Gemini Pro", usedPercent: 10 },
          { id: "3p-claude", kind: "session", label: "Claude", usedPercent: 92 },
        ],
      },
    });

    expect(
      resolveSelectedModelUsageSummary({
        selection: {
          instanceId: codex.instanceId,
          model: "gpt-5.4",
        },
        providers: [codex, antigravity],
        sources: [],
        now,
      }),
    ).toEqual({
      remainingPercent: 25,
      windowLabel: "7d",
      windowId: "secondary",
      tone: "low",
    });

    expect(
      resolveSelectedModelUsageSummary({
        selection: {
          instanceId: antigravity.instanceId,
          model: "gemini-pro",
        },
        providers: [codex, antigravity],
        sources: [],
        now,
      }),
    ).toEqual({
      remainingPercent: 90,
      windowLabel: "Gemini Pro",
      windowId: "gemini-pro",
      tone: "normal",
    });

    expect(
      resolveSelectedModelUsageSummary({
        selection: {
          instanceId: antigravity.instanceId,
          model: "claude-sonnet-4",
        },
        providers: [codex, antigravity],
        sources: [],
        now,
      }),
    ).toEqual({
      remainingPercent: 8,
      windowLabel: "Claude",
      windowId: "3p-claude",
      tone: "critical",
    });
  });
});
