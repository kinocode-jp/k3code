import {
  ANTIGRAVITY_DEFAULT_MODEL,
  DEFAULT_PROVIDER_FALLBACK_ATTEMPTS,
  DEFAULT_PROVIDER_FALLBACK_ERROR_CLASSES,
  isManagedSettingPath,
  MAX_PROVIDER_FALLBACK_ATTEMPTS,
  MAX_PROVIDER_FALLBACK_CHAIN,
  MIN_PROVIDER_FALLBACK_ATTEMPTS,
  type EnvironmentId,
  type ModelSelection,
  type ProviderFallbackErrorClass,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import { createModelSelection, pickModelSelection } from "@t3tools/shared/model";
import {
  isProviderModelSubProviderAvailable,
  unavailableSubProviderNames,
} from "@t3tools/shared/providerFallback";
import { T, useGT } from "gt-react";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, Trash2Icon } from "lucide-react";

import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import {
  isProviderInstancePickerReady,
  providerInstanceEntriesFor,
  resolveProjectDefaultProviderModelSelection,
} from "../../providerInstances";
import { useManagedPolicy } from "../../state/managedPolicy";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import {
  SETTINGS_PICKER_TRIGGER_CLASSNAME,
  SettingResetButton,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { useOptionalSettingsScope } from "./SettingsScopeContext";
import { useSearchableSetting } from "./settingsSearch";

const FALLBACK_ATTEMPT_OPTIONS = Array.from(
  { length: MAX_PROVIDER_FALLBACK_ATTEMPTS - MIN_PROVIDER_FALLBACK_ATTEMPTS + 1 },
  (_, index) => MIN_PROVIDER_FALLBACK_ATTEMPTS + index,
);

const ERROR_CLASS_ORDER: ReadonlyArray<ProviderFallbackErrorClass> = [
  "usage_limit",
  "provider_error",
  "transport_error",
  "unknown",
];

function selectionKey(selection: Pick<ModelSelection, "instanceId" | "model">): string {
  return `${selection.instanceId}\0${selection.model}`;
}

export function ProviderFallbackSettings({
  environmentId,
  environmentLabel,
  providers,
  readOnly = false,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel?: string | undefined;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly readOnly?: boolean;
}) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const settings = useEnvironmentSettings(environmentId);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const managedPolicy = useManagedPolicy(environmentId);
  const scopeContext = useOptionalSettingsScope();
  const isProjectScope =
    scopeContext !== null &&
    (scopeContext.scope.kind === "project" || scopeContext.scope.kind === "checkout");
  const lockReasonFor = (key: keyof ServerSettings): string | undefined => {
    if (managedPolicy !== undefined && isManagedSettingPath(managedPolicy, key)) {
      return gt`Managed by ${{ organization: managedPolicy.organization }}.`;
    }
    if (readOnly) {
      return environmentLabel
        ? gt`This connection lacks permission to change settings on ${{ environments: environmentLabel }}.`
        : gt`This connection lacks permission to change settings on the selected environment.`;
    }
    if (isProjectScope) {
      return gt`Environment-wide setting. Select an environment to change it.`;
    }
    return undefined;
  };
  const entries = providerInstanceEntriesFor(providers, settings, null);
  const defaultSelection = resolveProjectDefaultProviderModelSelection(providers, settings, null);
  const fallbackSelection = settings.fallbackModelSelection ?? defaultSelection;
  const fallbackEntry = entries.find((entry) => entry.instanceId === fallbackSelection?.instanceId);
  const fallbackModelOptions = getCustomModelOptionsByInstance(
    settings,
    providers,
    fallbackSelection?.instanceId,
    fallbackSelection?.model,
  );
  const unavailableModelMessage = gt`This model is unavailable on this environment.`;
  const allModelOptions = getCustomModelOptionsByInstance(settings, providers);
  const availableSlugsByInstance = new Map<ModelSelection["instanceId"], ReadonlySet<string>>();
  for (const entry of entries) {
    if (
      !entry.enabled ||
      !entry.isAvailable ||
      !entry.installed ||
      entry.status === "error" ||
      entry.status === "disabled" ||
      entry.snapshot.auth.status === "unauthenticated" ||
      !isProviderInstancePickerReady(entry)
    ) {
      continue;
    }
    const unavailableSubs = unavailableSubProviderNames(entry.snapshot);
    const snapshotSubProviders =
      unavailableSubs !== null
        ? new Map(entry.snapshot.models.map((item) => [item.slug, item.subProvider]))
        : null;
    const availableSlugs = new Set<string>();
    for (const option of allModelOptions.get(entry.instanceId) ?? []) {
      if (option.isUnavailable) continue;
      if (entry.driverKind === "antigravity" && option.slug === ANTIGRAVITY_DEFAULT_MODEL) continue;
      if (
        snapshotSubProviders !== null &&
        !isProviderModelSubProviderAvailable(unavailableSubs, {
          subProvider: snapshotSubProviders.get(option.slug),
        })
      ) {
        continue;
      }
      availableSlugs.add(option.slug);
    }
    availableSlugsByInstance.set(entry.instanceId, availableSlugs);
  }
  const modelDisabledReason = (
    instanceId: ModelSelection["instanceId"],
    model: string,
  ): string | null =>
    availableSlugsByInstance.get(instanceId)?.has(model) ? null : unavailableModelMessage;

  const chain = settings.providerFallbackChain;
  const errorClasses = settings.providerFallbackErrorClasses;
  const limitsOnly =
    settings.providerFallbackOnError &&
    errorClasses.length === 1 &&
    errorClasses[0] === "usage_limit";

  const firstAvailableSelection = (): ModelSelection | null => {
    const used = new Set(chain.map(selectionKey));
    for (const entry of entries) {
      if (!entry.enabled || !entry.isAvailable) continue;
      const options = allModelOptions.get(entry.instanceId) ?? [];
      for (const option of options) {
        if (modelDisabledReason(entry.instanceId, option.slug) !== null) continue;
        const candidate: ModelSelection = { instanceId: entry.instanceId, model: option.slug };
        if (!used.has(selectionKey(candidate))) {
          return candidate;
        }
      }
    }
    return null;
  };

  const addFallbackEntry = () => {
    if (chain.length >= MAX_PROVIDER_FALLBACK_CHAIN) return;
    const next = firstAvailableSelection();
    if (!next) return;
    void updateSettings({ providerFallbackChain: [...chain, next] });
  };

  const updateFallbackEntry = (index: number, nextSelection: ModelSelection) => {
    const nextKey = selectionKey(nextSelection);
    if (chain.some((item, idx) => idx !== index && selectionKey(item) === nextKey)) {
      return;
    }
    const next = chain.map((item, idx) => (idx === index ? nextSelection : item));
    void updateSettings({ providerFallbackChain: next });
  };

  const removeFallbackEntry = (index: number) => {
    void updateSettings({ providerFallbackChain: chain.filter((_, idx) => idx !== index) });
  };

  const moveFallbackEntry = (index: number, delta: -1 | 1) => {
    const targetIndex = index + delta;
    if (targetIndex < 0 || targetIndex >= chain.length) return;
    const next = [...chain];
    const [moved] = next.splice(index, 1);
    if (!moved) return;
    next.splice(targetIndex, 0, moved);
    void updateSettings({ providerFallbackChain: next });
  };

  const toggleErrorClass = (errorClass: ProviderFallbackErrorClass) => {
    const has = errorClasses.includes(errorClass);
    const next = has
      ? errorClasses.filter((item) => item !== errorClass)
      : [...errorClasses, errorClass];
    void updateSettings({ providerFallbackErrorClasses: next });
  };

  const errorClassLabel = (errorClass: ProviderFallbackErrorClass): string => {
    switch (errorClass) {
      case "usage_limit":
        return gt`Usage / rate limits`;
      case "provider_error":
        return gt`Provider errors`;
      case "transport_error":
        return gt`Connection errors`;
      case "unknown":
        return gt`Unknown errors`;
    }
  };

  return (
    <SettingsSection id="provider-fallback" title={gt`Automatic fallback`}>
      <SettingsRow
        managed={lockReasonFor("providerFallbackOnError")}
        {...searchableSetting("provider-fallback-on-error")}
        description={gt`Retry a failed turn with the same model on another account or provider first.`}
        control={
          <Switch
            checked={settings.providerFallbackOnError}
            onCheckedChange={(checked) =>
              void updateSettings({ providerFallbackOnError: Boolean(checked) })
            }
            aria-label={gt`Auto-fallback on provider error`}
          />
        }
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
          <Button
            type="button"
            size="xs"
            variant={limitsOnly ? "secondary" : "outline"}
            disabled={
              !!lockReasonFor("providerFallbackOnError") ||
              !!lockReasonFor("providerFallbackErrorClasses")
            }
            aria-pressed={limitsOnly}
            onClick={() =>
              void updateSettings({
                providerFallbackOnError: true,
                providerFallbackErrorClasses: ["usage_limit"],
              })
            }
          >
            {gt`Switch only at usage limits`}
          </Button>
          <span className="text-xs text-muted-foreground">{gt`Turns on automatic switching and clears the other triggers.`}</span>
        </div>
      </SettingsRow>

      <SettingsRow
        managed={lockReasonFor("providerFallbackErrorClasses")}
        {...searchableSetting("provider-fallback-error-classes")}
        description={gt`Failure types that trigger automatic fallback. Validation and permission errors never trigger fallback.`}
        resetAction={
          errorClasses.join(",") !== DEFAULT_PROVIDER_FALLBACK_ERROR_CLASSES.join(",") ? (
            <SettingResetButton
              ariaLabel={gt`Reset fallback error triggers to default`}
              onClick={() =>
                void updateSettings({
                  providerFallbackErrorClasses: [...DEFAULT_PROVIDER_FALLBACK_ERROR_CLASSES],
                })
              }
            />
          ) : null
        }
      >
        <div className="flex flex-wrap gap-1.5 py-2">
          {ERROR_CLASS_ORDER.map((errorClass) => {
            const active = errorClasses.includes(errorClass);
            return (
              <Button
                key={errorClass}
                type="button"
                size="xs"
                variant={active ? "secondary" : "outline"}
                aria-pressed={active}
                disabled={!!lockReasonFor("providerFallbackErrorClasses")}
                onClick={() => toggleErrorClass(errorClass)}
              >
                {errorClassLabel(errorClass)}
              </Button>
            );
          })}
        </div>
      </SettingsRow>

      <SettingsRow
        managed={lockReasonFor("providerFallbackChain")}
        {...searchableSetting("provider-fallback-chain")}
        description={gt`If the same model is unavailable, try these providers in order.`}
        resetAction={
          chain.length > 0 ? (
            <SettingResetButton
              ariaLabel={gt`Clear provider fallback chain`}
              onClick={() => void updateSettings({ providerFallbackChain: [] })}
            />
          ) : null
        }
        control={
          <div className="flex w-full max-w-md flex-col items-end gap-2">
            {chain.map((selection, index) => {
              const modelOptions = getCustomModelOptionsByInstance(
                settings,
                providers,
                selection.instanceId,
                selection.model,
              );
              return (
                <div
                  key={`${selection.instanceId}:${selection.model}`}
                  className="flex w-full items-center justify-end gap-1.5"
                >
                  <span className="text-xs font-medium text-muted-foreground tabular-nums">
                    #{index + 1}
                  </span>
                  <ProviderModelPicker
                    environmentId={environmentId}
                    activeInstanceId={selection.instanceId}
                    model={selection.model}
                    lockedProvider={null}
                    instanceEntries={entries}
                    modelOptionsByInstance={modelOptions}
                    triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                    triggerAriaLabel={gt`Secondary fallback provider`}
                    getModelDisabledReason={modelDisabledReason}
                    onInstanceModelChange={(instanceId, model) => {
                      const reason = modelDisabledReason(instanceId, model);
                      if (reason) {
                        toastManager.add({
                          type: "error",
                          title: gt`Fallback model not saved`,
                          description: reason,
                        });
                        return;
                      }
                      updateFallbackEntry(index, pickModelSelection(selection, instanceId, model));
                    }}
                  />
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    disabled={index === 0}
                    aria-label={gt`Move fallback up`}
                    onClick={() => moveFallbackEntry(index, -1)}
                  >
                    <ArrowUpIcon className="size-3.5" />
                  </Button>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    disabled={index === chain.length - 1}
                    aria-label={gt`Move fallback down`}
                    onClick={() => moveFallbackEntry(index, 1)}
                  >
                    <ArrowDownIcon className="size-3.5" />
                  </Button>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt`Remove fallback provider`}
                    onClick={() => removeFallbackEntry(index)}
                  >
                    <Trash2Icon className="size-3.5" />
                  </Button>
                </div>
              );
            })}
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={
                chain.length >= MAX_PROVIDER_FALLBACK_CHAIN || firstAvailableSelection() === null
              }
              onClick={addFallbackEntry}
            >
              <PlusIcon className="size-3.5" />
              {gt`Add secondary provider`}
            </Button>
          </div>
        }
      />

      <SettingsRow
        managed={lockReasonFor("fallbackModelSelection")}
        {...searchableSetting("fallback-model")}
        description={gt`Use this model if no matching model or secondary provider is available.`}
        resetAction={
          settings.fallbackModelSelection !== null ? (
            <SettingResetButton
              ariaLabel={gt`Reset fallback model to default`}
              onClick={() => void updateSettings({ fallbackModelSelection: null })}
            />
          ) : null
        }
        control={
          fallbackSelection ? (
            <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
              <ProviderModelPicker
                environmentId={environmentId}
                activeInstanceId={fallbackSelection.instanceId}
                model={fallbackSelection.model}
                lockedProvider={null}
                instanceEntries={entries}
                modelOptionsByInstance={fallbackModelOptions}
                triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                triggerAriaLabel={gt`Fallback model`}
                {...(settings.fallbackModelSelection === null
                  ? { triggerLabel: gt({ context: "no fallback model" })`None` }
                  : {})}
                getModelDisabledReason={modelDisabledReason}
                onInstanceModelChange={(instanceId, model) => {
                  const reason = modelDisabledReason(instanceId, model);
                  if (reason) {
                    toastManager.add({
                      type: "error",
                      title: gt`Fallback model not saved`,
                      description: reason,
                    });
                    return;
                  }
                  void updateSettings({
                    fallbackModelSelection: pickModelSelection(
                      settings.fallbackModelSelection,
                      instanceId,
                      model,
                    ),
                  });
                }}
              />
              {settings.fallbackModelSelection !== null && fallbackEntry ? (
                <TraitsPicker
                  provider={fallbackEntry.driverKind}
                  models={fallbackEntry.models}
                  model={fallbackSelection.model}
                  modelOptions={fallbackSelection.options ?? []}
                  allowPromptInjectedEffort={false}
                  triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                  onModelOptionsChange={(options) =>
                    void updateSettings({
                      fallbackModelSelection: createModelSelection(
                        fallbackSelection.instanceId,
                        fallbackSelection.model,
                        options,
                      ),
                    })
                  }
                />
              ) : null}
            </div>
          ) : (
            <span className="text-sm text-muted-foreground">
              <T>No providers available</T>
            </span>
          )
        }
      />

      <SettingsRow
        managed={lockReasonFor("providerFallbackMaxAttempts")}
        {...searchableSetting("provider-fallback-max-attempts")}
        description={gt`Maximum consecutive automatic fallbacks before pausing for manual intervention.`}
        resetAction={
          settings.providerFallbackMaxAttempts !== DEFAULT_PROVIDER_FALLBACK_ATTEMPTS ? (
            <SettingResetButton
              ariaLabel={gt`Reset max fallback attempts to default`}
              onClick={() =>
                void updateSettings({
                  providerFallbackMaxAttempts: DEFAULT_PROVIDER_FALLBACK_ATTEMPTS,
                })
              }
            />
          ) : null
        }
        control={
          <Select
            value={String(settings.providerFallbackMaxAttempts)}
            onValueChange={(value) => {
              const parsed = Number(value);
              if (Number.isInteger(parsed)) {
                void updateSettings({ providerFallbackMaxAttempts: parsed });
              }
            }}
          >
            <SelectTrigger className="w-24" aria-label={gt`Max consecutive fallbacks`}>
              <SelectValue />
            </SelectTrigger>
            <SelectPopup align="end">
              {FALLBACK_ATTEMPT_OPTIONS.map((count) => (
                <SelectItem key={count} value={String(count)}>
                  {String(count)}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
    </SettingsSection>
  );
}
