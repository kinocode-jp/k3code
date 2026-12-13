import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { EnvironmentId, K3RelayKinocodeUsageResult } from "@t3tools/contracts";
import { RefreshCwIcon, SearchIcon } from "lucide-react";
import { T, useGT } from "gt-react";

import { useK3RelayAccountActions, useK3RelayAccountState } from "~/k3relay/hostApi";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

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

function KinocodeAccountSettingsBody({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const { state: accountState } = useK3RelayAccountState(environmentId);
  const actions = useK3RelayAccountActions(environmentId);
  const [data, setData] = useState<K3RelayKinocodeUsageResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);

  const isSignedInKinocode =
    accountState?.signedIn === true && accountState.provider === "kinocode";

  const runFetch = useEffectEvent(() => {
    const requestId = ++requestIdRef.current;
    void actions.getKinocodeUsage().then((result) => {
      if (!mountedRef.current || requestIdRef.current !== requestId) return;
      if (result.ok) {
        setData(result.value);
        setError(null);
      } else {
        setError(result.error ?? gt`Could not load Kinocode usage.`);
      }
      setLoading(false);
    });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks mount lifecycle and fetches live Kinocode usage when signed in to K3 Connect
  useEffect(() => {
    mountedRef.current = true;
    if (isSignedInKinocode) {
      runFetch();
    }
    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
    };
  }, [isSignedInKinocode]);

  const isLoading = loading || (isSignedInKinocode && data === null && error === null);

  const handleRefresh = () => {
    setLoading(true);
    setError(null);
    runFetch();
  };

  const trimmedQuery = query.trim().toLowerCase();
  const filteredWeights = (data?.modelWeights ?? []).filter((item) => {
    if (!trimmedQuery) return true;
    return (
      item.modelKey.toLowerCase().includes(trimmedQuery) ||
      item.note.toLowerCase().includes(trimmedQuery)
    );
  });

  const usedTotal = data ? data.monthly.usedTokens + data.monthly.reservedTokens : 0;
  const limit = data?.monthly.limitTokens ?? null;
  const usedPercent =
    data && !data.unlimited && limit !== null
      ? limit <= 0
        ? 100
        : Math.min(100, Math.max(0, (usedTotal / limit) * 100))
      : 0;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold tracking-tight text-foreground">
            <T>Kinocode</T>
          </h2>
          <p className="text-sm text-muted-foreground">
            <T>
              Live monthly token balance and dynamic model cost multipliers for your K3 Connect
              account.
            </T>
          </p>
        </div>
        {isSignedInKinocode ? (
          <Button size="sm" variant="outline" disabled={isLoading} onClick={handleRefresh}>
            <RefreshCwIcon className={isLoading ? "size-3.5 animate-spin" : "size-3.5"} />
            <T>Refresh</T>
          </Button>
        ) : null}
      </div>

      {accountState && !isSignedInKinocode ? (
        <div className="rounded-xl border border-border/70 bg-card/60 p-4 text-sm text-muted-foreground">
          <T>Sign in to K3 Connect to view your Kinocode token balance and model multipliers.</T>
        </div>
      ) : null}

      {isSignedInKinocode && error ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          {error}
        </div>
      ) : null}

      {isSignedInKinocode && data ? (
        <>
          <section className="space-y-4 rounded-xl border border-border/70 bg-card/60 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <h3 className="text-sm font-semibold text-foreground">
                  <T>Monthly token usage (Flash equivalent)</T>
                </h3>
                <p className="text-xs text-muted-foreground">
                  <T>Shared across K3 Code API and Kinocode web AI consultations.</T>
                </p>
              </div>
              <Badge variant="outline">{data.plan}</Badge>
            </div>

            {data.unlimited || limit === null ? (
              <div className="space-y-1">
                <p className="text-2xl font-semibold tabular-nums">
                  {formatNumber(usedTotal)}{" "}
                  <span className="text-sm font-normal text-muted-foreground">
                    <T>tokens used (Unlimited)</T>
                  </span>
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm tabular-nums">
                  <span className="font-semibold">
                    {gt`${formatNumber(usedTotal)} / ${formatNumber(limit)} tokens`}
                  </span>
                  <span className="text-muted-foreground">
                    {gt`Remaining: ${formatNumber(data.monthly.remainingTokens ?? 0)}`} (
                    {usedPercent.toFixed(1)}%)
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-[width]"
                    style={{ width: `${usedPercent}%` }}
                  />
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>{gt`Resets: ${formatResetDate(data.monthly.windowEnd)}`}</span>
              {data.monthly.reservedTokens > 0 ? (
                <span>{gt`In-flight reserved: ${formatNumber(data.monthly.reservedTokens)}`}</span>
              ) : null}
            </div>
          </section>

          <section className="space-y-4 rounded-xl border border-border/70 bg-card/60 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <h3 className="text-sm font-semibold text-foreground">
                  <T>Model token multipliers</T>
                </h3>
                <p className="text-xs text-muted-foreground">
                  {gt`Tokens consumed are multiplied by each model's cost weight relative to DeepSeek V4.1 Flash (1x). Unlisted models default to ${data.defaultWeight}x and are hidden from the member list.`}
                </p>
              </div>
              <div className="flex w-full items-center gap-2 sm:w-64">
                <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={gt`Filter models…`}
                />
              </div>
            </div>

            <div className="overflow-x-auto rounded-lg border border-border/60">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border/60 bg-muted/40 text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">
                      <T>Model</T>
                    </th>
                    <th className="px-3 py-2 font-medium">
                      <T>Multiplier</T>
                    </th>
                    <th className="px-3 py-2 font-medium">
                      <T>Source</T>
                    </th>
                    <th className="px-3 py-2 font-medium">
                      <T>Notes</T>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {filteredWeights.map((item) => (
                    <tr key={item.modelKey} className="hover:bg-muted/20">
                      <td className="px-3 py-2 font-mono text-foreground">{item.modelKey}</td>
                      <td className="px-3 py-2 tabular-nums">
                        <Badge variant={item.weight <= 3 ? "secondary" : "outline"}>
                          {item.weight}x
                        </Badge>
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">
                        {item.source === "auto" ? gt`Auto` : gt`Manual`}
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">{item.note || "-"}</td>
                    </tr>
                  ))}
                  {filteredWeights.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-3 py-6 text-center text-muted-foreground">
                        <T>No matching models found.</T>
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : isSignedInKinocode && isLoading ? (
        <div className="rounded-xl border border-border/70 bg-card/60 p-6 text-sm text-muted-foreground">
          <T>Loading Kinocode usage and model multipliers…</T>
        </div>
      ) : null}
    </div>
  );
}

export function KinocodeAccountSettings() {
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  if (!primaryEnvironmentId) {
    return null;
  }
  return (
    <KinocodeAccountSettingsBody key={primaryEnvironmentId} environmentId={primaryEnvironmentId} />
  );
}
