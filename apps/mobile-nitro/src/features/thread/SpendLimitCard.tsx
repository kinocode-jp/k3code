import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ThreadSpendStatusResult } from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { msg } from "gt-i18n";
import { useEffect, useRef, useState } from "react";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";

const EMPTY_SPEND_ATOM: Atom.Atom<AsyncResult.AsyncResult<ThreadSpendStatusResult, never>> =
  Atom.make(AsyncResult.initial());

function formatUsd(value: number): string {
  return `$${value.toFixed(2)}`;
}

export function SpendLimitCard(props: {
  readonly thread: EnvironmentThreadShell;
  readonly environmentId: EnvironmentId;
}) {
  const theme = useTheme();
  const m = useMessages();
  const { thread, environmentId } = props;
  const [extending, setExtending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const limits = config
    ? resolveProjectSettings(config.settings, thread.projectId).settings.spendLimits
    : null;
  const hasAnyLimit =
    limits !== null &&
    (limits.perSessionUsd !== null || limits.perDayUsd !== null || limits.perMonthUsd !== null);

  const spendAtom = hasAnyLimit
    ? serverEnvironment.threadSpendStatus({
        environmentId,
        input: { threadId: thread.id },
      })
    : EMPTY_SPEND_ATOM;
  const result = useAtomValue(spendAtom);
  const refresh = useAtomRefresh(spendAtom);
  const threadScopePrefix = hasAnyLimit ? `${environmentId}:${thread.id}:` : null;
  const spendRefreshKey =
    threadScopePrefix !== null
      ? `${threadScopePrefix}${thread.latestRun?.completedAt ?? ""}:${thread.runtime?.activeRunId ?? ""}`
      : null;
  const lastSpendRefreshKeyRef = useRef<string | null>(spendRefreshKey);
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
  const statusData = Option.getOrNull(AsyncResult.value(result));
  if (!statusData || statusData.status === "ok") return null;

  const flaggedCaps = statusData.activeCaps.filter((cap) => cap.exceeded || cap.warning);
  const primaryCap = flaggedCaps[0] ?? statusData.activeCaps[0];
  if (!primaryCap) return null;

  const blocked = statusData.status === "blocked";
  const scopeLabel =
    primaryCap.scope === "session"
      ? m(msg("session"))
      : primaryCap.scope === "day"
        ? m(msg("today"))
        : m(msg("this month"));

  const handleExtend = () => {
    if (extending) return;
    setExtending(true);
    setError(null);
    void runAtomCommand(appAtomRegistry, serverEnvironment.extendThreadSpendLimit, {
      environmentId,
      input: { threadId: thread.id },
    })
      .then((commandResult) => {
        if (commandResult._tag === "Failure") {
          setError(
            errorDisplayMessage(squashAtomCommandFailure(commandResult), m) ??
              m(msg("Could not extend session spend limit.")),
          );
        }
      })
      .finally(() => {
        setExtending(false);
      });
  };

  return (
    <View
      layout={{ padding: 12, gap: 4, borderWidth: 1 }}
      style={{
        background: theme.screen,
        borderColor: `${blocked ? theme.danger : theme.warningForeground}40`,
        cornerRadius: 12,
      }}
    >
      <Text fontSize={14} fontWeight="medium" color={theme.foreground}>
        {blocked ? m(msg("Spend limit reached")) : m(msg("Approaching spend limit"))}
      </Text>
      <Text fontSize={13} color={theme.secondary}>
        {`${scopeLabel}: ${formatUsd(primaryCap.spentUsd)} / ${formatUsd(primaryCap.limitUsd)}`}
      </Text>
      {statusData.canExtendSession ? (
        <Pressable
          onPress={() => {
            if (!extending) handleExtend();
          }}
        >
          <View layout={{ paddingTop: 4, paddingBottom: 4 }}>
            <Text
              fontSize={14}
              fontWeight="medium"
              color={extending ? theme.secondary : theme.primaryText}
            >
              {extending ? m(msg("Extending…")) : m(msg("Extend +25%"))}
            </Text>
          </View>
        </Pressable>
      ) : null}
      {error ? (
        <Text fontSize={12} color={theme.danger}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}
