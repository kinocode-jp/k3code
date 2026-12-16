import { msg, T, useGT, useMessages } from "gt-react";
import { type SpendLimitsSettings } from "@t3tools/contracts";

import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";
import { useSearchableSetting } from "./settingsSearch";
import { SettingResetButton, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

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
  const scopeKey = targets.map((target) => `${target.environmentId}:${target.projectId}`).join(",");
  const limits = settings.spendLimits;
  const isMixed = (field: SpendLimitField) =>
    targets.some((target) => (target.settings.spendLimits?.[field] ?? null) !== limits[field]);
  const hasAnyLimit = SPEND_FIELDS.some(({ field }) => limits[field] != null || isMixed(field));

  const commitField = (field: SpendLimitField, input: HTMLInputElement) => {
    const mixed = isMixed(field);
    const trimmed = input.value.trim();
    if (!input.validity.badInput && trimmed === "") {
      if (targets.some((target) => target.projectId !== null)) input.value = input.defaultValue;
      if (!mixed && limits[field] != null) {
        updateSettings({ spendLimits: { [field]: null } });
      }
      return;
    }
    const parsed = Number(trimmed);
    const rounded = Math.round(parsed * 100) / 100;
    if (input.validity.badInput || !Number.isFinite(parsed) || rounded <= 0 || parsed > 1_000_000) {
      input.value = input.defaultValue;
      toastManager.add({
        type: "error",
        title: gt`Invalid spend limit`,
        description: gt`Enter a positive dollar amount or leave blank to disable.`,
      });
      return;
    }
    if (rounded !== limits[field] || mixed) {
      updateSettings({ spendLimits: { [field]: rounded } });
    }
  };

  return (
    <SettingsSection
      {...searchableSetting("spend-limits")}
      title={gt`Spend limits`}
      headerAction={
        hasAnyLimit ? (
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
        const mixedSpendLimits = isMixed(field);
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
                  step="0.01"
                  inputMode="decimal"
                  className="w-28 text-right"
                  aria-label={messages(label)}
                  defaultValue={mixedSpendLimits ? "" : formatLimitInput(value)}
                  placeholder={mixedSpendLimits ? gt`Mixed` : gt`Off`}
                  onBlur={(event) => commitField(field, event.currentTarget)}
                />
              </div>
            }
          />
        );
      })}
    </SettingsSection>
  );
}
