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
});
