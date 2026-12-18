import { CommonActions, useNavigation, useRoute } from "@react-navigation/native";
import { use, type ComponentProps } from "react";
import { AppText } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { Platform } from "react-native";

import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { RowPressable } from "../../../components/ui/RowPressable";
import { cn } from "../../../lib/cn";
import type { SettingsLegalDocumentTarget, SettingsPageTarget } from "./settings-page-targets";
import { SettingsSidebarContext } from "./SettingsSection";
import type { SettingsTopic } from "../settings-topics";
import { openSettings, openSettingsTopic } from "../settings-navigation";

export function SettingsRow(props: {
  readonly disabled?: boolean;
  readonly icon: ComponentProps<typeof ListRow>["icon"];
  readonly label: string;
  readonly value?: string;
  readonly valuePosition?: "below" | "trailing";
  readonly target?: SettingsPageTarget;
  readonly topic?: SettingsTopic;
  readonly fullScreenTarget?: SettingsLegalDocumentTarget;
  readonly showSelection?: boolean;
  readonly onPress?: () => void;
  readonly onLongPress?: () => void;
  readonly tile?: boolean;
}) {
  const navigation = useNavigation();
  const sidebar = use(SettingsSidebarContext);
  // The Settings list opens pages in place of the detail column; a page's own rows push below.
  const inList = ["Home", "Settings"].includes(useRoute().name);
  const valueBelow =
    props.valuePosition === "below" ||
    (props.valuePosition === undefined && Platform.OS === "android");
  const content = {
    onLongPress: props.onLongPress,
    icon: props.icon,
    label: props.label,
    description: valueBelow ? props.value : undefined,
    detail: valueBelow ? undefined : props.value,
    disabled: props.disabled,
  };
  const onPress = () => {
    if (props.topic) openSettingsTopic(navigation, props.topic);
    else if (props.target) {
      if (inList) openSettings(navigation, props.target);
      else navigation.dispatch(CommonActions.navigate(props.target));
    } else if (props.fullScreenTarget) {
      navigation.navigate(props.fullScreenTarget);
    } else {
      props.onPress?.();
    }
  };
  if (props.tile)
    return (
      <RowPressable
        accessibilityRole="button"
        accessibilityLabel={props.label}
        disabled={props.disabled}
        onPress={onPress}
        onLongPress={props.onLongPress}
        className={cn(
          "min-h-20 items-center justify-center gap-1 rounded-2xl bg-card p-2",
          props.disabled && "opacity-50",
          sidebar?.selected === (props.topic ?? props.target) &&
            props.target &&
            "bg-thread-selected",
        )}
      >
        {props.icon && (
          <SymbolView name={props.icon} size={19} tintColorClassName="accent-foreground" />
        )}
        <AppText className="text-center text-sm text-foreground">{props.label}</AppText>
        {props.value && (
          <AppText className="absolute right-2 top-1 text-xs font-semibold text-primary">
            {props.value}
          </AppText>
        )}
      </RowPressable>
    );
  if (sidebar) {
    const selected =
      props.showSelection !== false &&
      props.target !== undefined &&
      (props.topic ?? props.target) === sidebar.selected;
    return (
      <RowPressable
        accessibilityRole="button"
        accessibilityLabel={[props.label, props.value].filter(Boolean).join(", ")}
        accessibilityState={{ disabled: Boolean(props.disabled), selected }}
        disabled={props.disabled}
        onPress={onPress}
        onLongPress={props.onLongPress}
        className={cn("rounded-2xl", selected && "bg-thread-selected")}
      >
        <ListRowLayout {...content} />
      </RowPressable>
    );
  }
  return <ListRow {...content} onPress={onPress} />;
}
