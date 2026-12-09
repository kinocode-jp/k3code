import type {
  EnvironmentId,
  ProjectId,
  RunId,
  ServerSettings,
  SpendLimitWindowStatus,
  ThreadId,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { DollarSignIcon } from "lucide-react";
import { msg, T, useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { m, type MessageResolver } from "../../i18n/messages";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";

function formatUsd(value: number): string {
  return `$${value.toFixed(2)}`;
}

function summarizeActiveCap(cap: SpendLimitWindowStatus, resolve: MessageResolver): string {
  const scopeLabel =
    cap.scope === "session"
      ? resolve(msg("session"))
      : cap.scope === "day"
        ? resolve(msg("today"))
        : resolve(msg("this month"));
  return `${scopeLabel}: ${formatUsd(cap.spentUsd)} / ${formatUsd(cap.limitUsd)}`;
}

export function useSpendLimitBannerItem(
  input: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId | null;
    readonly projectId: ProjectId | null;
    readonly settings: ServerSettings;
    readonly isServerThread: boolean;
    readonly latestRunCompletedAt?: string | null;
    readonly activeRunId?: RunId | null;
  },
  resolve: MessageResolver = m,
): ComposerBannerStackItem | null {
  const gt = useGT();
  const [extending, setExtending] = useState(false);
  const extendSpendLimit = useAtomCommand(serverEnvironment.extendThreadSpendLimit);

  const limits = resolveProjectSettings(input.settings, input.projectId).settings.spendLimits;
  const hasAnyLimit =
    limits.perSessionUsd !== null || limits.perDayUsd !== null || limits.perMonthUsd !== null;

  const query = useEnvironmentQuery(
    input.isServerThread && input.threadId !== null && hasAnyLimit
      ? serverEnvironment.threadSpendStatus({
          environmentId: input.environmentId,
          input: { threadId: input.threadId },
        })
      : null,
  );
  const threadScopePrefix =
    input.isServerThread && input.threadId !== null && hasAnyLimit
      ? `${input.environmentId}:${input.threadId}:`
      : null;
  const spendRefreshKey =
    threadScopePrefix !== null
      ? `${threadScopePrefix}${input.latestRunCompletedAt ?? ""}:${input.activeRunId ?? ""}`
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
  if (!statusData || statusData.status === "ok" || input.threadId === null) {
    return null;
  }

  const flaggedCaps = statusData.activeCaps.filter((cap) => cap.exceeded || cap.warning);
  const primaryCap = flaggedCaps[0] ?? statusData.activeCaps[0];
  if (!primaryCap) return null;

  const blocked = statusData.status === "blocked";
  const threadId = input.threadId;

  const handleExtend = () => {
    if (extending) return;
    setExtending(true);
    void extendSpendLimit({
      environmentId: input.environmentId,
      input: { threadId },
    })
      .then((result) => {
        if (result._tag === "Failure") {
          toastManager.add({
            type: "error",
            title: gt`Could not extend session spend limit`,
            description:
              thrownErrorMessage(squashAtomCommandFailure(result), resolve) ??
              gt`An unexpected error occurred.`,
          });
          return;
        }
        toastManager.add({
          type: "success",
          title: gt`Session spend limit extended`,
          description: gt`Added ${{ amount: formatUsd(result.value.addedUsd) }} to this session cap.`,
        });
      })
      .finally(() => {
        setExtending(false);
      });
  };

  return {
    id: `spend-limit:${threadId}`,
    variant: blocked ? "error" : "warning",
    group: "environment",
    icon: <DollarSignIcon />,
    title: blocked ? resolve(msg("Spend limit reached")) : resolve(msg("Approaching spend limit")),
    description: summarizeActiveCap(primaryCap, resolve),
    actions: statusData.canExtendSession ? (
      <Button size="xs" variant="default" disabled={extending} onClick={handleExtend}>
        <T>Extend +25%</T>
      </Button>
    ) : null,
  };
}
