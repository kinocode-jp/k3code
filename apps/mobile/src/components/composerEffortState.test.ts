import { getTraitSelectChange } from "@t3tools/client-runtime/model-traits";
import { ProviderInstanceId, type ProviderOptionDescriptor } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { ModelOption } from "../lib/modelOptions";
import { resolveComposerEffortState } from "./composerEffortState";

const effortDescriptor: Extract<ProviderOptionDescriptor, { type: "select" }> = {
  id: "effort",
  label: "Reasoning",
  type: "select",
  options: [
    { id: "low", label: "Low" },
    { id: "medium", label: "Medium", isDefault: true },
    { id: "high", label: "High" },
    { id: "ultrathink", label: "Ultrathink" },
  ],
  currentValue: "medium",
  promptInjectedValues: ["ultrathink"],
};

const fastModeDescriptor: Extract<ProviderOptionDescriptor, { type: "boolean" }> = {
  id: "fastMode",
  label: "Fast",
  type: "boolean",
  currentValue: false,
};

const speedDescriptor: ProviderOptionDescriptor = {
  id: "serviceTier",
  label: "Speed",
  type: "select",
  options: [
    { id: "default", label: "Standard", isDefault: true },
    { id: "fast", label: "Fast" },
  ],
};

function makeModelOption(optionDescriptors: ReadonlyArray<ProviderOptionDescriptor>): ModelOption {
  const selection = {
    instanceId: ProviderInstanceId.make("claude-agent"),
    model: "claude-opus-4-6",
  };
  return {
    key: `${selection.instanceId}:${selection.model}`,
    slug: selection.model,
    label: "Claude Opus 4.6",
    shortName: "Opus 4.6",
    subtitle: "Claude",
    providerKey: selection.instanceId,
    providerLabel: "Claude",
    providerDriver: "claudeAgent",
    isDefault: false,
    isLegacy: false,
    selection,
    capabilities: { optionDescriptors },
  };
}

describe("resolveComposerEffortState", () => {
  it("resolves selectable effort choices and current label from selection", () => {
    const modelOption = makeModelOption([effortDescriptor, fastModeDescriptor]);
    const selection = {
      ...modelOption.selection,
      options: [
        { id: "effort", value: "high" },
        { id: "fastMode", value: true },
      ],
    };

    const state = resolveComposerEffortState({
      modelOption,
      selection,
      prompt: "",
    });

    expect(state).not.toBeNull();
    expect(state?.currentValue).toBe("high");
    expect(state?.currentLabel).toBe("High");
    expect(state?.choices.map((choice) => choice.id)).toEqual(["low", "medium", "high"]);

    const change = getTraitSelectChange(
      { ...state!.promptTraits, descriptors: state!.descriptors },
      state!.descriptor,
      "",
      "low",
    );
    expect(change).toEqual({
      prompt: "",
      modelOptions: [
        { id: "effort", value: "low" },
        { id: "fastMode", value: true },
      ],
    });
  });

  it("returns null when the model has no selectable effort option", () => {
    const modelOption = makeModelOption([
      fastModeDescriptor,
      {
        id: "contextWindow",
        label: "Context Window",
        type: "select",
        options: [{ id: "standard", label: "Standard", isDefault: true }],
      },
    ]);

    expect(
      resolveComposerEffortState({
        modelOption,
        selection: modelOption.selection,
        prompt: "",
      }),
    ).toBeNull();
  });

  it("速度が先に並んでも推論強度の変更で速度を上書きしない", () => {
    const modelOption = makeModelOption([
      speedDescriptor,
      { ...effortDescriptor, id: "depth", role: "reasoning" },
    ]);
    const state = resolveComposerEffortState({
      modelOption,
      selection: { ...modelOption.selection, options: [{ id: "serviceTier", value: "fast" }] },
      prompt: "",
    });
    expect(state?.currentValue).toBe("medium");
    const change = getTraitSelectChange(
      { ...state!.promptTraits, descriptors: state!.descriptors },
      state!.descriptor,
      "",
      "low",
    );
    expect(change?.modelOptions).toEqual([
      { id: "serviceTier", value: "fast" },
      { id: "depth", value: "low" },
    ]);
  });

  it("reflects Ultrathink prompt override and strips leading Ultrathink prefix when changed", () => {
    const modelOption = makeModelOption([effortDescriptor]);
    const state = resolveComposerEffortState({
      modelOption,
      selection: modelOption.selection,
      prompt: "Ultrathink: fix this bug",
    });

    expect(state?.currentValue).toBe("ultrathink");
    expect(state?.currentLabel).toBe("Ultrathink");
    expect(state?.promptTraits.ultrathinkInBodyText).toBe(false);

    const change = getTraitSelectChange(
      { ...state!.promptTraits, descriptors: state!.descriptors },
      state!.descriptor,
      "Ultrathink: fix this bug",
      "high",
    );
    expect(change).toEqual({
      prompt: "fix this bug",
      modelOptions: [{ id: "effort", value: "high" }],
    });
  });
});
