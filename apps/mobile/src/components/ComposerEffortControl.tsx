import type { MenuAction } from "@react-native-menu/menu";
import { getTraitSelectChange } from "@t3tools/client-runtime/model-traits";
import type { ModelSelection, ProviderOptionSelection } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";

import type { ModelOption } from "../lib/modelOptions";
import { resolveComposerEffortState } from "./composerEffortState";
import { composerOptionInitial } from "./composerOptionInitial";
import { ComposerInlineControl, ComposerOptionBadge } from "./ComposerToolbar";
import * as Dialog from "./ui/Dialog";
import { Menu } from "./ui/Menu";

export { resolveComposerEffortState } from "./composerEffortState";

export function ComposerEffortControl(props: {
  readonly modelOption: ModelOption | null;
  readonly selection: ModelSelection | null;
  readonly reportedSelection?: ModelSelection | null | undefined;
  readonly prompt: string;
  readonly disabled?: boolean;
  readonly size?: "regular" | "large";
  readonly onPromptChange: (prompt: string) => void;
  readonly onUpdateOptionSelections: (
    options: ReadonlyArray<ProviderOptionSelection> | undefined,
  ) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const state = resolveComposerEffortState({
    modelOption: props.modelOption,
    selection: props.selection,
    reportedSelection: props.reportedSelection,
    prompt: props.prompt,
    resolve: messages,
  });

  if (!state) {
    return null;
  }

  const accessibilityLabel = `${state.descriptorLabel}: ${state.currentLabel}`;
  const control = (
    <ComposerInlineControl
      accessibilityLabel={accessibilityLabel}
      size={props.size}
      disabled={props.disabled}
      static
      label={state.currentLabel}
      renderIcon={(size) => (
        <ComposerOptionBadge
          round
          size={size}
          initial={composerOptionInitial(state.currentLabel, state.currentValue)}
        />
      )}
      iconOnly
      showChevron={false}
    />
  );

  if (props.disabled) {
    return control;
  }

  const actions: MenuAction[] = state.choices.map((choice) => ({
    id: choice.id,
    title: choice.label,
    ...(choice.description ? { subtitle: choice.description } : {}),
    state: choice.id === state.currentValue ? ("on" as const) : ("off" as const),
  }));

  return (
    <Menu
      accessible
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      title={state.descriptorLabel}
      actions={actions}
      onPressAction={({ nativeEvent }) => {
        void Haptics.selectionAsync();
        if (state.promptTraits.ultrathinkInBodyText) {
          Dialog.alert(
            gt`Reasoning controlled by prompt`,
            gt`Your prompt contains "ultrathink" in the text. Remove it to change this option.`,
          );
          return;
        }
        const change = getTraitSelectChange(
          { ...state.promptTraits, descriptors: state.descriptors },
          state.descriptor,
          props.prompt,
          nativeEvent.event,
        );
        if (!change) return;
        if (change.prompt !== props.prompt) {
          props.onPromptChange(change.prompt);
        }
        props.onUpdateOptionSelections(change.modelOptions ?? []);
      }}
    >
      {control}
    </Menu>
  );
}
