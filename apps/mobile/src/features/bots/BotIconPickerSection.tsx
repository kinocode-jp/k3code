import {
  BOT_AVATAR_PRESETS,
  ProjectIconColor,
  botDefaultIcon,
  type Bot,
  type EnvironmentId,
  type ProjectBotBodyColor,
  type ProjectHexColor,
  type ProjectIconOverride,
} from "@t3tools/contracts";
import { getBotCharacter, normalizeBotHexColor } from "@t3tools/shared/botCharacters";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Image, Pressable, TextInput, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useProjects } from "../../state/entities";
import { SettingsSection } from "../settings/components/SettingsSection";
import type { BotDraftIcon } from "./bot-draft-state";
import {
  MOBILE_BOT_BODY_COLOR_HEX,
  MOBILE_BOT_COLOR_HEX,
  MOBILE_BOT_DEFAULT_BODY_HEX,
  MOBILE_BOT_EYE_BLACK_HEX,
  MOBILE_BOT_EYE_WHITE_HEX,
  MobileBotIcon,
  MobileBotPresetGlyph,
} from "./MobileBotIcon";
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

const EXTRA_EYE_HEXES = [
  { hex: MOBILE_BOT_EYE_WHITE_HEX as ProjectHexColor, kind: "white" as const },
  { hex: MOBILE_BOT_EYE_BLACK_HEX as ProjectHexColor, kind: "black" as const },
] as const;

function buildLucideOverride(input: {
  readonly shape: string;
  readonly color: ProjectIconColor;
  readonly eyeColor?: ProjectHexColor | undefined;
  readonly bodyColor?: ProjectBotBodyColor | undefined;
}): ProjectIconOverride {
  return {
    kind: "lucide",
    name: input.shape,
    color: input.color,
    ...(input.eyeColor === undefined ? {} : { eyeColor: input.eyeColor }),
    ...(input.bodyColor === undefined ? {} : { bodyColor: input.bodyColor }),
  };
}

function BotMushroomColorControls(props: {
  readonly activeShape: string;
  readonly activeColor: ProjectIconColor;
  readonly activeEyeColor: ProjectHexColor | undefined;
  readonly activeBodyColor: ProjectBotBodyColor | undefined;
  readonly disabled: boolean;
  readonly onSelect: (override: ProjectIconOverride) => void;
}) {
  const { activeShape, activeColor, activeEyeColor, activeBodyColor, disabled, onSelect } = props;
  const gt = useGT();
  const resolvedEyeHex = activeEyeColor ?? MOBILE_BOT_COLOR_HEX[activeColor];
  const [hexDraft, setHexDraft] = useState(resolvedEyeHex);
  const [lastSyncedHex, setLastSyncedHex] = useState(resolvedEyeHex);
  if (resolvedEyeHex !== lastSyncedHex) {
    setLastSyncedHex(resolvedEyeHex);
    setHexDraft(resolvedEyeHex);
  }

  return (
    <>
      <View className="gap-2">
        <Text className="text-xs font-medium text-foreground-muted">{gt`Eye color`}</Text>
        <View className="flex-row flex-wrap items-center gap-2">
          {ProjectIconColor.literals.map((color) => {
            const selected = activeEyeColor === undefined && activeColor === color;
            return (
              <Pressable
                key={color}
                accessibilityRole="button"
                accessibilityLabel={color}
                accessibilityState={{ selected }}
                disabled={disabled}
                onPress={() =>
                  onSelect(
                    buildLucideOverride({
                      shape: activeShape,
                      color,
                      bodyColor: activeBodyColor,
                    }),
                  )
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
          {EXTRA_EYE_HEXES.map((extra) => {
            const selected = activeEyeColor?.toLowerCase() === extra.hex;
            return (
              <Pressable
                key={extra.hex}
                accessibilityRole="button"
                accessibilityLabel={extra.kind === "white" ? gt`White` : gt`Black`}
                accessibilityState={{ selected }}
                disabled={disabled}
                onPress={() =>
                  onSelect(
                    buildLucideOverride({
                      shape: activeShape,
                      color: activeColor,
                      eyeColor: extra.hex,
                      bodyColor: activeBodyColor,
                    }),
                  )
                }
                className={
                  selected
                    ? "size-8 items-center justify-center rounded-full border-2 border-foreground"
                    : "size-8 items-center justify-center rounded-full border-2 border-transparent"
                }
              >
                <View
                  className="size-5 rounded-full border border-border-subtle"
                  style={{ backgroundColor: extra.hex }}
                />
              </Pressable>
            );
          })}
        </View>
        <View className="flex-row items-center gap-2 pt-1">
          <View
            className="size-6 rounded-full border border-border"
            style={{ backgroundColor: resolvedEyeHex }}
          />
          <TextInput
            value={hexDraft}
            editable={!disabled}
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={7}
            placeholder="#ff6e61"
            accessibilityLabel={gt`Eye color hex`}
            onChangeText={(next) => {
              setHexDraft(next);
              const parsed = normalizeBotHexColor(next);
              if (parsed) {
                setLastSyncedHex(parsed);
                onSelect(
                  buildLucideOverride({
                    shape: activeShape,
                    color: activeColor,
                    eyeColor: parsed,
                    bodyColor: activeBodyColor,
                  }),
                );
              }
            }}
            className="h-9 min-w-[112px] rounded-lg border border-border bg-surface-primary px-2.5 font-mono text-sm text-foreground"
          />
        </View>
      </View>

      <View className="gap-2">
        <Text className="text-xs font-medium text-foreground-muted">{gt`Body color`}</Text>
        <View className="flex-row flex-wrap gap-2">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Default`}
            accessibilityState={{ selected: activeBodyColor === undefined }}
            disabled={disabled}
            onPress={() =>
              onSelect(
                buildLucideOverride({
                  shape: activeShape,
                  color: activeColor,
                  eyeColor: activeEyeColor,
                }),
              )
            }
            className={
              activeBodyColor === undefined
                ? "size-8 items-center justify-center rounded-full border-2 border-foreground"
                : "size-8 items-center justify-center rounded-full border-2 border-transparent"
            }
          >
            <View
              className="size-5 rounded-full border border-border-subtle"
              style={{ backgroundColor: MOBILE_BOT_DEFAULT_BODY_HEX }}
            />
          </Pressable>
          {ProjectIconColor.literals.map((bodyColor) => {
            const selected = activeBodyColor === bodyColor;
            return (
              <Pressable
                key={bodyColor}
                accessibilityRole="button"
                accessibilityLabel={bodyColor}
                accessibilityState={{ selected }}
                disabled={disabled}
                onPress={() =>
                  onSelect(
                    buildLucideOverride({
                      shape: activeShape,
                      color: activeColor,
                      eyeColor: activeEyeColor,
                      bodyColor,
                    }),
                  )
                }
                className={
                  selected
                    ? "size-8 items-center justify-center rounded-full border-2 border-foreground"
                    : "size-8 items-center justify-center rounded-full border-2 border-transparent"
                }
              >
                <View
                  className="size-5 rounded-full border border-border-subtle"
                  style={{ backgroundColor: MOBILE_BOT_BODY_COLOR_HEX[bodyColor] }}
                />
              </Pressable>
            );
          })}
        </View>
      </View>
    </>
  );
}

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
  const activeEyeColor: ProjectHexColor | undefined =
    currentIcon?.kind === "lucide" ? currentIcon.eyeColor : undefined;
  const activeBodyColor: ProjectBotBodyColor | undefined =
    currentIcon?.kind === "lucide" ? currentIcon.bodyColor : undefined;
  const activeShape = currentIcon?.kind === "lucide" ? currentIcon.name : defaultPreset.name;
  const mushroomShape = getBotCharacter(activeShape) !== null ? activeShape : defaultPreset.name;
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
                      void applyIcon(
                        buildLucideOverride({
                          shape: preset.name,
                          color: activeColor,
                          eyeColor: activeEyeColor,
                          bodyColor: activeBodyColor,
                        }),
                      )
                    }
                    className={
                      selected
                        ? "size-10 items-center justify-center rounded-xl border border-primary bg-primary/10 active:opacity-70"
                        : "size-10 items-center justify-center rounded-xl border border-border-subtle bg-surface-primary active:opacity-70"
                    }
                  >
                    <MobileBotPresetGlyph
                      name={preset.name}
                      color={activeColor}
                      eyeColor={activeEyeColor}
                      bodyColor={activeBodyColor}
                      size={24}
                    />
                  </Pressable>
                );
              })}
            </View>
          </View>

          <BotMushroomColorControls
            activeShape={mushroomShape}
            activeColor={activeColor}
            activeEyeColor={activeEyeColor}
            activeBodyColor={activeBodyColor}
            disabled={disabled}
            onSelect={(override) => void applyIcon(override)}
          />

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
  const activeEyeColor: ProjectHexColor | undefined =
    currentOverride?.kind === "lucide" ? currentOverride.eyeColor : undefined;
  const activeBodyColor: ProjectBotBodyColor | undefined =
    currentOverride?.kind === "lucide" ? currentOverride.bodyColor : undefined;
  const activeShape =
    currentOverride?.kind === "lucide" ? currentOverride.name : defaultPreset.name;
  const mushroomShape = getBotCharacter(activeShape) !== null ? activeShape : defaultPreset.name;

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
      <MobileBotPresetGlyph
        name={activeShape}
        color={activeColor}
        eyeColor={activeEyeColor}
        bodyColor={activeBodyColor}
        size={24}
      />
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
                        icon: buildLucideOverride({
                          shape: preset.name,
                          color: activeColor,
                          eyeColor: activeEyeColor,
                          bodyColor: activeBodyColor,
                        }),
                      })
                    }
                    className={
                      selected
                        ? "size-10 items-center justify-center rounded-xl border border-primary bg-primary/10 active:opacity-70"
                        : "size-10 items-center justify-center rounded-xl border border-border-subtle bg-surface-primary active:opacity-70"
                    }
                  >
                    <MobileBotPresetGlyph
                      name={preset.name}
                      color={activeColor}
                      eyeColor={activeEyeColor}
                      bodyColor={activeBodyColor}
                      size={24}
                    />
                  </Pressable>
                );
              })}
            </View>
          </View>

          <BotMushroomColorControls
            activeShape={mushroomShape}
            activeColor={activeColor}
            activeEyeColor={activeEyeColor}
            activeBodyColor={activeBodyColor}
            disabled={controlsDisabled}
            onSelect={(icon) => onChange({ kind: "override", icon })}
          />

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
