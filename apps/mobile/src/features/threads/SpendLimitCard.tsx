import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { T, useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { m } from "../../i18n/messages";

function formatUsd(value: number): string {
  return `$${value.toFixed(2)}`;
}

export function SpendLimitCard({
  thread,
  environmentId,
}: {
  readonly thread: EnvironmentThreadShell;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const extendSpendLimit = useAtomCommand(serverEnvironment.extendThreadSpendLimit);
  const [extending, setExtending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const limits = config
    ? resolveProjectSettings(config.settings, thread.projectId).settings.spendLimits
    : null;
  const hasAnyLimit =
    limits !== null &&
    (limits.perSessionUsd !== null || limits.perDayUsd !== null || limits.perMonthUsd !== null);

  const query = useEnvironmentQuery(
    hasAnyLimit
      ? serverEnvironment.threadSpendStatus({
          environmentId,
          input: { threadId: thread.id },
        })
      : null,
  );
  const threadScopePrefix = hasAnyLimit ? `${environmentId}:${thread.id}:` : null;
  const spendRefreshKey =
    threadScopePrefix !== null
      ? `${threadScopePrefix}${thread.latestRun?.completedAt ?? ""}:${thread.runtime?.activeRunId ?? ""}`
      : null;
  const lastSpendRefreshKeyRef = useRef<string | null>(spendRefreshKey);
  const { refresh } = query;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes cached thread spend RPC query when a turn completes or active run clears
  useEffect(() => {
    const previous = lastSpendRefreshKeyRef.current;
    lastSpendRefreshKeyRef.current = spendRefreshKey;
    if (
      threadScopePrefix !== null &&
      spendRefreshKey !== null &&
      previous !== null &&
      previous.startsWith(threadScopePrefix) &&
      previous !== spendRefreshKey
    ) {
      refresh();
    }
  }, [spendRefreshKey, threadScopePrefix, refresh]);

  const statusData = query.data;
  if (!statusData || statusData.status === "ok") return null;

  const flaggedCaps = statusData.activeCaps.filter((cap) => cap.exceeded || cap.warning);
  const primaryCap = flaggedCaps[0] ?? statusData.activeCaps[0];
  if (!primaryCap) return null;

  const blocked = statusData.status === "blocked";
  const scopeLabel =
    primaryCap.scope === "session"
      ? gt`session`
      : primaryCap.scope === "day"
        ? gt`today`
        : gt`this month`;

  const handleExtend = () => {
    if (extending) return;
    setExtending(true);
    setError(null);
    void extendSpendLimit({
      environmentId,
      input: { threadId: thread.id },
    })
      .then((result) => {
        if (result._tag === "Failure") {
          setError(
            errorDisplayMessage(squashAtomCommandFailure(result), m) ??
              gt`Could not extend session spend limit.`,
          );
        }
      })
      .finally(() => {
        setExtending(false);
      });
  };

  return (
    <View
      accessibilityRole="alert"
      className={
        blocked
          ? "rounded-2xl border border-destructive/30 bg-destructive/10 px-4 py-3"
          : "rounded-2xl border border-warning/30 bg-warning/10 px-4 py-3"
      }
    >
      <View className="gap-1.5">
        <Text className="text-sm font-t3-medium text-foreground">
          {blocked ? gt`Spend limit reached` : gt`Approaching spend limit`}
        </Text>
        <Text className="text-xs text-foreground-muted">
          {`${scopeLabel}: ${formatUsd(primaryCap.spentUsd)} / ${formatUsd(primaryCap.limitUsd)}`}
        </Text>
        {statusData.canExtendSession ? (
          <Pressable
            accessibilityRole="button"
            disabled={extending}
            onPress={handleExtend}
            className="min-h-10 justify-center active:opacity-70"
          >
            <Text className="text-sm font-t3-medium text-primary">
              {extending ? <T>Extending…</T> : <T>Extend +25%</T>}
            </Text>
          </Pressable>
        ) : null}
        {error ? <Text className="text-xs text-destructive">{error}</Text> : null}
      </View>
    </View>
  );
}
