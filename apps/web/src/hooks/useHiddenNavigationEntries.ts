import { OPTIONAL_NAVIGATION_ENTRIES } from "@t3tools/client-runtime/navigation-entries";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "./useLocalStorage";

const HiddenNavigationEntries = Schema.Array(Schema.Literals(OPTIONAL_NAVIGATION_ENTRIES));
const DEFAULT_HIDDEN_ENTRIES: typeof HiddenNavigationEntries.Type = [];

export function useHiddenNavigationEntries() {
  return useLocalStorage(
    "t3code.hiddenNavigationEntries",
    DEFAULT_HIDDEN_ENTRIES,
    HiddenNavigationEntries,
  );
}

export function useNavigationEntryOrder() {
  const [stored, setOrder] = useLocalStorage(
    "k3code.navigationEntryOrder",
    DEFAULT_HIDDEN_ENTRIES,
    HiddenNavigationEntries,
  );
  const order = [...new Set([...stored, ...OPTIONAL_NAVIGATION_ENTRIES])];
  return {
    order,
    setOrder,
    custom: order.some((entry, index) => entry !== OPTIONAL_NAVIGATION_ENTRIES[index]),
  };
}
