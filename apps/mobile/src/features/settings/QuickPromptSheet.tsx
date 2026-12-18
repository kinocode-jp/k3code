import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, TextInput as RNTextInput, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Sheet } from "../../components/ui/Sheet";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
import { cn } from "../../lib/cn";
import { SettingsSection } from "./components/SettingsSection";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  QUICK_PROMPT_ICONS,
  createCustomQuickPromptId,
  resolveQuickPrompts,
  toStoredQuickPrompts,
  upsertQuickPrompt,
  type QuickPromptIcon,
} from "../j3/quickPrompts";

export interface QuickPromptDraft {
  readonly id?: string;
  readonly isBuiltin: boolean;
  readonly label: string;
  readonly prompt: string;
  readonly icon: QuickPromptIcon;
}

export function QuickPromptSheet({
  initial,
  onClose,
  onDelete,
}: {
  initial: QuickPromptDraft;
  onClose: () => void;
  onDelete?: (id: string, label: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [draft, setDraft] = useState(initial);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "failed">("idle");
  const saving = saveState === "saving";
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const canSaveDraft =
    !saving &&
    AsyncResult.isSuccess(preferences) &&
    !preferences.waiting &&
    !!draft.label.trim() &&
    !!draft.prompt.trim();
  const handleSaveDraft = async () => {
    if (!canSaveDraft) return;
    setSaveState("saving");
    const id = draft.id ?? createCustomQuickPromptId();
    const result = await savePreferences({
      transform: (current) => ({
        quickPrompts: toStoredQuickPrompts(
          upsertQuickPrompt(resolveQuickPrompts(current.quickPrompts, m), draft, id),
        ),
      }),
    });
    if (result._tag === "Success") onClose();
    else setSaveState("failed");
  };
  return (
    <Sheet
      title={draft.id ? gt`Edit quick prompt` : gt`New quick prompt`}
      onClose={onClose}
      dismissDisabled={saving}
    >
      <SheetScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-4 px-5 pt-4"
      >
        <SettingsSection title={gt`Details`}>
          <View className="gap-2 px-4 py-3">
            <Text className="text-sm text-foreground-muted">{gt`Label`}</Text>
            <RNTextInput
              accessibilityLabel={gt`Label`}
              value={draft.label}
              editable={!saving}
              onChangeText={(label) => setDraft({ ...draft, label })}
              placeholder={gt`e.g. Run lint`}
              placeholderTextColorClassName="accent-foreground-muted"
              className="min-h-8 font-sans text-base text-foreground"
            />
          </View>
          <View className="gap-2 border-t border-border-subtle px-4 py-3">
            <Text className="text-sm text-foreground-muted">{gt`Prompt text`}</Text>
            <RNTextInput
              accessibilityLabel={gt`Prompt text`}
              value={draft.prompt}
              editable={!saving}
              onChangeText={(prompt) => setDraft({ ...draft, prompt })}
              placeholder={gt`Prompt text inserted into the composer`}
              placeholderTextColorClassName="accent-foreground-muted"
              multiline
              textAlignVertical="top"
              className="min-h-24 font-sans text-base text-foreground"
            />
          </View>
        </SettingsSection>

        <SettingsSection title={gt`Icon`}>
          <View className="flex-row flex-wrap gap-2 px-4 py-3">
            {QUICK_PROMPT_ICONS.map((icon) => {
              const selected = draft.icon === icon;
              return (
                <Pressable
                  key={icon}
                  accessibilityRole="button"
                  accessibilityLabel={icon}
                  disabled={saving}
                  accessibilityState={{ selected }}
                  onPress={() => setDraft({ ...draft, icon })}
                  className={cn(
                    "size-10 items-center justify-center rounded-xl border",
                    selected
                      ? "border-primary bg-primary/15"
                      : "border-border-subtle bg-subtle active:opacity-75",
                  )}
                >
                  <SymbolView
                    name={icon}
                    size={18}
                    tintColorClassName={selected ? "accent-primary" : "accent-foreground-muted"}
                    type="monochrome"
                  />
                </Pressable>
              );
            })}
          </View>
        </SettingsSection>

        <View className="gap-2.5 pt-1">
          {saveState === "failed" ? (
            <Text accessibilityRole="alert" className="text-danger-foreground">
              {gt`Could not save settings`}
            </Text>
          ) : null}
          <Button
            label={gt`Save`}
            tone="primary"
            fullWidth
            disabled={!canSaveDraft}
            onPress={handleSaveDraft}
          />
          {draft.id && onDelete ? (
            <Button
              label={gt`Delete`}
              icon="trash"
              tone="danger"
              disabled={saving}
              fullWidth
              onPress={() => onDelete(draft.id!, draft.label)}
            />
          ) : null}
        </View>
      </SheetScrollView>
    </Sheet>
  );
}
