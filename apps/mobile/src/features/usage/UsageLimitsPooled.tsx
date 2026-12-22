import { usageLimitsShowUsedAtom } from "../../state/preferences";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId } from "@t3tools/contracts";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  limitAccountLocation,
  limitAccountName,
  paceOf,
  paceRemainingPercent,
  remainingPercent,
  usageLimitDisplayPercent,
  type LimitPoolMember,
  type LimitPoolWindow,
} from "@t3tools/shared/usageLimits";
import {
  collectExternalUsageLinks,
  collectLimitNotices,
  cursorUsageWindowDetails,
  formatUsageWindowLabel,
} from "@t3tools/shared/usageLimitsCopy";
import { msg, T, useGT, useMessages, Var, plural, part } from "gt-react-native";
import { type ReactNode, use, useId, useState } from "react";
import { Pressable, View } from "react-native";
import { useNowMinuteMs } from "../../lib/clock";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { Defs, Path, Pattern, Rect, Svg } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ProviderIcon } from "../../components/ProviderIcon";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { environmentPresentations } from "../../state/presentation";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useAtomValueWhileVisible } from "../home/home-route-visibility";
import { ResetCredits, resetLabels } from "./UsageLimitsSection";
import {
  USAGE_ACP_REGISTRY_ICON_URL,
  usageProviderKind,
  useProviderColors,
} from "./usageProviders";

const PACE_LABEL = {
  ahead: msg("Ahead of pace"),
  on: msg("On pace"),
  under: msg("Under pace"),
} as const;

function emailInitials(email: string) {
  const [local = "", domain = ""] = email.split("@");
  return `${local[0] ?? ""}${domain[0] ?? ""}`.toUpperCase();
}

function accountHue(email: string) {
  let hash = 0;
  for (let index = 0; index < email.length; index += 1) {
    hash = (hash * 31 + email.charCodeAt(index)) | 0;
  }
  return Math.abs(hash) % 360;
}

// Same hashed hue as the web account chip, so an account keeps its color across clients.
function AccountChip({ email }: { readonly email: string }) {
  const hue = accountHue(email);
  return (
    <View
      className="size-5 items-center justify-center rounded-full"
      style={{ backgroundColor: `hsl(${hue}, 45%, 82%)` }}
    >
      <Text className="text-[9px] font-t3-bold" style={{ color: `hsl(${hue}, 45%, 28%)` }}>
        {emailInitials(email)}
      </Text>
    </View>
  );
}

// Same gap-and-tick as the Limits rows: two clipped copies of the segment leave a see-through gap.
function PaceGap({
  timeLeft,
  children,
}: {
  readonly timeLeft: number | null;
  readonly children: ReactNode;
}) {
  const [width, setWidth] = useState(0);
  const tickX =
    timeLeft === null || width < 6
      ? null
      : Math.min(Math.max((width * timeLeft) / 100, 3), width - 3);
  return (
    <View
      pointerEvents="none"
      className="absolute inset-0"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      {tickX === null
        ? children
        : (
            [
              [0, tickX - 3],
              [tickX + 3, width],
            ] as const
          ).map(([start, end]) => (
            <View
              key={start}
              className="absolute top-0 bottom-0 overflow-hidden"
              style={{ left: start, width: end - start }}
            >
              <View className="absolute top-0 bottom-0" style={{ left: -start, width }}>
                {children}
              </View>
            </View>
          ))}
      {tickX !== null ? (
        <View
          className="absolute top-0.5 bottom-0.5 w-0.5 rounded-full bg-foreground"
          style={{ left: tickX - 1 }}
        />
      ) : null}
    </View>
  );
}

function AccountSegment({
  remaining,
  color,
  refillPercent,
  solid = false,
}: {
  readonly remaining: number;
  readonly color: string;
  readonly refillPercent: number;
  readonly solid?: boolean;
}) {
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const patternId = useId().replace(/:/g, "");
  const [size, setSize] = useState({ width: 0, height: 0 });
  return (
    <View
      pointerEvents="none"
      className="absolute inset-0"
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setSize((previous) =>
          previous.width === width && previous.height === height ? previous : { width, height },
        );
      }}
    >
      {size.width > 0 && size.height > 0 ? (
        // Numeric canvas dimensions clear Android SVG geometry cached before a segment resized.
        <Svg width={size.width} height={size.height} accessible={false}>
          <Defs>
            <Pattern id={patternId} width={6} height={6} patternUnits="userSpaceOnUse">
              <Path d="M-1 1L1 -1M0 6L6 0M5 7L7 5" stroke={color} strokeWidth={1} opacity={0.22} />
            </Pattern>
          </Defs>
          <Rect
            width={`${usageLimitDisplayPercent(remaining, showUsed)}%`}
            height="100%"
            fill={color}
            opacity={solid ? 0.85 : 0.35}
          />
          {refillPercent > 0 ? (
            <Rect
              x={`${showUsed ? Math.max(0, 100 - remaining - refillPercent) : 100 - Math.min(100 - remaining, refillPercent)}%`}
              width={`${Math.min(100 - remaining, refillPercent)}%`}
              height="100%"
              fill={`url(#${patternId})`}
            />
          ) : null}
        </Svg>
      ) : null}
    </View>
  );
}

function AccountWindowRow({
  member,
  windowId,
  windowKind,
  color,
  now,
  environmentIds,
  label,
  heading,
  accountLabel,
  description,
}: {
  readonly member: LimitPoolMember;
  readonly windowId: string;
  readonly windowKind: LimitPoolWindow["kind"];
  readonly color: string;
  readonly now: number;
  readonly environmentIds: readonly string[] | null;
  readonly label?: string | null;
  readonly heading?: ReactNode;
  readonly accountLabel: string;
  readonly description?: string;
}) {
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const { account, window } = member;
  const remaining = remainingPercent(window);
  const pace = paceOf(window, now);
  const reset = resetLabels(window, now, m)?.full;
  const timeLeft = paceRemainingPercent(window, now);
  const displayLabel = label === null ? null : (label ?? formatUsageWindowLabel(window, m));
  const quotaLabel = showUsed
    ? gt`${{ used: usageLimitDisplayPercent(remaining, true) }}% used`
    : gt`${{ remaining }}% left`;
  const openAccount = () =>
    navigation.navigate("SettingsUsageAccount", {
      accountKey: account.key,
      windowId,
      windowKind,
      environmentIds,
    });
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        accountLabel,
        displayLabel,
        description,
        quotaLabel,
        timeLeft === null ? null : gt`${{ timeLeft }}% of the window left`,
        reset,
        pace && m(PACE_LABEL[pace]),
      ]
        .filter(Boolean)
        .join(", ")}
      accessibilityHint={gt`Show account details`}
      onPress={openAccount}
      className="min-h-[44px] justify-center active:opacity-60"
    >
      <View className="gap-1.5">
        <View className="flex-row items-center gap-2">
          {heading ??
            (displayLabel !== null ? (
              <Text className="min-w-0 flex-1 text-base font-t3-medium text-foreground">
                {displayLabel}
              </Text>
            ) : null)}
          <Text className="text-base font-t3-medium tabular-nums text-foreground">
            {quotaLabel}
          </Text>
          <SymbolView
            name="chevron.right"
            size={12}
            tintColorClassName="accent-foreground-tertiary"
          />
        </View>
        {description ? <Text className="text-sm text-foreground-muted">{description}</Text> : null}
        <View className="h-2.5">
          <PaceGap
            timeLeft={timeLeft === null ? null : usageLimitDisplayPercent(timeLeft, showUsed)}
          >
            <View className="absolute inset-0 overflow-hidden rounded-full bg-subtle">
              <AccountSegment
                remaining={remaining}
                color={normalizeProviderAccentColor(account.accentColor) ?? color}
                refillPercent={window.resetsAt ? member.refillPercent : 0}
                solid
              />
            </View>
          </PaceGap>
        </View>
        {reset || pace ? (
          <View className="flex-row flex-wrap items-center justify-between gap-x-2 gap-y-1">
            {reset ? (
              <Text className="text-sm tabular-nums text-foreground-muted">{reset}</Text>
            ) : null}
            {pace ? (
              <Text className="text-sm text-foreground-muted">{m(PACE_LABEL[pace])}</Text>
            ) : null}
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

export function UsageLimitsSection({
  now,
  failedLabels,
  selectedEnvironmentIds,
}: {
  readonly now: number;
  readonly failedLabels: readonly string[];
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly wide?: boolean;
}) {
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const presentations = useAtomValueWhileVisible(
    environmentPresentations.presentationsWithProvidersAtom,
    use(NativeWorkspaceTabActivityContext)?.active ?? true,
  );
  const selected = new Map(
    [...presentations].filter(
      ([id, presentation]) =>
        presentation.connection.phase === "connected" &&
        (selectedEnvironmentIds === null || selectedEnvironmentIds.has(id)),
    ),
  );
  const pools = collectLimitPools(collectLimitAccounts(selected), now);
  const quotaSources = collectHttpQuotaSources(selected);
  const m = useMessages();
  const notices = collectLimitNotices(selected, m);
  const externalLinks = collectExternalUsageLinks(selected, m);
  const colors = useProviderColors();
  const gt = useGT();
  const environmentIds = selectedEnvironmentIds === null ? null : [...selectedEnvironmentIds];
  return (
    <View className="gap-4">
      {pools.length === 0 &&
      notices.length === 0 &&
      failedLabels.length === 0 &&
      externalLinks.length === 0 &&
      quotaSources.length === 0 ? (
        <Text className="py-12 text-center text-base text-foreground-muted">
          {selected.size === 0
            ? gt`Select an environment to see limits.`
            : gt`No provider on the selected environments reports subscription limits.`}
        </Text>
      ) : null}
      {quotaSources.map((source) => (
        <View key={source.key} className="gap-3 rounded-[24px] bg-grouped-card p-4">
          <Text className="text-base font-t3-medium text-foreground">{source.label}</Text>
          {source.quotaAccounts?.map((account) => (
            <View key={account.id} className="gap-1">
              <Text className="text-sm font-t3-medium text-foreground">{account.label}</Text>
              {account.windows.map((window) => {
                const remaining = remainingPercent(window);
                const reset = resetLabels(window, now, m);
                return (
                  <View key={window.id} className="flex-row justify-between gap-3">
                    <Text className="shrink text-sm text-foreground-muted">
                      {formatUsageWindowLabel(window, m)}
                    </Text>
                    <Text className="text-sm text-foreground-muted">
                      {showUsed
                        ? gt`${{ used: usageLimitDisplayPercent(remaining, true) }}% used`
                        : gt`${{ remaining }}% left`}
                      {reset ? ` · ${reset.compact}` : ""}
                    </Text>
                  </View>
                );
              })}
            </View>
          ))}
        </View>
      ))}
      {pools.map((pool) => {
        const windows = displayLimitWindows(pool);
        const provider = pool.label ?? providerClients.get(pool.driver)?.label ?? pool.driver;
        const poolColor = colors[usageProviderKind(pool.driver) ?? "codex"];
        const single = pool.accounts.length === 1 ? pool.accounts[0] : undefined;
        if (single) {
          const account = limitAccountName(single) ?? provider;
          const count = single.limits.resetCredits?.availableCount ?? 0;
          const credits =
            count > 0
              ? gt`${plural({ count }, { one: part`${{ count }} reset credit banked`, other: part`${{ count }} reset credits banked` })}`
              : undefined;
          const accountLabel = [
            provider,
            account === provider ? null : account,
            limitAccountLocation(single),
            credits,
          ]
            .filter(Boolean)
            .join(", ");
          const heading = (
            <View className="min-w-0 grow shrink flex-row items-center gap-2">
              <ProviderIcon
                provider={pool.driver}
                iconUrl={USAGE_ACP_REGISTRY_ICON_URL}
                size={20}
              />
              <View className="min-w-0 flex-1">
                <Text className="text-base font-t3-medium text-foreground">{provider}</Text>
                {account && account !== provider ? (
                  <Text numberOfLines={1} className="text-sm text-foreground-muted">
                    {account}
                  </Text>
                ) : null}
                <Text className="text-xs text-foreground-muted">
                  {[single.plan, limitAccountLocation(single)].filter(Boolean).join(" · ")}
                </Text>
              </View>
              {count > 0 ? (
                <View
                  className="flex-row items-center gap-1"
                  accessible
                  accessibilityLabel={credits}
                >
                  <SymbolView name="ticket" size={13} tintColorClassName="accent-icon" />
                  <Text className="text-sm font-t3-medium tabular-nums text-foreground">
                    {count}
                  </Text>
                </View>
              ) : null}
            </View>
          );
          const rows = windows.flatMap((window) => {
            const member = window.members[0];
            if (!member) return [];
            const details =
              pool.driver === "cursor" ? cursorUsageWindowDetails(window.id, pool, m) : undefined;
            return [{ window, member, details }];
          });
          const inlineHeading = rows.length === 1 && rows[0]?.details?.label === null;
          return (
            <View
              key={pool.key}
              className="gap-4 rounded-[24px] border-continuous bg-grouped-card p-4"
            >
              {inlineHeading ? null : heading}
              {rows.map(({ window, member, details }) => (
                <AccountWindowRow
                  key={`${window.kind}:${window.id}`}
                  member={member}
                  windowId={window.id}
                  windowKind={window.kind}
                  color={poolColor}
                  now={now}
                  environmentIds={environmentIds}
                  heading={inlineHeading ? heading : null}
                  accountLabel={accountLabel}
                  label={details?.label}
                  description={details?.description}
                />
              ))}
            </View>
          );
        }
        return (
          <View
            key={pool.key}
            className="gap-4 rounded-[24px] border-continuous bg-grouped-card p-4"
          >
            <View className="flex-row items-center justify-between gap-2">
              <View className="min-w-0 flex-1 flex-row items-center gap-2">
                <ProviderIcon
                  provider={pool.driver}
                  iconUrl={USAGE_ACP_REGISTRY_ICON_URL}
                  size={20}
                />
                <Text className="text-base font-t3-medium text-foreground">{provider}</Text>
              </View>
              <Text className="text-xs text-foreground-muted">
                {gt`${plural(
                  { count: pool.accounts.length },
                  {
                    one: part`${{ count: pool.accounts.length }} account`,
                    other: part`${{ count: pool.accounts.length }} accounts`,
                  },
                )}`}
              </Text>
            </View>
            {pool.accounts.map((account) => {
              const name =
                limitAccountName(account) ?? m(msg({ context: "fallback account name" })`Account`);
              const count = account.limits.resetCredits?.availableCount ?? 0;
              const credits =
                count > 0
                  ? gt`${plural({ count }, { one: part`${{ count }} reset credit banked`, other: part`${{ count }} reset credits banked` })}`
                  : undefined;
              const accountLabel = [
                provider,
                name === provider ? null : name,
                limitAccountLocation(account),
                credits,
              ]
                .filter(Boolean)
                .join(", ");
              return (
                <View key={account.key} className="gap-3 border-t border-border-subtle pt-3">
                  <View className="flex-row items-center gap-2">
                    {account.email ? <AccountChip email={account.email} /> : null}
                    <View className="min-w-0 flex-1 gap-0.5">
                      <Text
                        numberOfLines={1}
                        className="min-w-0 shrink text-sm font-t3-medium text-foreground"
                      >
                        {name}
                      </Text>
                      <Text className="text-xs text-foreground-muted">
                        {[account.plan, limitAccountLocation(account)].filter(Boolean).join(" · ")}
                      </Text>
                    </View>
                    {count > 0 ? (
                      <View
                        className="flex-row items-center gap-1"
                        accessible
                        accessibilityLabel={credits}
                      >
                        <SymbolView name="ticket" size={13} tintColorClassName="accent-icon" />
                        <Text className="text-xs font-t3-medium tabular-nums text-foreground">
                          {count}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  <View className="gap-3">
                    {windows.map((poolWindow) => {
                      const entry = poolWindow.columns.find(
                        (col) => col.account.key === account.key,
                      );
                      const details =
                        pool.driver === "cursor"
                          ? cursorUsageWindowDetails(poolWindow.id, pool, m)
                          : undefined;
                      if (entry?.window) {
                        return (
                          <AccountWindowRow
                            key={`${poolWindow.kind}:${poolWindow.id}`}
                            member={entry}
                            windowId={poolWindow.id}
                            windowKind={poolWindow.kind}
                            color={poolColor}
                            now={now}
                            environmentIds={environmentIds}
                            accountLabel={accountLabel}
                            label={details?.label}
                            description={details?.description}
                          />
                        );
                      }
                      if (poolWindow.kind === "monthly" && account.limits.zeroSpendCap) {
                        return (
                          <View
                            key={`${poolWindow.kind}:${poolWindow.id}`}
                            className="flex-row items-center justify-between gap-3"
                          >
                            <Text className="text-sm text-foreground-muted">
                              {formatUsageWindowLabel(poolWindow, m)}
                            </Text>
                            <Text className="text-sm text-foreground-muted">{gt`$0 cap`}</Text>
                          </View>
                        );
                      }
                      return null;
                    })}
                  </View>
                </View>
              );
            })}
          </View>
        );
      })}
      {externalLinks.map((link) => (
        <View
          key={`${link.driver}:${link.url}`}
          className="gap-3 rounded-xl border border-border-subtle p-4"
        >
          <Text className="text-base font-t3-medium text-foreground">{link.label}</Text>
          <Text className="text-xs text-foreground-muted">{link.accounts.join(", ")}</Text>
          {link.message ? (
            <Text className="text-sm text-foreground-muted">{link.message}</Text>
          ) : null}
          <Pressable
            accessibilityRole="link"
            className="min-h-11 justify-center"
            onPress={() => void tryOpenExternalUrl(link.url)}
          >
            <Text className="text-sm font-t3-medium text-primary">
              <T>Manage usage</T>
            </Text>
          </Pressable>
        </View>
      ))}
      {notices.length > 0 || failedLabels.length > 0 ? (
        <View
          accessible
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          className="flex-row items-start gap-2 rounded-xl border border-warning-border bg-warning px-3.5 py-3"
        >
          <SymbolView
            name="exclamationmark.triangle"
            size={16}
            tintColorClassName="accent-warning-foreground"
          />
          <View className="min-w-0 flex-1 gap-0.5">
            {notices.map((notice) => (
              <Text key={notice} className="text-sm font-t3-medium text-warning-foreground">
                {notice}
              </Text>
            ))}
            {failedLabels.length > 0 ? (
              <Text className="text-sm font-t3-medium text-warning-foreground">
                <T>
                  <Var>{failedLabels.join(", ")}</Var> could not refresh limits. Showing the last
                  known values.
                </T>
              </Text>
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

type AccountScreenProps = StaticScreenProps<{
  accountKey: string;
  windowId: string;
  windowKind: LimitPoolWindow["kind"];
  environmentIds: readonly string[] | null;
}>;

export function UsageLimitAccountScreen({ route }: AccountScreenProps) {
  const insets = useSafeAreaInsets();
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const { accountKey, windowId, windowKind, environmentIds } = route.params;
  const now = useNowMinuteMs();
  const selectedIds =
    environmentIds === null ? null : new Set(environmentIds.map((id) => EnvironmentId.make(id)));
  const selected = new Map(
    [...presentations].filter(
      ([id, presentation]) =>
        presentation.connection.phase === "connected" &&
        (selectedIds === null || selectedIds.has(id)),
    ),
  );
  const accounts = collectLimitAccounts(selected);
  const account = accounts.find((candidate) => candidate.key === accountKey);
  const driverPool = collectLimitPools(accounts, now).find((candidate) =>
    candidate.accounts.some(({ key }) => key === accountKey),
  );
  const pool = driverPool?.windows.find(
    (candidate) => candidate.id === windowId && candidate.kind === windowKind,
  );
  const window = pool?.members.find((member) => member.account.key === accountKey)?.window;
  const evenPace = window ? paceRemainingPercent(window, now) : null;
  const [revealed, setRevealed] = useState(false);
  const gt = useGT();
  const m = useMessages();
  const windowDetails =
    account?.driver === "cursor" && driverPool && window
      ? cursorUsageWindowDetails(window.id, driverPool, m)
      : undefined;
  const windowLabel = window ? (windowDetails?.label ?? formatUsageWindowLabel(window, m)) : null;
  return (
    <SettingsScreen title={gt({ context: "screen title" })`Account`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 p-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        {!account || !window ? (
          <Text className="text-base text-foreground-muted">
            <T>This account is no longer reporting limits on the selected environments.</T>
          </Text>
        ) : (
          <>
            <View className="gap-2">
              <View className="flex-row items-center gap-2">
                <ProviderIcon
                  provider={account.driver}
                  iconUrl={USAGE_ACP_REGISTRY_ICON_URL}
                  size={24}
                />
                <Text className="flex-1 text-xl font-t3-bold text-foreground">
                  {account.displayName ??
                    providerClients.get(account.driver)?.label ??
                    account.driver}
                </Text>
              </View>
              {account.email ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={revealed ? gt`Hide account email` : gt`Reveal account email`}
                  onPress={() => setRevealed((value) => !value)}
                  className="min-h-[44px] justify-center"
                >
                  <Text className="text-sm text-foreground-muted">
                    {revealed ? account.email : "••••••@••••••"}
                  </Text>
                </Pressable>
              ) : null}
              {account.plan ? (
                <Text selectable className="text-sm text-foreground-muted">
                  {account.plan}
                </Text>
              ) : null}
            </View>
            <View className="gap-3 rounded-[24px] border-continuous bg-grouped-card p-4">
              {windowLabel ? (
                <Text className="text-sm font-t3-medium text-foreground">{windowLabel}</Text>
              ) : null}
              <Text className="text-3xl font-t3-bold tabular-nums text-foreground">
                {showUsed ? (
                  <T>
                    <Var>{usageLimitDisplayPercent(remainingPercent(window), true)}</Var>% used
                  </T>
                ) : (
                  <T>
                    <Var>{remainingPercent(window)}</Var>% left
                  </T>
                )}
              </Text>
              {window.resetsAt ? (
                <Text selectable className="text-sm text-foreground-muted">
                  <T>
                    Resets{" "}
                    <Var>
                      {new Date(window.resetsAt).toLocaleString(undefined, {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </Var>
                  </T>
                </Text>
              ) : null}
              {evenPace !== null ? (
                <Text className="text-sm text-foreground-muted">
                  {showUsed ? (
                    <T>
                      Even pace: <Var>{usageLimitDisplayPercent(evenPace, true)}</Var>% used by now
                    </T>
                  ) : (
                    <T>
                      Even pace: <Var>{evenPace}</Var>% left by now
                    </T>
                  )}
                </Text>
              ) : null}
            </View>
            <View className="gap-2 rounded-[24px] border-continuous bg-grouped-card p-4">
              <Text className="text-sm font-t3-medium text-foreground">
                {account.environments.length
                  ? gt({ context: "heading for environments signed in to the account" })`Signed in`
                  : gt({ context: "heading for where account limits come from" })`Source`}
              </Text>
              {account.environments.length ? (
                account.environments.map((environment) => (
                  <Text key={environment.environmentId} className="text-sm text-foreground-muted">
                    {environment.label}
                  </Text>
                ))
              ) : (
                <Text className="text-sm text-foreground-muted">{account.sourceLabel}</Text>
              )}
            </View>
            {account.redeem && account.limits.resetCredits ? (
              <View className="gap-3 rounded-[24px] border-continuous bg-grouped-card p-4">
                <Text className="text-sm font-t3-medium text-foreground">
                  <T>Reset credits</T>
                </Text>
                <ResetCredits
                  key={account.key}
                  environmentId={account.redeem.environmentId}
                  input={account.redeem.input}
                  credits={account.limits.resetCredits}
                  now={now}
                />
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}
