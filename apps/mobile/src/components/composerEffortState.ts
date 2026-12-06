import {
  getPromptControlledTraits,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import type { ModelSelection } from "@t3tools/contracts";
import {
  getProviderOptionCurrentLabel,
  getProviderOptionCurrentValue,
} from "@t3tools/shared/model";

import type { ModelOption } from "../lib/modelOptions";
import { resolveProviderOptionDescriptors } from "../lib/providerOptions";

export function resolveComposerEffortState(input: {
  readonly modelOption: ModelOption | null;
  readonly selection: ModelSelection | null;
  readonly reportedSelection?: ModelSelection | null | undefined;
  readonly prompt: string;
}) {
  const descriptors = resolveProviderOptionDescriptors({
    capabilities: input.modelOption?.capabilities,
    selections: input.selection?.options,
  });
  const promptTraits = getPromptControlledTraits(descriptors, input.prompt);
  const descriptor = promptTraits.primarySelectDescriptor;
  const choices = descriptor ? selectableProviderOptionChoices(descriptor) : [];
  if (!descriptor || choices.length === 0) {
    return null;
  }

  const currentValue = promptTraits.ultrathinkPromptControlled
    ? "ultrathink"
    : getProviderOptionCurrentValue(descriptor, input.selection, input.reportedSelection);
  const currentLabel = promptTraits.ultrathinkPromptControlled
    ? "Ultrathink"
    : getProviderOptionCurrentLabel(descriptor, input.selection, input.reportedSelection) ||
      descriptor.label;

  return {
    descriptors,
    promptTraits,
    descriptor,
    choices,
    currentValue,
    currentLabel,
  };
}
