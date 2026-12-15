import {
  DEFAULT_SERVER_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
  type ModelSelection,
  type ServerProvider,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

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
});
