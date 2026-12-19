import {
  getPromptControlledTraits,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import { providerOptionNameLabel } from "@t3tools/client-runtime/provider-option-labels";
import type { ModelSelection } from "@t3tools/contracts";
import {
  getProviderOptionCurrentLabel,
  getProviderOptionCurrentValue,
} from "@t3tools/shared/model";

import { m as resolveMessage, type MessageResolver } from "../i18n/messages";
import type { ModelOption } from "../lib/modelOptions";
import { resolveProviderOptionDescriptors } from "../lib/providerOptions";

export function resolveComposerEffortState(input: {
  readonly modelOption: ModelOption | null;
  readonly selection: ModelSelection | null;
  readonly reportedSelection?: ModelSelection | null | undefined;
  readonly prompt: string;
  readonly resolve?: MessageResolver;
}) {
  const resolve = input.resolve ?? resolveMessage;
  const descriptors = resolveProviderOptionDescriptors({
    capabilities: input.modelOption?.capabilities,
    selections: input.selection?.options,
  });
  const promptTraits = getPromptControlledTraits(descriptors, input.prompt);
  const descriptor = promptTraits.primarySelectDescriptor;
  const choices = descriptor
    ? selectableProviderOptionChoices(descriptor).map((choice) => ({
        ...choice,
        label: providerOptionNameLabel(choice.label, resolve),
      }))
    : [];
  if (!descriptor || choices.length === 0) {
    return null;
  }

  const currentValue = promptTraits.ultrathinkPromptControlled
    ? "ultrathink"
    : getProviderOptionCurrentValue(descriptor, input.selection, input.reportedSelection);
  const currentLabel = promptTraits.ultrathinkPromptControlled
    ? "Ultrathink"
    : providerOptionNameLabel(
        getProviderOptionCurrentLabel(descriptor, input.selection, input.reportedSelection) ||
          descriptor.label,
        resolve,
      );

  return {
    descriptors,
    promptTraits,
    descriptor,
    descriptorLabel: providerOptionNameLabel(descriptor.label, resolve),
    choices,
    currentValue,
    currentLabel,
  };
}
