import {
  BOT_AVATAR_PRESETS,
  ProjectIconColor,
  botDefaultIcon,
  type Bot,
  type EnvironmentId,
  type ProjectIconOverride,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Image, Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useProjects } from "../../state/entities";
import { SettingsSection } from "../settings/components/SettingsSection";
import type { BotDraftIcon } from "./bot-draft-state";
import { MOBILE_BOT_COLOR_HEX, MobileBotIcon, MobileBotPresetGlyph } from "./MobileBotIcon";
import { pickBotIconImage } from "./pickBotIconImage";
import { useBotActions } from "./useBotActions";

const QUICK_BOT_EMOJIS = [
  "🤖",
  "🐱",
  "🐶",
  "🦊",
  "🐼",
  "🐙",
  "🚀",
  "⚡",
  "🔥",
  "🧠",
  "🛡️",
  "✨",
  "🎯",
  "🔍",
  "🛠️",
  "📊",
] as const;

export function BotIconPickerSection(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
}) {
  const { environmentId, bot } = props;
  const gt = useGT();
  const actions = useBotActions(environmentId);
  const project = useProjects().find(
    (candidate) => candidate.environmentId === environmentId && candidate.id === bot.projectId,
  );
  const defaultPreset = botDefaultIcon(bot.id);
  const currentIcon = project?.projectIcon ?? null;
  const activeColor: ProjectIconColor =
    currentIcon && currentIcon.kind !== "emoji" ? currentIcon.color : defaultPreset.color;
  const activeShape = currentIcon?.kind === "lucide" ? currentIcon.name : defaultPreset.name;
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const applyIcon = async (icon: ProjectIconOverride | null) => {
    setBusy(true);
    await actions.setIcon(bot, icon);
    setBusy(false);
  };

  const uploadCustomImage = () => {
    setBusy(true);
    void pickBotIconImage()
      .then((picked) => (picked !== null ? actions.uploadIcon(bot, picked) : false))
      .finally(() => setBusy(false));
  };

  const disabled = busy || !actions.canOperate;
  const hasCustomIcon = currentIcon !== null || project?.faviconPath != null;

  return (
    <SettingsSection>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        disabled={disabled}
        onPress={() => setExpanded((current) => !current)}
        className="min-h-[48px] flex-row items-center gap-3 px-4 py-3 active:opacity-70"
      >
        <View className="size-9 items-center justify-center rounded-xl border border-border bg-surface-secondary">
          <MobileBotIcon
            botId={bot.id}
            environmentId={environmentId}
            projectId={bot.projectId}
            botName={bot.name}
            size={22}
          />
        </View>
        <View className="min-w-0 flex-1">
          <Text textRole="body" className="text-foreground">
            {gt`Icon`}
          </Text>
          <Text className="text-xs text-foreground-muted">
            {hasCustomIcon ? gt`Custom icon` : gt`Automatic`}
          </Text>
        </View>
        <Text className="text-sm font-medium text-primary">
          {expanded ? gt`Done` : gt`Customize`}
        </Text>
      </Pressable>

      {expanded ? (
        <View className="gap-4 border-t border-border-subtle p-4">
          <View className="flex-row flex-wrap gap-2">
            <Button
              label={gt`Upload image`}
              tone="secondary"
              disabled={disabled}
              onPress={() => void uploadCustomImage()}
            />
            {hasCustomIcon ? (
              <Button
                label={gt`Automatic`}
                tone="secondary"
                disabled={disabled}
                onPress={() => void applyIcon(null)}
              />
            ) : null}
          </View>

          <View className="gap-2">
            <Text className="text-xs font-medium text-foreground-muted">{gt`Shape`}</Text>
            <View className="flex-row flex-wrap gap-2">
              {BOT_AVATAR_PRESETS.map((preset) => {
                const selected = currentIcon?.kind === "lucide" && currentIcon.name === preset.name;
                return (
                  <Pressable
                    key={preset.name}
                    accessibilityRole="button"
                    accessibilityLabel={preset.name}
                    accessibilityState={{ selected }}
                    disabled={disabled}
                    onPress={() =>
                      void applyIcon({ kind: "lucide", name: preset.name, color: activeColor })
                    }
                    className={
                      selected
                        ? "size-10 items-center justify-center rounded-xl border border-primary bg-primary/10 active:opacity-70"
                        : "size-10 items-center justify-center rounded-xl border border-border-subtle bg-surface-primary active:opacity-70"
                    }
                  >
                    <MobileBotPresetGlyph name={preset.name} color={activeColor} size={24} />
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View className="gap-2">
            <Text className="text-xs font-medium text-foreground-muted">{gt`Color`}</Text>
            <View className="flex-row flex-wrap gap-2">
              {ProjectIconColor.literals.map((color) => {
                const selected = activeColor === color;
                return (
                  <Pressable
                    key={color}
                    accessibilityRole="button"
                    accessibilityLabel={color}
                    accessibilityState={{ selected }}
                    disabled={disabled}
                    onPress={() =>
                      void applyIcon({
                        kind: "lucide",
                        name: activeShape,
                        color,
                      })
                    }
                    className={
                      selected
                        ? "size-8 items-center justify-center rounded-full border-2 border-foreground"
                        : "size-8 items-center justify-center rounded-full border-2 border-transparent"
                    }
                  >
                    <View
                      className="size-5 rounded-full"
                      style={{ backgroundColor: MOBILE_BOT_COLOR_HEX[color] }}
                    />
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View className="gap-2">
            <Text className="text-xs font-medium text-foreground-muted">{gt`Emoji`}</Text>
            <View className="flex-row flex-wrap gap-2">
              {QUICK_BOT_EMOJIS.map((emoji) => {
                const selected = currentIcon?.kind === "emoji" && currentIcon.emoji === emoji;
                return (
                  <Pressable
                    key={emoji}
                    accessibilityRole="button"
                    accessibilityLabel={emoji}
                    accessibilityState={{ selected }}
                    disabled={disabled}
                    onPress={() => void applyIcon({ kind: "emoji", emoji })}
                    className={
                      selected
                        ? "size-10 items-center justify-center rounded-xl border border-primary bg-primary/10 active:opacity-70"
                        : "size-10 items-center justify-center rounded-xl border border-border-subtle bg-surface-primary active:opacity-70"
                    }
                  >
                    <Text className="text-lg">{emoji}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </View>
      ) : null}
    </SettingsSection>
  );
}

/** Expandable icon chooser for the mobile new-bot form (character, color, emoji, or image upload). */
export function BotDraftIconPickerSection(props: {
  readonly draftIcon: BotDraftIcon | null;
  readonly fallbackBotId: string;
  readonly disabled?: boolean;
  readonly onChange: (next: BotDraftIcon | null) => void;
}) {
  const { draftIcon, fallbackBotId, disabled = false, onChange } = props;
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const [picking, setPicking] = useState(false);
  const defaultPreset = botDefaultIcon(fallbackBotId);
  const currentOverride = draftIcon?.kind === "override" ? draftIcon.icon : null;
  const activeColor: ProjectIconColor =
    currentOverride && currentOverride.kind !== "emoji"
      ? currentOverride.color
      : defaultPreset.color;
  const activeShape =
    currentOverride?.kind === "lucide" ? currentOverride.name : defaultPreset.name;

  const pickImage = () => {
    setPicking(true);
    void pickBotIconImage()
      .then((picked) => {
        if (picked !== null) {
          onChange({
            kind: "upload",
            filename: picked.filename,
            contentBase64: picked.contentBase64,
            previewUri: picked.previewUri,
          });
        }
      })
      .finally(() => setPicking(false));
  };

  const controlsDisabled = disabled || picking;

  const previewNode =
    draftIcon?.kind === "upload" && draftIcon.previewUri ? (
      <Image
        source={{ uri: draftIcon.previewUri }}
        className="size-7 rounded-md"
        resizeMode="cover"
      />
    ) : currentOverride?.kind === "emoji" ? (
      <Text className="text-xl">{currentOverride.emoji}</Text>
    ) : (
      <MobileBotPresetGlyph name={activeShape} color={activeColor} size={24} />
    );

  return (
    <SettingsSection>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        disabled={controlsDisabled}
        onPress={() => setExpanded((current) => !current)}
        className="min-h-[48px] flex-row items-center gap-3 px-4 py-3 active:opacity-70"
      >
        <View className="size-9 items-center justify-center rounded-xl border border-border bg-surface-secondary">
          {previewNode}
        </View>
        <View className="min-w-0 flex-1">
          <Text textRole="body" className="text-foreground">
            {gt`Icon`}
          </Text>
          <Text className="text-xs text-foreground-muted">
            {draftIcon === null
              ? gt`Automatic`
              : draftIcon.kind === "upload"
                ? draftIcon.filename
                : gt`Custom icon`}
          </Text>
        </View>
        <Text className="text-sm font-medium text-primary">
          {expanded ? gt`Done` : gt`Customize`}
        </Text>
      </Pressable>

      {expanded ? (
        <View className="gap-4 border-t border-border-subtle p-4">
          <View className="flex-row flex-wrap gap-2">
            <Button
              label={gt`Upload image`}
              tone="secondary"
              disabled={controlsDisabled}
              onPress={() => pickImage()}
            />
            {draftIcon !== null ? (
              <Button
                label={gt`Automatic`}
                tone="secondary"
                disabled={controlsDisabled}
                onPress={() => onChange(null)}
              />
            ) : null}
          </View>

          <View className="gap-2">
            <Text className="text-xs font-medium text-foreground-muted">{gt`Shape`}</Text>
            <View className="flex-row flex-wrap gap-2">
              {BOT_AVATAR_PRESETS.map((preset) => {
                const selected =
                  currentOverride?.kind === "lucide" && currentOverride.name === preset.name;
                return (
                  <Pressable
                    key={preset.name}
                    accessibilityRole="button"
                    accessibilityLabel={preset.name}
                    accessibilityState={{ selected }}
                    disabled={controlsDisabled}
                    onPress={() =>
                      onChange({
                        kind: "override",
                        icon: { kind: "lucide", name: preset.name, color: activeColor },
                      })
                    }
                    className={
                      selected
                        ? "size-10 items-center justify-center rounded-xl border border-primary bg-primary/10 active:opacity-70"
                        : "size-10 items-center justify-center rounded-xl border border-border-subtle bg-surface-primary active:opacity-70"
                    }
                  >
                    <MobileBotPresetGlyph name={preset.name} color={activeColor} size={24} />
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View className="gap-2">
            <Text className="text-xs font-medium text-foreground-muted">{gt`Color`}</Text>
            <View className="flex-row flex-wrap gap-2">
              {ProjectIconColor.literals.map((color) => {
                const selected = activeColor === color;
                return (
                  <Pressable
                    key={color}
                    accessibilityRole="button"
                    accessibilityLabel={color}
                    accessibilityState={{ selected }}
                    disabled={controlsDisabled}
                    onPress={() =>
                      onChange({
                        kind: "override",
                        icon: { kind: "lucide", name: activeShape, color },
                      })
                    }
                    className={
                      selected
                        ? "size-8 items-center justify-center rounded-full border-2 border-foreground"
                        : "size-8 items-center justify-center rounded-full border-2 border-transparent"
                    }
                  >
                    <View
                      className="size-5 rounded-full"
                      style={{ backgroundColor: MOBILE_BOT_COLOR_HEX[color] }}
                    />
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View className="gap-2">
            <Text className="text-xs font-medium text-foreground-muted">{gt`Emoji`}</Text>
            <View className="flex-row flex-wrap gap-2">
              {QUICK_BOT_EMOJIS.map((emoji) => {
                const selected =
                  currentOverride?.kind === "emoji" && currentOverride.emoji === emoji;
                return (
                  <Pressable
                    key={emoji}
                    accessibilityRole="button"
                    accessibilityLabel={emoji}
                    accessibilityState={{ selected }}
                    disabled={controlsDisabled}
                    onPress={() =>
                      onChange({
                        kind: "override",
                        icon: { kind: "emoji", emoji },
                      })
                    }
                    className={
                      selected
                        ? "size-10 items-center justify-center rounded-xl border border-primary bg-primary/10 active:opacity-70"
                        : "size-10 items-center justify-center rounded-xl border border-border-subtle bg-surface-primary active:opacity-70"
                    }
                  >
                    <Text className="text-lg">{emoji}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </View>
      ) : null}
    </SettingsSection>
  );
}
