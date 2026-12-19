import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { tabBadgeLabel, type WorkspaceTabBadge } from "./tab-badges";

/**
 * A tab bar's notification count. The native bars draw their own; the bars built in JS use this,
 * so a count sits on the icon's top-trailing corner the way it does in the system bars.
 */
export function TabNotificationBadge(props: { readonly badge: WorkspaceTabBadge }) {
  const label = tabBadgeLabel(props.badge);
  if (label === null) return null;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className={
        props.badge.attention
          ? "absolute -right-2 -top-1 min-w-[17px] items-center justify-center rounded-full bg-warning px-1 py-px"
          : "absolute -right-2 -top-1 min-w-[17px] items-center justify-center rounded-full bg-primary px-1 py-px"
      }
    >
      <Text
        className={
          props.badge.attention
            ? "text-[10px] font-t3-bold text-warning-foreground"
            : "text-[10px] font-t3-bold text-primary-foreground"
        }
        numberOfLines={1}
      >
        {label}
      </Text>
    </View>
  );
}
