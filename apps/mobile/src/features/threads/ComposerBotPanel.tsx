import { useNavigation } from "@react-navigation/native";
import type { Bot, EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import Animated, { type DerivedValue, useAnimatedStyle } from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useBotActions } from "../bots/useBotActions";
import { FormField } from "../settings/components/SettingsFormRows";

/** 入力欄の上に開く、使っているボットの名前と説明。その場で直せて、細かい設定へも飛べる。 */
export function ComposerBotPanel(props: {
  readonly bot: Bot;
  readonly environmentId: EnvironmentId;
  readonly maxHeight: DerivedValue<number>;
  readonly onClose: () => void;
}) {
  const { bot, environmentId } = props;
  const gt = useGT();
  const navigation = useNavigation();
  const actions = useBotActions(environmentId);
  const upsertBot = useAtomCommand(serverEnvironment.upsertBot, {
    label: "bot update",
    reportFailure: false,
  });
  const scrollStyle = useAnimatedStyle(() => ({ maxHeight: props.maxHeight.value }));
  const [name, setName] = useState(bot.name);
  const [purpose, setPurpose] = useState(bot.purpose ?? "");
  const [saving, setSaving] = useState(false);
  const trimmedName = name.trim();
  const trimmedPurpose = purpose.trim();
  const changed = trimmedName !== bot.name || trimmedPurpose !== (bot.purpose ?? "");
  const readOnly = !actions.canOperate;

  const save = async () => {
    if (!changed || saving || trimmedName.length === 0 || readOnly) return;
    setSaving(true);
    const result = await upsertBot({
      environmentId,
      input: {
        id: bot.id,
        name: trimmedName,
        purpose: trimmedPurpose.length === 0 ? null : trimmedPurpose,
        enabled: bot.enabled,
        modelSelection: bot.modelSelection,
        runtimeMode: bot.runtimeMode,
      },
    });
    setSaving(false);
    actions.failure(gt`Could not save the bot`, result);
  };
  const openSettings = () => {
    props.onClose();
    navigation.navigate("SettingsBot", { environmentId, botId: bot.id, page: "settings" });
  };

  return (
    <View className="overflow-hidden rounded-[20px] border border-border-subtle border-continuous bg-card">
      <Animated.ScrollView bounces={false} keyboardShouldPersistTaps="handled" style={scrollStyle}>
        <View className="flex-row items-center gap-2 pl-4 pt-3">
          <SymbolView
            name="robot"
            size={15}
            tintColorClassName="accent-primary"
            type="monochrome"
          />
          <Text className="min-w-0 flex-1 text-base text-foreground" numberOfLines={1}>
            {gt`Bot`}
          </Text>
          <Pressable
            accessibilityLabel={gt`Close`}
            accessibilityRole="button"
            onPress={props.onClose}
            className="items-center justify-center active:opacity-60"
            style={{ width: 48, height: 48, marginVertical: -10 }}
          >
            <SymbolView
              name="xmark"
              size={14}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          </Pressable>
        </View>
        <FormField label={gt`Name`} value={name} onChange={setName} disabled={readOnly} />
        <FormField
          label={gt`What it is for`}
          value={purpose}
          onChange={setPurpose}
          disabled={readOnly}
          placeholder={gt`No purpose written yet.`}
          borderTop
        />
        <View className="flex-row items-center gap-2 border-t border-border-subtle px-2 py-1">
          <Button label={gt`All bot settings`} tone="text" onPress={openSettings} />
          <View className="flex-1" />
          {changed ? (
            <Button
              label={saving ? gt`Saving…` : gt`Save`}
              onPress={() => void save()}
              disabled={saving || trimmedName.length === 0 || readOnly}
            />
          ) : null}
        </View>
      </Animated.ScrollView>
    </View>
  );
}
