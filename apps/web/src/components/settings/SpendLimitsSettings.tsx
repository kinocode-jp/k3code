import { msg, T, useGT, useMessages } from "gt-react";
import { type SpendLimitsSettings } from "@t3tools/contracts";

import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";
import { useSearchableSetting } from "./settingsSearch";
import { SettingResetButton, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

type SpendLimitField = keyof SpendLimitsSettings;

const SPEND_FIELDS: ReadonlyArray<{
  readonly field: SpendLimitField;
  readonly label: string;
  readonly description: string;
}> = [
  {
    field: "perSessionUsd",
    label: msg("Per-session limit (USD)"),
    description: msg(
      "Cap spending on a single thread session. Warns at 80% and blocks new sends at 100% unless extended.",
    ),
  },
  {
    field: "perDayUsd",
    label: msg("Per-day limit (USD)"),
    description: msg(
      "Total estimated daily spend across the environment before blocking new sends.",
    ),
  },
  {
    field: "perMonthUsd",
    label: msg("Per-month limit (USD)"),
    description: msg(
      "Total estimated monthly spend across the environment before blocking new sends.",
    ),
  },
];

function formatLimitInput(value: number | null | undefined): string {
  return value === null || value === undefined ? "" : String(value);
}

export function SpendLimitsSettingsSection() {
  const gt = useGT();
  const messages = useMessages();
  const searchableSetting = useSearchableSetting();
  const { targets } = useSettingsScope();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const mixedSpendLimits = useScopedSettingsMixed(["spendLimits"]);
  const scopeKey = targets.map((target) => `${target.environmentId}:${target.projectId}`).join(",");
  const limits = settings.spendLimits;
  const hasAnyLimit =
    limits.perSessionUsd !== null || limits.perDayUsd !== null || limits.perMonthUsd !== null;

  const commitField = (field: SpendLimitField, raw: string) => {
    const trimmed = raw.trim();
    if (trimmed === "") {
      if (limits[field] !== null || mixedSpendLimits) {
        updateSettings({ spendLimits: { [field]: null } });
      }
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 1_000_000) {
      toastManager.add({
        type: "error",
        title: gt`Invalid spend limit`,
        description: gt`Enter a positive dollar amount or leave blank to disable.`,
      });
      return;
    }
    const rounded = Math.round(parsed * 100) / 100;
    if (rounded !== limits[field] || mixedSpendLimits) {
      updateSettings({ spendLimits: { [field]: rounded } });
    }
  };

  return (
    <SettingsSection
      {...searchableSetting("spend-limits")}
      title={gt`Spend limits`}
      headerAction={
        hasAnyLimit || mixedSpendLimits ? (
          <SettingResetButton
            ariaLabel={gt`Clear spend limits`}
            onClick={() =>
              updateSettings({
                spendLimits: { perSessionUsd: null, perDayUsd: null, perMonthUsd: null },
              })
            }
          />
        ) : null
      }
    >
      {SPEND_FIELDS.map(({ field, label, description }) => {
        const value = limits[field];
        return (
          <SettingsRow
            key={field}
            serverScoped
            settingKeys={["spendLimits"]}
            mixed={mixedSpendLimits}
            title={messages(label)}
            description={messages(description)}
            control={
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-muted-foreground">
                  <T>$</T>
                </span>
                <Input
                  key={`${scopeKey}:${field}:${formatLimitInput(value)}:${mixedSpendLimits}`}
                  type="number"
                  min={0.01}
                  step="0.5"
                  inputMode="decimal"
                  className="w-28 text-right"
                  aria-label={messages(label)}
                  defaultValue={mixedSpendLimits ? "" : formatLimitInput(value)}
                  placeholder={mixedSpendLimits ? gt`Mixed` : gt`Off`}
                  onBlur={(event) => commitField(field, event.target.value)}
                />
              </div>
            }
          />
        );
      })}
    </SettingsSection>
  );
}
