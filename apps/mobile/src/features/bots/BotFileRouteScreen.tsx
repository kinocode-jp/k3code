import { type StaticScreenProps, useNavigation, usePreventRemove } from "@react-navigation/native";
import {
  BOT_SOUL_PATH,
  BOT_USER_PATH,
  type BotFilePath,
  type BotId,
  type BotMemoryVersion,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { TextInput as RNTextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { serverEnvironment } from "../../state/server";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import { SelectRow } from "../settings/components/SettingsFormRows";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { SettingsSection } from "../settings/components/SettingsSection";
import { useBot } from "./useBots";
import { useBotActions } from "./useBotActions";

const CURRENT = "current";

/** `MEMORY-2026-12-03T11-05-26-812Z.md` or `USER-...` as the moment it names, in local format. */
function versionLabel(name: string): string {
  const stamp = /^(?:MEMORY|USER)-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})/.exec(name);
  if (stamp === null) return name;
  const date = new Date(`${stamp[1]}T${stamp[2]}:${stamp[3]}:${stamp[4]}Z`);
  return Number.isNaN(date.getTime()) ? name : date.toLocaleString();
}

type Loaded = {
  readonly saved: string;
  readonly exists: boolean;
  readonly location: string;
  readonly versions: ReadonlyArray<BotMemoryVersion>;
};

/** One of a bot's two files, SOUL.md or MEMORY.md, read from and written back to its server. */
export function BotFileRouteScreen({
  route,
}: StaticScreenProps<{
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly path: BotFilePath;
}>) {
  const { environmentId, botId, path } = route.params;
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const actions = useBotActions(environmentId);
  const bot = useBot(environmentId, botId);
  const readFile = useAtomCommand(serverEnvironment.readBotFile, {
    label: "bot file read",
    reportFailure: false,
  });
  const writeFile = useAtomCommand(serverEnvironment.writeBotFile, {
    label: "bot file write",
    reportFailure: false,
  });
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [contents, setContents] = useState("");
  const [version, setVersion] = useState<string>(CURRENT);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const done = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the file from the server when the page opens
  useEffect(() => {
    let cancelled = false;
    void runAtomCommand(
      appAtomRegistry,
      serverEnvironment.readBotFile,
      { environmentId, input: { id: botId, path } },
      { label: "bot file read", reportFailure: false },
    ).then((result) => {
      if (cancelled) return;
      if (result._tag !== "Success") {
        setFailed(true);
        return;
      }
      const { contents: text, exists, location, versions } = result.value;
      setLoaded({ saved: text, exists, location, versions });
      setContents(text);
    });
    return () => {
      cancelled = true;
    };
  }, [environmentId, botId, path]);

  const hasChanges = loaded !== null && contents !== loaded.saved;
  usePreventRemove(hasChanges, ({ data }) => {
    if (done.current) {
      navigation.dispatch(data.action);
      return;
    }
    Dialog.alert(gt`Discard changes?`, gt`Your unsaved changes will be lost.`, [
      { text: gt`Keep editing`, style: "cancel" },
      {
        text: gt`Discard changes`,
        style: "destructive",
        onPress: () => navigation.dispatch(data.action),
      },
    ]);
  });

  // Picking a copy only fills the editor; the memory changes when the owner saves.
  const showVersion = async (next: string) => {
    setVersion(next);
    if (next === CURRENT) {
      setContents(loaded?.saved ?? "");
      return;
    }
    const result = await readFile({
      environmentId,
      input: { id: botId, path, version: next as BotMemoryVersion },
    });
    if (actions.failure(gt`Could not open that version`, result)) return;
    if (result._tag === "Success") setContents(result.value.contents);
  };

  const save = async () => {
    if (saving) return;
    setSaving(true);
    const result = await writeFile({ environmentId, input: { id: botId, path, contents } });
    setSaving(false);
    if (actions.failure(gt`Could not save ${{ file: path }}`, result)) return;
    done.current = true;
    navigation.goBack();
  };

  const title =
    path === BOT_SOUL_PATH
      ? gt`Who it is`
      : path === BOT_USER_PATH
        ? gt`About you`
        : gt`Facts it keeps`;
  const description =
    path === BOT_SOUL_PATH
      ? gt`The bot reads this at the start of every conversation. Write who it is and how it should work.`
      : path === BOT_USER_PATH
        ? gt`Your preferences, communication style, and recurring habits. The bot updates this as it works with you.`
        : gt`The bot reads this at the start of every conversation and adds to it as it learns. One line per fact, newest first.`;

  return (
    <SettingsScreen title={title} guardBack={hasChanges}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-5 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {bot === null ? null : (
          <Text className="px-2 text-sm text-foreground-muted">
            {bot.name} · {path}
          </Text>
        )}
        <Text className="px-2 text-sm text-foreground-muted">{description}</Text>
        {failed ? (
          <Text className="px-2 text-base text-danger-foreground">
            {gt`Could not open ${{ file: path }}`}
          </Text>
        ) : loaded === null ? (
          <Text className="px-2 text-base text-foreground-muted">{gt`Loading…`}</Text>
        ) : (
          <>
            {loaded.versions.length === 0 ? null : (
              <SettingsSection
                footer={gt`A copy is kept before each turn that follows a change. Pick one to bring its text back, then save.`}
              >
                <SelectRow
                  label={gt`Earlier versions`}
                  value={version === CURRENT ? gt`Now` : versionLabel(version)}
                  actions={[
                    { id: CURRENT, title: gt`Now` },
                    ...loaded.versions.map((name) => ({ id: name, title: versionLabel(name) })),
                  ]}
                  onSelect={(id) => void showVersion(id)}
                />
              </SettingsSection>
            )}
            <SettingsSection
              footer={[
                loaded.exists ? "" : gt`This file does not exist yet. Saving creates it.`,
                gt`Kept on the server at ${{ location: loaded.location }}.`,
              ]
                .filter((line) => line.length > 0)
                .join(" ")}
            >
              <View className="px-4 py-3">
                <RNTextInput
                  accessibilityLabel={path}
                  value={contents}
                  onChangeText={setContents}
                  multiline
                  readOnly={saving}
                  textAlignVertical="top"
                  autoCapitalize="none"
                  autoCorrect={false}
                  className="min-h-64 font-sans text-base text-foreground"
                />
              </View>
            </SettingsSection>
            <Button
              tone="primary"
              fullWidth
              loading={saving}
              disabled={!actions.canOperate}
              label={gt`Save`}
              onPress={() => void save()}
            />
          </>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}
