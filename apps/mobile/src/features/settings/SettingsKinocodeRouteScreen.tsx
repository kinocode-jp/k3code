import { useAtomValue } from "@effect/atom-react";
import {
  resolveKinocodeModelWeight,
  type EnvironmentId,
  type K3RelayAccountFailure,
  type K3RelayKinocodeUsageResult,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Pressable, TextInput, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { serverEnvironment } from "../../state/server";
import { useK3RelayAccountState, useK3RelayKinocodeUsageAction } from "../k3relay/hostApi";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";

const PAGE_SIZE = 50;

function formatNumber(value: number): string {
  return value.toLocaleString();
}

function formatResetDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

type UsageErrorKind = "not-registered" | "relay-unreachable" | "generic";

function classifyUsageError(failure: K3RelayAccountFailure | undefined): UsageErrorKind {
  if (failure === "not-registered") return "not-registered";
  if (failure === "relay-unreachable") return "relay-unreachable";
  return "generic";
}

function KinocodeSignedInMobileBody({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const fetchUsage = useK3RelayKinocodeUsageAction(environmentId);
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? [];
  const [data, setData] = useState<K3RelayKinocodeUsageResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorKind, setErrorKind] = useState<UsageErrorKind | null>(null);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"available" | "all">("available");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);

  const runFetch = useEffectEvent(() => {
    const requestId = ++requestIdRef.current;
    void fetchUsage().then((result) => {
      if (!mountedRef.current || requestIdRef.current !== requestId) return;
      if (result.ok) {
        setData(result.value);
        setErrorKind(null);
      } else {
        setErrorKind(classifyUsageError(result.failure));
      }
      setLoading(false);
    });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks mount lifecycle and fetches live Kinocode usage when signed in to K3 Connect
  useEffect(() => {
    mountedRef.current = true;
    runFetch();
    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
    };
  }, []);

  const error =
    errorKind === null
      ? null
      : errorKind === "not-registered"
        ? gt`Your Kinocode API key is missing or expired. Reconnect Kinocode API in Providers or K3 Connect settings.`
        : errorKind === "relay-unreachable"
          ? gt`Could not reach the Kinocode API server. Check your network connection and try again.`
          : gt`Could not load Kinocode usage.`;

  const isLoading = loading || (data === null && errorKind === null);
  const handleRefresh = () => {
    setLoading(true);
    setErrorKind(null);
    runFetch();
  };

  const kinocodeProviderModels = providers
    .filter(
      (provider) =>
        provider.enabled &&
        (provider.instanceId === "api_kinocode" ||
          (provider.displayName ?? "").toLowerCase().includes("kinocode") ||
          (provider.displayName ?? "").includes("キノコード")),
    )
    .flatMap((provider) => provider.models);
  const uniqueAvailableModels = Array.from(
    new Map(kinocodeProviderModels.map((model) => [model.slug, model])).values(),
  );
  const effectiveTab = uniqueAvailableModels.length > 0 ? tab : "all";
  const trimmedQuery = query.trim().toLowerCase();

  const availableRows =
    data === null
      ? []
      : uniqueAvailableModels
          .map((model) => {
            const resolved = resolveKinocodeModelWeight(
              model.slug,
              data.modelWeights,
              data.defaultWeight,
            );
            return {
              id: model.slug,
              weight: resolved.weight,
              source: resolved.matched?.source ?? null,
              note: resolved.matched?.note ?? "",
            };
          })
          .filter((row) => {
            if (!trimmedQuery) return true;
            return (
              row.id.toLowerCase().includes(trimmedQuery) ||
              row.note.toLowerCase().includes(trimmedQuery)
            );
          });

  const allWeightRows = (data?.modelWeights ?? []).filter((item) => {
    if (!trimmedQuery) return true;
    return (
      item.modelKey.toLowerCase().includes(trimmedQuery) ||
      item.note.toLowerCase().includes(trimmedQuery)
    );
  });
  const displayedAllRows = allWeightRows.slice(0, visibleCount);
  const hasMoreAllRows = allWeightRows.length > displayedAllRows.length;

  const usedTotal = data ? data.monthly.usedTokens + data.monthly.reservedTokens : 0;
  const limit = data?.monthly.limitTokens ?? null;
  const usedPercent =
    data && !data.unlimited && limit !== null
      ? limit <= 0
        ? 100
        : Math.min(100, Math.max(0, (usedTotal / limit) * 100))
      : 0;

  return (
    <ScrollView contentContainerClassName="gap-5 px-4 pb-10 pt-3">
      <View className="flex-row items-center justify-between gap-3">
        <Text className="flex-1 text-xs text-foreground-muted">
          {gt`Live monthly token balance and dynamic model cost multipliers for your K3 Connect account.`}
        </Text>
        <Button
          size="compact"
          tone="secondary"
          disabled={isLoading}
          onPress={handleRefresh}
          label={gt`Refresh`}
        />
      </View>

      {error ? (
        <View className="rounded-xl border border-danger-border bg-danger p-3.5">
          <Text className="text-sm text-danger-foreground">{error}</Text>
        </View>
      ) : null}

      {data ? (
        <>
          <SettingsSection
            title={gt`Monthly token usage (Flash equivalent)`}
            footer={gt`Shared across K3 Code API and Kinocode web AI consultations.`}
          >
            <View className="gap-3 px-4 py-3.5">
              <View className="flex-row items-center justify-between">
                <Text className="text-xs font-medium text-foreground-muted">{gt`Plan`}</Text>
                <Text className="text-xs font-semibold text-foreground">{data.plan}</Text>
              </View>

              {data.unlimited || limit === null ? (
                <Text className="text-lg font-semibold text-foreground">
                  {formatNumber(usedTotal)} {gt`tokens used (Unlimited)`}
                </Text>
              ) : (
                <View className="gap-2">
                  <View className="flex-row items-baseline justify-between gap-2">
                    <Text className="text-sm font-semibold text-foreground">
                      {gt`${formatNumber(usedTotal)} / ${formatNumber(limit)} tokens`}
                    </Text>
                    <Text className="text-xs text-foreground-muted">{usedPercent.toFixed(1)}%</Text>
                  </View>
                  <View className="h-2 w-full overflow-hidden rounded-full bg-secondary">
                    <View
                      className="h-full rounded-full bg-primary"
                      style={{ width: `${usedPercent}%` }}
                    />
                  </View>
                  <Text className="text-xs text-foreground-muted">
                    {gt`Remaining: ${formatNumber(data.monthly.remainingTokens ?? 0)}`}
                  </Text>
                </View>
              )}

              <Text className="text-xs text-foreground-muted">
                {gt`Resets: ${formatResetDate(data.monthly.windowEnd)}`}
              </Text>
              {data.monthly.reservedTokens > 0 ? (
                <Text className="text-xs text-foreground-muted">
                  {gt`In-flight reserved: ${formatNumber(data.monthly.reservedTokens)}`}
                </Text>
              ) : null}
            </View>
          </SettingsSection>

          <SettingsSection
            title={gt`Model token multipliers`}
            footer={gt`Tokens consumed are multiplied by each model's cost weight relative to DeepSeek V4.1 Flash (1x). Unlisted models default to ${data.defaultWeight}x and are hidden from the member list.`}
          >
            <View className="gap-3 px-4 py-3">
              {uniqueAvailableModels.length > 0 ? (
                <View className="flex-row gap-2">
                  <Pressable
                    onPress={() => setTab("available")}
                    className={`rounded-lg px-3 py-1.5 ${
                      effectiveTab === "available" ? "bg-secondary" : "bg-transparent"
                    }`}
                  >
                    <Text className="text-xs font-medium text-foreground">
                      {gt`Available (${uniqueAvailableModels.length})`}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      setTab("all");
                      setVisibleCount(PAGE_SIZE);
                    }}
                    className={`rounded-lg px-3 py-1.5 ${
                      effectiveTab === "all" ? "bg-secondary" : "bg-transparent"
                    }`}
                  >
                    <Text className="text-xs font-medium text-foreground">
                      {gt`All catalog (${data.modelWeights.length})`}
                    </Text>
                  </Pressable>
                </View>
              ) : null}

              <TextInput
                value={query}
                onChangeText={(text) => {
                  setQuery(text);
                  setVisibleCount(PAGE_SIZE);
                }}
                placeholder={gt`Filter models…`}
                placeholderTextColorClassName="accent-foreground-muted"
                className="rounded-lg border border-input-border bg-input px-3 py-2 text-sm text-foreground"
                autoCapitalize="none"
                autoCorrect={false}
              />
            </View>

            {(effectiveTab === "available" ? availableRows : displayedAllRows).length === 0 ? (
              <View className="px-4 py-6">
                <Text className="text-center text-xs text-foreground-muted">
                  {gt`No matching models found.`}
                </Text>
              </View>
            ) : effectiveTab === "available" ? (
              availableRows.map((row) => (
                <View
                  key={row.id}
                  className="flex-row items-center justify-between gap-3 border-t border-border/50 px-4 py-2.5"
                >
                  <View className="flex-1 gap-0.5">
                    <Text className="font-mono text-xs text-foreground">{row.id}</Text>
                    {row.note ? (
                      <Text className="text-[11px] text-foreground-muted">{row.note}</Text>
                    ) : null}
                  </View>
                  <View className="items-end gap-0.5">
                    <Text className="text-xs font-semibold text-foreground">{row.weight}x</Text>
                    <Text className="text-[10px] text-foreground-muted">
                      {row.source === "auto"
                        ? gt`Auto`
                        : row.source === "manual"
                          ? gt`Manual`
                          : gt`Default`}
                    </Text>
                  </View>
                </View>
              ))
            ) : (
              displayedAllRows.map((item) => (
                <View
                  key={item.modelKey}
                  className="flex-row items-center justify-between gap-3 border-t border-border/50 px-4 py-2.5"
                >
                  <View className="flex-1 gap-0.5">
                    <Text className="font-mono text-xs text-foreground">{item.modelKey}</Text>
                    {item.note ? (
                      <Text className="text-[11px] text-foreground-muted">{item.note}</Text>
                    ) : null}
                  </View>
                  <View className="items-end gap-0.5">
                    <Text className="text-xs font-semibold text-foreground">{item.weight}x</Text>
                    <Text className="text-[10px] text-foreground-muted">
                      {item.source === "auto" ? gt`Auto` : gt`Manual`}
                    </Text>
                  </View>
                </View>
              ))
            )}

            {effectiveTab === "all" && hasMoreAllRows ? (
              <View className="items-center border-t border-border/50 px-4 py-3">
                <Button
                  size="compact"
                  tone="secondary"
                  onPress={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
                  label={gt`Show more (${allWeightRows.length - displayedAllRows.length} remaining)`}
                />
              </View>
            ) : null}
          </SettingsSection>
        </>
      ) : isLoading ? (
        <View className="px-4 py-8">
          <Text className="text-center text-sm text-foreground-muted">
            {gt`Loading Kinocode usage and model multipliers…`}
          </Text>
        </View>
      ) : null}
    </ScrollView>
  );
}

export function SettingsKinocodeRouteScreen() {
  const gt = useGT();
  const { selectedTargets } = useSettingsEnvironmentFilter();
  const environmentId = selectedTargets[0]?.environmentId ?? null;
  const { state: accountState } = useK3RelayAccountState(environmentId);
  const isSignedInKinocode =
    accountState?.signedIn === true && accountState.provider === "kinocode";

  return (
    <SettingsScreen title={gt`Kinocode`}>
      {environmentId && isSignedInKinocode ? (
        <KinocodeSignedInMobileBody key={environmentId} environmentId={environmentId} />
      ) : (
        <View className="flex-1 justify-center px-6">
          <EmptyState
            title={gt`Kinocode`}
            detail={gt`Sign in to K3 Connect to view your Kinocode token balance and model multipliers.`}
          />
        </View>
      )}
    </SettingsScreen>
  );
}
