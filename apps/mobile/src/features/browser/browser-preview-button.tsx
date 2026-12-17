import { useGT, plural, part } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";

export function BrowserPreviewButton(props: {
  readonly count: number;
  readonly onPress: () => void;
  readonly inComposer?: boolean;
}) {
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`${plural(
        { count: props.count },
        {
          "=1": "View browser",
          other: part`View ${{ count: props.count }} browser tabs`,
        },
      )}`}
      accessibilityHint={gt`Watch and control browser tabs open in this thread`}
      onPress={props.onPress}
      hitSlop={props.inComposer ? 6 : 0}
      className={
        props.inComposer
          ? "size-8 shrink-0 items-center justify-center rounded-full border border-border-subtle bg-card/95 active:opacity-70"
          : "size-11 shrink-0 items-center justify-center rounded-full active:bg-subtle"
      }
    >
      <SymbolView name="globe" size={18} tintColorClassName="accent-icon" type="monochrome" />
      <View
        pointerEvents="none"
        className={
          props.inComposer
            ? "absolute -right-1 -top-1 min-w-4 items-center rounded-full bg-primary px-1"
            : "absolute right-1 top-1 min-w-4 items-center rounded-full bg-primary px-1"
        }
      >
        <AppText className="text-2xs font-t3-bold text-primary-foreground">{props.count}</AppText>
      </View>
    </Pressable>
  );
}
