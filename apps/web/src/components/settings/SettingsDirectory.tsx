import { useSeparateFonts } from "./useSeparateFonts";
import { useNavigate } from "@tanstack/react-router";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";
import { useTheme } from "../../hooks/useTheme";
import {
  useHiddenNavigationEntries,
  useNavigationEntryOrder,
} from "../../hooks/useHiddenNavigationEntries";
import { SettingsPageContainer } from "./settingsLayout";
import { type SettingsSearchItem, settingsForThisPlatform } from "./settingsSearch";
import { type SettingsCategory, settingsCategories, settingLocation } from "./settingsCatalog";
import { useAvailableSettingsSearchItems } from "./useAvailableSettingsSearchItems";
import { useSettingsSectionPrefetch } from "./useSettingsSectionPrefetch";
import { useScopedSettings } from "./useScopedSettings";
import { useSettingsScope } from "./SettingsScopeContext";
import { changedSettings } from "./changedSettings";

function Entry({ item }: { item: SettingsSearchItem }) {
  const m = useMessages();
  const gt = useGT();
  const navigate = useNavigate();
  const preload = useSettingsSectionPrefetch();
  const target = item.targetId ?? item.id;
  return (
    <button
      type="button"
      onPointerEnter={() => preload(item.to)}
      onFocus={() => preload(item.to)}
      onClick={() => {
        void navigate({
          to: item.to,
          hash: target,
          replace: true,
          hashScrollIntoView: false,
          state: { settingsTargetHighlight: true },
        });
      }}
      className="flex min-h-10 w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <span className="min-w-0 flex-1">{m(item.title)}</span>
      {item.to === "/settings/labs" ? (
        <span className="rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground">{gt`Beta`}</span>
      ) : null}
      <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );
}

function Modified({ items }: { items: readonly SettingsSearchItem[] }) {
  const gt = useGT();
  const m = useMessages();
  const settings = useScopedSettings();
  const { targets } = useSettingsScope();
  const { theme, themeHalves, followSystem } = useTheme();
  const { custom } = useNavigationEntryOrder();
  const [separateFonts] = useSeparateFonts();
  const [hidden] = useHiddenNavigationEntries();
  const changed = changedSettings(
    settings,
    targets.map((t) => t.settings),
  );
  if (theme !== "system" || themeHalves !== null || !followSystem) changed.add("theme");
  if (separateFonts) changed.add("separate-fonts");
  if (hidden.length || custom) changed.add("navigation-entries");
  const results = items.filter((item) => changed.has(item.id));
  return (
    <div className="space-y-5">
      <p className="px-3 text-sm text-muted-foreground">{gt`Settings that differ from defaults on this device or selected hosts. Accounts and shortcuts are managed separately.`}</p>
      {results.length === 0 ? (
        <p className="px-3 py-6 text-sm text-muted-foreground">{gt`No changes to show`}</p>
      ) : null}
      {settingsCategories.map((category) => {
        const entries = results.filter((item) => settingLocation(item)?.category === category);
        return entries.length ? (
          <section key={category.id}>
            <h2 className="px-3 pb-2 text-sm font-medium">{m(category.title)}</h2>
            <div className="rounded-xl border border-border p-1">
              {entries.map((item) => (
                <Entry key={item.id} item={item} />
              ))}
            </div>
          </section>
        ) : null;
      })}
    </div>
  );
}

export function SettingsDirectory({
  category,
  changed,
}: {
  category: SettingsCategory;
  changed: boolean;
}) {
  const m = useMessages();
  const gt = useGT();
  const items = settingsForThisPlatform(useAvailableSettingsSearchItems());
  const index = new Map(items.map((item) => [item.id, item]));
  const [open, setOpen] = useState<string | null>(null);
  return (
    <SettingsPageContainer>
      {changed ? (
        <Modified items={items} />
      ) : (
        <div className="space-y-2">
          {category.topics.map(({ title, items: ids }) => {
            const entries = ids.flatMap((id) => index.get(id) ?? []);
            if (!entries.length) return null;
            const id = ids[0],
              expanded = open === id;
            return (
              <section
                key={id}
                className="overflow-hidden rounded-xl border border-border bg-card/50"
              >
                <h2>
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-controls={expanded ? "topic-" + id : undefined}
                    className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    onClick={() => setOpen(expanded ? null : id)}
                  >
                    <span className="min-w-0 flex-1 space-y-1">
                      <span className="block text-sm font-medium">{m(title)}</span>
                      {!expanded ? (
                        <span className="block truncate text-xs text-muted-foreground">
                          {entries
                            .slice(0, 3)
                            .map((item) => m(item.title))
                            .join(" · ")}
                        </span>
                      ) : null}
                    </span>
                    <ChevronDownIcon className={expanded ? "size-4 rotate-180" : "size-4"} />
                  </button>
                </h2>
                {expanded ? (
                  <div id={"topic-" + id} className="border-t border-border p-1">
                    {entries.slice(0, 7).map((item) => (
                      <Entry key={item.id} item={item} />
                    ))}
                    {entries.length > 7 ? (
                      <details>
                        <summary className="cursor-pointer px-3 py-2 text-xs text-muted-foreground">{gt`Advanced`}</summary>
                        {entries.slice(7).map((item) => (
                          <Entry key={item.id} item={item} />
                        ))}
                      </details>
                    ) : null}
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
      )}
    </SettingsPageContainer>
  );
}
