import { useGT, useMessages } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { Pressable, View } from "react-native";
import Reanimated, { ReduceMotion, useAnimatedStyle, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  DEFAULT_BOTTOM_BAR_TAB_ORDER,
  DEFAULT_HIDDEN_NAVIGATION_TABS,
  moveBottomBarTab,
  resolveHiddenNavigationTabs,
  toggleNavigationTabVisibility,
  type BottomBarTab,
} from "../layout/workspace/navigation-tab-order";
import { AppText as Text } from "../../components/ui/AppText";
import { IconButton } from "../../components/ui/IconButton";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { SymbolView } from "../../components/ui/AppSymbol";
import { cn } from "../../lib/cn";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  BOTTOM_BAR_TAB_ICONS,
  WORKSPACE_BOTTOM_BAR_LABELS,
  useBottomBarTabOrder,
  useVisibleBottomBarTabs,
} from "../layout/workspace/navigation-tabs";
import { SettingsDragHandle } from "./components/SettingsDragHandle";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";

export function SettingsNavigationRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const order = useBottomBarTabOrder();
  const visibleTabs = useVisibleBottomBarTabs();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const hidden = resolveHiddenNavigationTabs(
    AsyncResult.isSuccess(preferences) ? preferences.value.hiddenNavigationTabs : undefined,
  );
  const ready = AsyncResult.isSuccess(preferences) && !preferences.waiting;
  const save = useAtomCommand(saveMobilePreferences);
  const [drag, setDrag] = useState<{
    readonly tab: BottomBarTab;
    readonly translation: number;
  } | null>(null);
  const [rowHeight, setRowHeight] = useState(0);
  // Each drop remounts the rows so the new order and the cleared offsets land in one frame.
  const [drops, setDrops] = useState(0);

  const dropPosition = (fromIndex: number, translation: number) => {
    const steps = rowHeight > 0 ? Math.round(translation / rowHeight) : 0;
    return Math.min(order.length - 1, Math.max(0, fromIndex + steps));
  };

  const dragFrom = drag ? order.indexOf(drag.tab) : -1;
  const dragTo = drag && dragFrom !== -1 ? dropPosition(dragFrom, drag.translation) : -1;

  const moveTabTo = (tab: BottomBarTab, position: number) => {
    void save({
      transform: (current) => ({
        navigationTabOrder: moveBottomBarTab(current.navigationTabOrder, tab, position),
      }),
    });
  };

  return (
    <SettingsScreen title={gt`Navigation tabs`}>
      <ScreenScrollView
        scrollEnabled={drag === null}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-4 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        <Text className="px-2 text-sm text-foreground-muted">
          {gt`Choose which tabs appear in the bottom navigation bar and reorder them. Enabling more than four tabs scrolls the bar horizontally without shrinking buttons. Settings cannot be hidden, but can be moved. Saved on this device.`}
        </Text>
        <SettingsSection title={gt`Tab order`}>
          {order.map((tab, index) => {
            const isSettings = tab === "settings";
            const isHidden = !isSettings && hidden.includes(tab);
            const visibleIndex = visibleTabs.indexOf(tab);
            const label = m(WORKSPACE_BOTTOM_BAR_LABELS[tab]);
            const shift =
              dragFrom === -1 || index === dragFrom
                ? 0
                : dragFrom < dragTo && index > dragFrom && index <= dragTo
                  ? -rowHeight
                  : dragFrom > dragTo && index < dragFrom && index >= dragTo
                    ? rowHeight
                    : 0;
            return (
              <NavigationTabRow
                key={`${tab}:${drops}`}
                tab={tab}
                label={label}
                statusText={
                  isSettings
                    ? gt`Tab ${{ position: visibleIndex + 1 }} · Always shown`
                    : isHidden
                      ? gt({ context: "navigation tab visibility status" })`Hidden`
                      : gt`Tab ${{ position: visibleIndex + 1 }}`
                }
                isSettings={isSettings}
                isHidden={isHidden}
                position={index + 1}
                count={order.length}
                ready={ready}
                offset={index === dragFrom ? (drag?.translation ?? 0) : shift}
                lifted={index === dragFrom}
                onHeight={setRowHeight}
                onToggleVisibility={() => {
                  if (isSettings) return;
                  void save({
                    transform: (current) => ({
                      hiddenNavigationTabs: toggleNavigationTabVisibility(
                        current.hiddenNavigationTabs,
                        tab,
                      ),
                    }),
                  });
                }}
                onDragStart={() => setDrag({ tab, translation: 0 })}
                onDragMove={(translation) => setDrag({ tab, translation })}
                onDragEnd={(translation, cancelled) => {
                  setDrag(null);
                  setDrops((count) => count + 1);
                  if (!cancelled) {
                    const nextPosition = dropPosition(index, translation);
                    if (nextPosition !== index) moveTabTo(tab, nextPosition);
                  }
                }}
                onStep={(direction) => moveTabTo(tab, index + (direction === "up" ? -1 : 1))}
              />
            );
          })}
        </SettingsSection>
        <Button
          label={gt`Reset tabs`}
          tone="text"
          disabled={!ready}
          onPress={() => {
            void save({
              navigationTabOrder: [...DEFAULT_BOTTOM_BAR_TAB_ORDER],
              hiddenNavigationTabs: [...DEFAULT_HIDDEN_NAVIGATION_TABS],
            });
          }}
        />
      </ScreenScrollView>
    </SettingsScreen>
  );
}

function NavigationTabRow(props: {
  readonly tab: BottomBarTab;
  readonly label: string;
  readonly statusText: string;
  readonly isSettings: boolean;
  readonly isHidden: boolean;
  readonly position: number;
  readonly count: number;
  readonly ready: boolean;
  readonly offset: number;
  readonly lifted: boolean;
  readonly onHeight: (height: number) => void;
  readonly onToggleVisibility: () => void;
  readonly onDragStart: () => void;
  readonly onDragMove: (translation: number) => void;
  readonly onDragEnd: (translation: number, cancelled: boolean) => void;
  readonly onStep: (direction: "up" | "down") => void;
}) {
  const gt = useGT();
  const { lifted, offset } = props;
  const style = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: lifted
          ? offset
          : withTiming(offset, { duration: 160, reduceMotion: ReduceMotion.System }),
      },
    ],
    zIndex: lifted ? 1 : 0,
  }));

  return (
    <Reanimated.View
      style={style}
      onLayout={(event) => props.onHeight(event.nativeEvent.layout.height)}
      className={cn(
        "flex-row items-center bg-grouped-card pl-4 pr-1",
        props.position > 1 && !lifted && "border-t border-border-subtle",
        lifted && "shadow-md",
      )}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{
          disabled: !props.ready || props.isSettings,
          selected: !props.isHidden,
        }}
        accessibilityLabel={
          props.isSettings
            ? gt`Settings is always shown`
            : props.isHidden
              ? gt`Show ${{ tab: props.label }}`
              : gt`Hide ${{ tab: props.label }}`
        }
        disabled={!props.ready || props.isSettings}
        onPress={props.onToggleVisibility}
        className="flex-1 flex-row items-center gap-3 py-3 active:opacity-70"
      >
        <SymbolView
          name={BOTTOM_BAR_TAB_ICONS[props.tab]}
          size={22}
          tintColorClassName={props.isHidden ? "accent-foreground-muted" : "accent-icon"}
        />
        <View className="flex-1">
          <Text className={props.isHidden ? "text-foreground-muted" : undefined}>
            {props.label}
          </Text>
          <Text className="text-xs text-foreground-muted">{props.statusText}</Text>
        </View>
      </Pressable>
      <IconButton
        icon={props.isHidden ? "eye.slash" : "eye"}
        accessibilityLabel={
          props.isSettings
            ? gt`Settings is always shown`
            : props.isHidden
              ? gt`Show ${{ tab: props.label }}`
              : gt`Hide ${{ tab: props.label }}`
        }
        disabled={!props.ready || props.isSettings}
        onPress={props.onToggleVisibility}
      />
      {props.ready ? (
        <SettingsDragHandle
          title={props.label}
          canMoveUp={props.position > 1}
          canMoveDown={props.position < props.count}
          onStart={props.onDragStart}
          onMove={props.onDragMove}
          onEnd={props.onDragEnd}
          onStep={props.onStep}
        />
      ) : null}
    </Reanimated.View>
  );
}
