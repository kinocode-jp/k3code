import {
  ANTIGRAVITY_DEFAULT_MODEL,
  DEFAULT_SERVER_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
  type ModelSelection,
  type ServerProvider,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { fallbackModelChoices } from "./projectSettings.ts";
import {
  collectPrioritizedFallbackCandidates,
  findMatchingModelSlug,
  normalizeFallbackModelKey,
} from "./providerFallback.ts";
import { selectManualFallbackTarget } from "./serverSettings.ts";

function makeProvider(overrides: Partial<ServerProvider>): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make("claudeAgent"),
    driver: ProviderDriverKind.make("claudeAgent"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-15T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    ...overrides,
  };
}

describe("providerFallback prioritization", () => {
  it("normalizes model slugs across provider prefixes, dots, and date suffixes", () => {
    expect(normalizeFallbackModelKey("anthropic/claude-sonnet-4.6")).toBe("claude-sonnet-4-6");
    const provider = makeProvider({
      driver: ProviderDriverKind.make("opencode"),
      models: [
        {
          slug: "anthropic/claude-sonnet-4.6",
          name: "Claude Sonnet 4.6",
          isCustom: false,
          capabilities: null,
        },
      ],
    });
    expect(findMatchingModelSlug(provider, "claude-sonnet-4-6-20260101", false)).toBe(
      "anthropic/claude-sonnet-4.6",
    );
  });

  it("does not offer Open Design as an automatic fallback, only when configured", () => {
    const codexId = ProviderInstanceId.make("codex");
    const openDesignId = ProviderInstanceId.make("opendesign");
    const providers: ReadonlyArray<ServerProvider> = [
      makeProvider({
        instanceId: codexId,
        driver: ProviderDriverKind.make("codex"),
        models: [{ slug: "gpt-6", name: "GPT 6", isCustom: false, capabilities: null }],
      }),
      makeProvider({
        instanceId: openDesignId,
        driver: ProviderDriverKind.make("opendesign"),
        models: [
          {
            slug: "pi:anthropic/claude-sonnet-4-5",
            name: "Sonnet",
            subProvider: "Pi",
            isCustom: false,
            capabilities: null,
          },
        ],
      }),
    ];
    const current: ModelSelection = {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "anthropic/claude-sonnet-4-5",
    };
    const automatic = collectPrioritizedFallbackCandidates({
      current,
      providers,
      settings: DEFAULT_SERVER_SETTINGS,
    });
    expect(automatic.some((candidate) => candidate.instanceId === openDesignId)).toBe(false);

    const configured: ModelSelection = {
      instanceId: openDesignId,
      model: "pi:anthropic/claude-sonnet-4-5",
    };
    const withChain = collectPrioritizedFallbackCandidates({
      current,
      providers,
      settings: { ...DEFAULT_SERVER_SETTINGS, providerFallbackChain: [configured] },
    });
    expect(withChain).toContainEqual(configured);
  });

  it("orders same-provider alternate account, then other provider with same model, then shared fallback settings", () => {
    const claude1Id = ProviderInstanceId.make("claudeAgent");
    const claude2Id = ProviderInstanceId.make("claudeAgent-2");
    const openrouterId = ProviderInstanceId.make("openrouter");
    const codexId = ProviderInstanceId.make("codex");
    const mistralId = ProviderInstanceId.make("mistral");

    const current: ModelSelection = {
      instanceId: claude1Id,
      model: "claude-sonnet-4-6",
      options: [{ id: "reasoningEffort", value: "high" }],
    };
    const chainFallback: ModelSelection = { instanceId: codexId, model: "gpt-5.4" };
    const sharedFallback: ModelSelection = {
      instanceId: mistralId,
      model: "devstral-medium-latest",
    };

    const providers: ReadonlyArray<ServerProvider> = [
      makeProvider({
        instanceId: claude1Id,
        driver: ProviderDriverKind.make("claudeAgent"),
        models: [
          {
            slug: "claude-sonnet-4-6",
            name: "Claude Sonnet 4.6",
            isCustom: false,
            capabilities: null,
          },
        ],
      }),
      makeProvider({
        instanceId: claude2Id,
        driver: ProviderDriverKind.make("claudeAgent"),
        models: [
          {
            slug: "claude-sonnet-4-6",
            name: "Claude Sonnet 4.6",
            isCustom: false,
            capabilities: null,
          },
        ],
      }),
      makeProvider({
        instanceId: openrouterId,
        driver: ProviderDriverKind.make("opencode"),
        models: [
          {
            slug: "anthropic/claude-sonnet-4.6",
            name: "Claude Sonnet 4.6",
            isCustom: false,
            capabilities: null,
          },
        ],
      }),
      makeProvider({
        instanceId: codexId,
        driver: ProviderDriverKind.make("codex"),
        models: [{ slug: "gpt-5.4", name: "GPT 5.4", isCustom: false, capabilities: null }],
      }),
      makeProvider({
        instanceId: mistralId,
        driver: ProviderDriverKind.make("openai-compatible"),
        models: [
          {
            slug: "devstral-medium-latest",
            name: "Devstral Medium",
            isCustom: false,
            capabilities: null,
          },
        ],
      }),
    ];

    const ordered = collectPrioritizedFallbackCandidates({
      current,
      providers,
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        providerFallbackChain: [chainFallback],
        fallbackModelSelection: sharedFallback,
      },
    });

    expect(ordered).toEqual([
      {
        instanceId: claude2Id,
        model: "claude-sonnet-4-6",
        options: [{ id: "reasoningEffort", value: "high" }],
      },
      {
        instanceId: openrouterId,
        model: "anthropic/claude-sonnet-4.6",
      },
      chainFallback,
      sharedFallback,
    ]);

    const manual = selectManualFallbackTarget({
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        providerInstances: {
          ...DEFAULT_SERVER_SETTINGS.providerInstances,
          [claude2Id]: { driver: ProviderDriverKind.make("claudeAgent"), enabled: true },
        },
        providerFallbackChain: [chainFallback],
        fallbackModelSelection: sharedFallback,
      },
      providers,
      currentInstanceId: claude1Id,
      currentModel: "claude-sonnet-4-6",
      projectId: null,
    });
    expect(manual?.selection).toEqual({
      instanceId: claude2Id,
      model: "claude-sonnet-4-6",
    });
  });

  it("skips unavailable subProviders, generic cross-driver placeholders, and unhealthy manual fallback providers", () => {
    const cursorId = ProviderInstanceId.make("cursor");
    const fxId = ProviderInstanceId.make("fx");
    const claude1Id = ProviderInstanceId.make("claudeAgent");
    const claude2Id = ProviderInstanceId.make("claudeAgent-2");
    const codexId = ProviderInstanceId.make("codex");

    // 1. Generic placeholders ("default", "auto") do not match across different drivers.
    const fxWithDefault = makeProvider({
      instanceId: fxId,
      driver: ProviderDriverKind.make("fx"),
      models: [{ slug: "default", name: "Default", isCustom: false, capabilities: null }],
    });
    expect(findMatchingModelSlug(fxWithDefault, "default", false)).toBeNull();
    expect(findMatchingModelSlug(fxWithDefault, "auto", false)).toBeNull();
    expect(findMatchingModelSlug(fxWithDefault, "default", true)).toBe("default");

    // 2. Unavailable subProvider models are excluded from matching.
    const fxWithUnavailableSub = makeProvider({
      instanceId: fxId,
      driver: ProviderDriverKind.make("fx"),
      subProviders: [{ name: "anthropic", unavailableReason: "Not signed in" }],
      models: [
        {
          slug: "claude-sonnet-4-6",
          name: "Claude Sonnet 4.6",
          subProvider: "anthropic",
          isCustom: false,
          capabilities: null,
        },
      ],
    });
    expect(findMatchingModelSlug(fxWithUnavailableSub, "claude-sonnet-4-6", false)).toBeNull();

    // 3. When snapshots === null, default uncustomized instanceId resolves its driver to find alternate accounts.
    const noSnapshotCandidates = collectPrioritizedFallbackCandidates({
      current: { instanceId: claude1Id, model: "claude-sonnet-4-6" },
      providers: null,
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        providerInstances: {
          [claude2Id]: { driver: ProviderDriverKind.make("claudeAgent"), enabled: true },
        },
        providerFallbackChain: [{ instanceId: codexId, model: "gpt-5.4" }],
        fallbackModelSelection: null,
      },
    });
    expect(noSnapshotCandidates[0]).toEqual({
      instanceId: claude2Id,
      model: "claude-sonnet-4-6",
    });

    // Reverse direction: claudeAgent-2 -> unregistered default claudeAgent when providers is null.
    const reverseNoSnapshotCandidates = collectPrioritizedFallbackCandidates({
      current: { instanceId: claude2Id, model: "claude-sonnet-4-6" },
      providers: null,
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        providerInstances: {
          [claude2Id]: { driver: ProviderDriverKind.make("claudeAgent"), enabled: true },
        },
        providerFallbackChain: [],
        fallbackModelSelection: null,
      },
      projectId: null,
    });
    expect(reverseNoSnapshotCandidates[0]).toEqual({
      instanceId: claude1Id,
      model: "claude-sonnet-4-6",
    });

    // 4. selectManualFallbackTarget skips unauthenticated, errored, or quota-exhausted providers.
    const now = Date.parse("2026-12-15T12:00:00.000Z");
    const unauthClaude2 = makeProvider({
      instanceId: claude2Id,
      driver: ProviderDriverKind.make("claudeAgent"),
      auth: { status: "unauthenticated" },
      models: [
        {
          slug: "claude-sonnet-4-6",
          name: "Claude Sonnet 4.6",
          isCustom: false,
          capabilities: null,
        },
      ],
    });
    const erroredCursor = makeProvider({
      instanceId: cursorId,
      driver: ProviderDriverKind.make("cursor"),
      status: "error",
      models: [
        {
          slug: "claude-sonnet-4-6",
          name: "Claude Sonnet 4.6",
          isCustom: false,
          capabilities: null,
        },
      ],
    });
    const healthyCodex = makeProvider({
      instanceId: codexId,
      driver: ProviderDriverKind.make("codex"),
      models: [{ slug: "gpt-5.4", name: "GPT 5.4", isCustom: false, capabilities: null }],
    });
    const manual = selectManualFallbackTarget({
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        providerInstances: {
          ...DEFAULT_SERVER_SETTINGS.providerInstances,
          [claude2Id]: { driver: ProviderDriverKind.make("claudeAgent"), enabled: true },
        },
        providerFallbackChain: [{ instanceId: codexId, model: "gpt-5.4" }],
        fallbackModelSelection: null,
      },
      providers: [unauthClaude2, erroredCursor, fxWithUnavailableSub, healthyCodex],
      currentInstanceId: claude1Id,
      currentModel: "claude-sonnet-4-6",
      projectId: null,
      now,
    });
    expect(manual?.selection).toEqual({ instanceId: codexId, model: "gpt-5.4" });
  });

  it("resolves model aliases, preserves configured options, supports same-instance model fallback, and picks non-exhausted non-default models", () => {
    const ag1Id = ProviderInstanceId.make("antigravity");
    const ag2Id = ProviderInstanceId.make("antigravity-2");
    const cursorId = ProviderInstanceId.make("cursor");
    const codexId = ProviderInstanceId.make("codex");
    const claudeId = ProviderInstanceId.make("claudeAgent");

    // 1. Alias resolution (antigravity-default -> real model slug on alternate account & other driver)
    const ag1 = makeProvider({
      instanceId: ag1Id,
      driver: ProviderDriverKind.make("antigravity"),
      models: [
        {
          slug: "gemini-4-neon",
          name: "Gemini 4 Neon",
          isCustom: false,
          isDefault: true,
          aliases: [ANTIGRAVITY_DEFAULT_MODEL],
          capabilities: null,
        },
      ],
    });
    const ag2 = makeProvider({
      instanceId: ag2Id,
      driver: ProviderDriverKind.make("antigravity"),
      models: [
        {
          slug: "gemini-4-neon",
          name: "Gemini 4 Neon",
          isCustom: false,
          capabilities: null,
        },
      ],
    });
    const cursor = makeProvider({
      instanceId: cursorId,
      driver: ProviderDriverKind.make("cursor"),
      models: [
        {
          slug: "google/gemini-4-neon",
          name: "Gemini 4 Neon",
          isCustom: false,
          capabilities: null,
        },
      ],
    });
    const configuredCursorOptions = [{ id: "reasoningEffort", value: "high" }] as const;
    const aliasCandidates = collectPrioritizedFallbackCandidates({
      current: {
        instanceId: ag1Id,
        model: ANTIGRAVITY_DEFAULT_MODEL,
        options: [{ id: "reasoningEffort", value: "medium" }],
      },
      providers: [ag1, ag2, cursor],
      providerFallbackChain: [
        {
          instanceId: cursorId,
          model: "google/gemini-4-neon",
          options: configuredCursorOptions,
        },
      ],
      fallbackModelSelection: null,
    });
    expect(aliasCandidates).toEqual([
      {
        instanceId: ag2Id,
        model: "gemini-4-neon",
        options: [{ id: "reasoningEffort", value: "medium" }],
      },
      {
        instanceId: cursorId,
        model: "google/gemini-4-neon",
        options: configuredCursorOptions,
      },
    ]);

    // 1b. Canonical alias deduplication excludes same-instance alias and preserves alias-keyed options
    const ag2WithAlias = makeProvider({
      instanceId: ag2Id,
      driver: ProviderDriverKind.make("antigravity"),
      models: [
        {
          slug: "gemini-4-neon",
          name: "Gemini 4 Neon",
          isCustom: false,
          aliases: [ANTIGRAVITY_DEFAULT_MODEL],
          capabilities: null,
        },
      ],
    });
    const canonicalAliasCandidates = collectPrioritizedFallbackCandidates({
      current: {
        instanceId: ag1Id,
        model: "gemini-4-neon",
        options: [{ id: "reasoningEffort", value: "low" }],
      },
      providers: [ag1, ag2WithAlias],
      providerFallbackChain: [
        { instanceId: ag1Id, model: ANTIGRAVITY_DEFAULT_MODEL },
        {
          instanceId: ag2Id,
          model: ANTIGRAVITY_DEFAULT_MODEL,
          options: [{ id: "reasoningEffort", value: "high" }],
        },
      ],
      fallbackModelSelection: null,
    });
    expect(canonicalAliasCandidates).toEqual([
      {
        instanceId: ag2Id,
        model: "gemini-4-neon",
        options: [{ id: "reasoningEffort", value: "high" }],
      },
    ]);

    // 2. Manual fallback allows same-instance different-model when configured and forwards options
    const claude = makeProvider({
      instanceId: claudeId,
      driver: ProviderDriverKind.make("claudeAgent"),
      models: [
        { slug: "claude-opus-4-6", name: "Opus", isCustom: false, capabilities: null },
        { slug: "claude-sonnet-4-6", name: "Sonnet", isCustom: false, capabilities: null },
      ],
    });
    const sameInstanceManual = selectManualFallbackTarget({
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        providerFallbackChain: [],
        fallbackModelSelection: {
          instanceId: claudeId,
          model: "claude-sonnet-4-6",
          options: [{ id: "reasoningEffort", value: "low" }],
        },
      },
      providers: [claude],
      currentInstanceId: claudeId,
      currentModel: "claude-opus-4-6",
      projectId: null,
    });
    expect(sameInstanceManual?.selection).toEqual({
      instanceId: claudeId,
      model: "claude-sonnet-4-6",
      options: [{ id: "reasoningEffort", value: "low" }],
    });

    // 3. Manual fallback picks a non-exhausted non-default model when only the default is exhausted
    const now = Date.parse("2026-12-15T12:00:00.000Z");
    const codexWithDefaultExhausted = makeProvider({
      instanceId: codexId,
      driver: ProviderDriverKind.make("codex"),
      models: [
        {
          slug: "gpt-6.3-astra",
          name: "GPT 6.3",
          isCustom: false,
          isDefault: true,
          capabilities: null,
        },
        { slug: "gpt-6-luna", name: "GPT 6 Luna", isCustom: false, capabilities: null },
      ],
      usageLimits: {
        checkedAt: "2026-12-15T11:55:00.000Z",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "5h",
            usedPercent: 100,
            resetsAt: "2026-12-15T15:00:00.000Z",
            modelIds: ["gpt-6.3-astra"],
          },
        ],
      },
    });
    const nonDefaultManual = selectManualFallbackTarget({
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        providerFallbackChain: [],
        fallbackModelSelection: null,
      },
      providers: [claude, codexWithDefaultExhausted],
      currentInstanceId: claudeId,
      currentModel: "claude-opus-4-6",
      projectId: null,
      now,
    });
    expect(nonDefaultManual?.selection).toEqual({
      instanceId: codexId,
      model: "gpt-6-luna",
    });

    // 4. fallbackModelChoices excludes unhealthy/placeholder models and intersects across environments
    const unauthProvider = makeProvider({
      instanceId: codexId,
      driver: ProviderDriverKind.make("codex"),
      auth: { status: "unauthenticated" },
      models: [{ slug: "gpt-6.3-astra", name: "GPT 6.3", isCustom: false, capabilities: null }],
    });
    const agWithPlaceholder = makeProvider({
      instanceId: ag1Id,
      driver: ProviderDriverKind.make("antigravity"),
      models: [
        { slug: ANTIGRAVITY_DEFAULT_MODEL, name: "Default", isCustom: false, capabilities: null },
        { slug: "gemini-4-neon", name: "Gemini 4 Neon", isCustom: false, capabilities: null },
      ],
    });
    const choices = fallbackModelChoices([
      [unauthProvider, agWithPlaceholder, claude],
      [agWithPlaceholder],
    ]);
    expect(choices.map((entry) => entry.selection)).toEqual([
      { instanceId: ag1Id, model: "gemini-4-neon" },
    ]);
  });
});
