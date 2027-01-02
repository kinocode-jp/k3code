import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ModelSelection } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { LegendList } from "@legendapp/list/react-native";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { Keyboard, KeyboardAvoidingView, Modal, Pressable, View } from "react-native";
import { AppText, AppTextInput } from "../../components/ui/AppText";
import { buildModelOptions } from "../../lib/modelOptions";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

export function ModelHandoffSheet({
  thread,
  onClose,
  onContinue,
}: {
  thread: EnvironmentThreadShell;
  onClose: () => void;
  onContinue: (selection: ModelSelection) => void;
}) {
  const gt = useGT();
  const config = useEnvironmentServerConfig(thread.environmentId);
  const { themeVariables: colors } = useAppearancePreferences();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const current = thread.modelSelection;
  const search = query.trim().toLowerCase();
  const options = buildModelOptions(config, null, undefined, thread.projectId).filter(
    (option) =>
      !option.isHidden &&
      !option.isUnavailable &&
      !option.isRetired &&
      (option.selection.instanceId !== current.instanceId ||
        option.selection.model !== current.model) &&
      [option.providerLabel, option.label, option.selection.model].some((value) =>
        value.toLowerCase().includes(search),
      ),
  );
  const selected = options.find((option) => option.key === picked);
  const color = colors["--color-foreground"];
  const muted = colors["--color-foreground-muted"];
  return (
    <Modal transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior="padding"
        style={{
          flex: 1,
          justifyContent: "center",
          alignItems: "center",
          padding: 20,
          backgroundColor: "rgba(0,0,0,0.4)",
        }}
      >
        <View
          style={{
            width: "100%",
            maxWidth: 480,
            height: "100%",
            maxHeight: 580,
            backgroundColor: colors["--color-sheet"],
            borderRadius: 20,
            padding: 18,
            gap: 12,
          }}
        >
          <AppText
            style={{ color, fontWeight: "600", fontSize: 17 }}
          >{gt`Continue in new thread with a different model`}</AppText>
          <AppText numberOfLines={1} style={{ color: muted }}>
            {thread.title}
          </AppText>
          <AppTextInput
            value={query}
            onChangeText={setQuery}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={gt`Search`}
            style={{
              color,
              backgroundColor: colors["--color-card"],
              borderRadius: 10,
              padding: 10,
            }}
          />
          <LegendList
            renderScrollComponent={NativeScrollView}
            extraData={picked}
            keyExtractor={(item) => item.key}
            data={options}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={
              <AppText style={{ color: muted }}>{gt`No models available`}</AppText>
            }
            renderItem={({ item }) => (
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ checked: item.key === picked }}
                onPress={() => {
                  Keyboard.dismiss();
                  setPicked(item.key);
                }}
                style={{
                  padding: 10,
                  borderRadius: 10,
                  backgroundColor:
                    item.key === picked ? colors["--color-thread-selected"] : "transparent",
                }}
              >
                <AppText style={{ color }}>
                  {item.key === picked ? "✓ " : ""}
                  {item.label}
                </AppText>
                <AppText style={{ color: muted, fontSize: 13 }}>{item.providerLabel}</AppText>
              </Pressable>
            )}
          />
          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
            <Pressable accessibilityRole="button" onPress={onClose} style={{ padding: 12 }}>
              <AppText style={{ color }}>{gt`Cancel`}</AppText>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={!selected}
              onPress={() => {
                if (selected) onContinue(selected.selection);
              }}
              style={{
                backgroundColor: colors["--color-primary"],
                opacity: selected ? 1 : 0.4,
                padding: 12,
                borderRadius: 12,
              }}
            >
              <AppText
                style={{ color: colors["--color-primary-foreground"] }}
              >{gt`Continue`}</AppText>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
