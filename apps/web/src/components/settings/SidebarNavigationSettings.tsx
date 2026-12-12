import {
  NAVIGATION_ENTRY_LABELS,
  OPTIONAL_NAVIGATION_ENTRIES,
} from "@t3tools/client-runtime/navigation-entries";
import { T, useGT, useMessages, Var } from "gt-react";
import { ArrowUpIcon, ArrowDownIcon, ChartNoAxesColumnIcon, ChevronDownIcon } from "lucide-react";
import {
  useHiddenNavigationEntries,
  useNavigationEntryOrder,
} from "../../hooks/useHiddenNavigationEntries";
import { IssueGlyph } from "../issue/issuePresentation";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Button } from "../ui/button";
import { Menu, MenuCheckboxItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const NAVIGATION_ENTRY_ICONS = {
  pullRequests: PullRequestGlyph.pullRequest,
  issues: IssueGlyph.issue,
  usage: ChartNoAxesColumnIcon,
} as const;

export function SidebarNavigationSettings() {
  const gt = useGT();
  const m = useMessages();
  const setting = useSearchableSetting();
  const [hidden, setHidden] = useHiddenNavigationEntries();
  const { order, setOrder, custom } = useNavigationEntryOrder();
  const move = (index: number, delta: number) => {
    const next = order.slice();
    const [entry] = next.splice(index, 1);
    if (entry) {
      next.splice(index + delta, 0, entry);
      setOrder(next);
    }
  };
  const visibleCount = OPTIONAL_NAVIGATION_ENTRIES.filter(
    (entry) => !hidden.includes(entry),
  ).length;
  return (
    <SettingsRow
      {...setting("navigation-entries")}
      devicePreference
      description={
        <T>
          Choose which links appear in the sidebar. Settings always stays visible. Saved on this
          device.
        </T>
      }
      resetAction={
        hidden.length > 0 || custom ? (
          <SettingResetButton
            ariaLabel={gt`Show all navigation entries`}
            onClick={() => {
              setHidden([]);
              setOrder([]);
            }}
          />
        ) : null
      }
      control={
        <Menu>
          <MenuTrigger
            render={
              <Button
                variant="outline"
                size="sm"
                className="w-full justify-between sm:w-44"
                aria-label={gt`Navigation entries: ${{ enabled: visibleCount }} of ${{ total: OPTIONAL_NAVIGATION_ENTRIES.length }} on`}
              />
            }
          >
            <T>
              <Var>{visibleCount}</Var> of <Var>{OPTIONAL_NAVIGATION_ENTRIES.length}</Var> on
            </T>
            <ChevronDownIcon aria-hidden />
          </MenuTrigger>
          <MenuPopup align="end">
            {order.map((entry) => {
              const Icon = NAVIGATION_ENTRY_ICONS[entry];
              const label = m(NAVIGATION_ENTRY_LABELS[entry]);
              return (
                <MenuCheckboxItem
                  key={entry}
                  indicatorPlacement="end"
                  checked={!hidden.includes(entry)}
                  onCheckedChange={(checked) =>
                    setHidden((current) =>
                      checked ? current.filter((value) => value !== entry) : [...current, entry],
                    )
                  }
                >
                  <span className="flex items-center gap-2">
                    <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                    <span>{label}</span>
                  </span>
                </MenuCheckboxItem>
              );
            })}
          </MenuPopup>
        </Menu>
      }
    >
      <div className="flex flex-col gap-1">
        {order.map((entry, index) => {
          const label = m(NAVIGATION_ENTRY_LABELS[entry]);
          const Icon = NAVIGATION_ENTRY_ICONS[entry];
          return (
            <div key={entry} className="flex items-center gap-2 text-sm">
              <Icon className="size-4 text-muted-foreground" />
              <span
                className={
                  hidden.includes(entry) ? "flex-1 text-muted-foreground line-through" : "flex-1"
                }
              >
                {label}
              </span>
              <Button
                size="xs"
                variant="ghost"
                disabled={index === 0}
                aria-label={gt`Move ${{ label }} up`}
                onClick={() => move(index, -1)}
              >
                <ArrowUpIcon />
              </Button>
              <Button
                size="xs"
                variant="ghost"
                disabled={index === order.length - 1}
                aria-label={gt`Move ${{ label }} down`}
                onClick={() => move(index, 1)}
              >
                <ArrowDownIcon />
              </Button>
            </div>
          );
        })}
      </div>
    </SettingsRow>
  );
}
