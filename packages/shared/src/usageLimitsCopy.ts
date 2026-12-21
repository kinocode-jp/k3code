import type {
  ProviderConsumeResetCreditInput,
  ServerProviderResetCredits,
  ServerProviderUsageLimits,
  ServerProviderUsageWindow,
} from "@t3tools/contracts";
import { mSource, msg, plural, part, type Msg } from "gt-i18n";
import type { M } from "gt-i18n";

import {
  collectExternalUsageLinks as collectExternalUsageLinksWith,
  cursorUsageWindowDetails as cursorUsageWindowDetailsBase,
  type LimitPool,
  type LimitPresentations,
  providersWithLimits,
  type ResetCreditChoice,
  resetCountdown,
  unshownFailedHubAccounts,
} from "./usageLimits.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const CURSOR_USAGE_WINDOW_COPY: Readonly<
  Record<string, { readonly label: string | Msg; readonly description: string }>
> = {
  totalPercentUsed: {
    label: msg({ context: "usage limit covering the whole plan" })`Overall`,
    description: msg("All usage on your plan this billing cycle."),
  },
  autoPercentUsed: {
    label: msg("Cursor Models"),
    description: msg("Grok, Composer, and Auto use this allowance."),
  },
  apiPercentUsed: {
    label: msg("Other Models"),
    description: msg("Usage allowance for third-party models such as Claude, GPT, and Gemini."),
  },
};

const FIVE_HOUR_SESSION_LABEL = msg({ context: "5-hour session usage limit window" })`Session`;
const FIVE_HOUR_LABEL = msg({ context: "usage limit window" })`5-hour`;
const SEVEN_DAY_LABEL = msg({ context: "usage limit window" })`7-day`;

const USAGE_WINDOW_SEGMENT_COPY: Readonly<Record<string, string | Msg>> = {
  session: msg({ context: "usage limit window" })`Session`,
  weekly: msg({ context: "usage limit window" })`Weekly`,
  monthly: msg({ context: "usage limit window" })`Monthly`,
  "monthly spend": msg({ context: "usage limit window" })`Monthly spend`,
  "monthly credit limit": msg({ context: "usage limit window" })`Monthly credit limit`,
  subscription: msg({ context: "usage limit window" })`Subscription`,
  quota: msg({ context: "usage limit window" })`Quota`,
  "5-hour": FIVE_HOUR_LABEL,
  "5h": FIVE_HOUR_LABEL,
  "7-day": SEVEN_DAY_LABEL,
  "7d": SEVEN_DAY_LABEL,
  overall: CURSOR_USAGE_WINDOW_COPY.totalPercentUsed!.label,
  "cursor models": CURSOR_USAGE_WINDOW_COPY.autoPercentUsed!.label,
  "other models": CURSOR_USAGE_WINDOW_COPY.apiPercentUsed!.label,
  "gemini models": msg({ context: "usage limit model group" })`Gemini Models`,
  "claude and gpt models": msg({ context: "usage limit model group" })`Claude and GPT models`,
  shared: msg({ context: "usage limit budget scope" })`Shared`,
  individual: msg({ context: "usage limit budget scope" })`Individual`,
  "all spend": msg({ context: "usage limit budget coverage" })`All spend`,
  models: msg({ context: "usage limit budget coverage" })`Models`,
  "most used model": msg({ context: "usage limit budget breakdown" })`Most used model`,
};

function formatUsageWindowSegment(segment: string, isFiveHourSession: boolean, resolve: M): string {
  const trimmed = segment.trim();
  if (trimmed.length === 0) return segment;
  const normalized = trimmed.toLowerCase();
  if (normalized === "session" && isFiveHourSession) {
    return resolve(FIVE_HOUR_SESSION_LABEL);
  }
  const known = USAGE_WINDOW_SEGMENT_COPY[normalized];
  if (known !== undefined) return resolve(known);

  const hoursMatch = /^(\d+)(?:-hour|h|\s+hours?)$/i.exec(trimmed);
  if (hoursMatch) {
    const hours = Number(hoursMatch[1]);
    if (hours === 5) return resolve(FIVE_HOUR_LABEL);
    return resolve(msg({ context: "usage limit window" })`${{ hours }}-hour`);
  }
  const daysMatch = /^(\d+)(?:-day|d|\s+days?)$/i.exec(trimmed);
  if (daysMatch) {
    const days = Number(daysMatch[1]);
    if (days === 7) return resolve(SEVEN_DAY_LABEL);
    return resolve(msg({ context: "usage limit window" })`${{ days }}-day`);
  }
  const minutesMatch = /^(\d+)(?:-min(?:ute)?|m|\s+min(?:ute)?s?)$/i.exec(trimmed);
  if (minutesMatch) {
    const minutes = Number(minutesMatch[1]);
    return resolve(msg({ context: "usage limit window" })`${{ minutes }}m`);
  }
  return trimmed;
}

/** @public */
export type UsageWindowLabelInput =
  | string
  | {
      readonly id?: string | undefined;
      readonly label: string;
      readonly windowDurationMins?: number | undefined;
      readonly members?:
        | ReadonlyArray<{
            readonly window: Pick<ServerProviderUsageWindow, "windowDurationMins">;
          }>
        | undefined;
    };

/** @public */
export function formatUsageWindowLabel(input: UsageWindowLabelInput, resolve: M = mSource): string {
  const rawLabel = typeof input === "string" ? input : input.label;
  const id = typeof input === "string" ? undefined : input.id;
  const durationMins =
    typeof input === "string"
      ? undefined
      : (input.windowDurationMins ?? input.members?.[0]?.window.windowDurationMins);
  const isFiveHourSession = durationMins === 300 || id === "five_hour" || id === "go_rolling";
  const family = /^(gemini|3p)-(5h|weekly)$/.exec(id ?? "");
  if (family && /^(?:(?:claude and gpt|gemini) )?(session|weekly|5-hour)$/i.test(rawLabel)) {
    const group = family[1] === "gemini" ? "Gemini Models" : "Claude and GPT models";
    const period = family[2] === "5h" ? "5-hour" : "Weekly";
    return formatUsageWindowLabel(group + " · " + period, resolve);
  }
  return rawLabel
    .split(" · ")
    .map((segment) => formatUsageWindowSegment(segment, isFiveHourSession, resolve))
    .join(" · ");
}

/** @public */
export function cursorUsageWindowDetails(id: string, pool: LimitPool, resolve: M = mSource) {
  const details = cursorUsageWindowDetailsBase(id, pool);
  const copy = CURSOR_USAGE_WINDOW_COPY[id];
  if (!details || !copy) return details;
  return {
    ...details,
    label: details.label === null ? null : resolve(copy.label),
    description: details.description === undefined ? undefined : resolve(copy.description),
  };
}

/** @public */
export function collectExternalUsageLinks(presentations: LimitPresentations, resolve: M = mSource) {
  return collectExternalUsageLinksWith(presentations, (provider, environment) =>
    resolve(msg`${{ provider }} on ${{ environment }}`),
  );
}

/** @public */
export function limitsNotice(
  limits: ServerProviderUsageLimits,
  resolve: M = mSource,
): string | null {
  if (limits.needsUsageAccess) {
    return resolve(msg("Allow usage access to show this agent's limits."));
  }
  if (limits.unavailable?.reason === "unsupported") {
    return limits.unavailable.message ?? resolve(msg("This account has no subscription limits."));
  }
  if (limits.unavailable?.reason === "probeFailed") {
    return limits.unavailable.message ?? resolve(msg("Could not read limits."));
  }
  return limits.windows.length === 0 ? resolve(msg("No limits reported.")) : null;
}

/** @public */
export function collectLimitNotices(
  presentations: LimitPresentations,
  resolve: M = mSource,
): readonly string[] {
  const label = (environmentLabel: string, subject: string) =>
    presentations.size > 1 ? `${environmentLabel} · ${subject}` : subject;
  const notices = new Set<string>();
  // A failed hub read needs no notice when another report already shows the account's row.
  const failedAccounts = unshownFailedHubAccounts(presentations);
  for (const presentation of presentations.values()) {
    const environmentLabel = presentation.entry.target.label;
    for (const provider of providersWithLimits(presentation.serverConfig?.providers ?? [])) {
      const limits = provider.usageLimits;
      // A bare unsupported means the account has no limits; an external usage link shows its message.
      if (
        limits?.unavailable?.reason === "unsupported" &&
        (!limits.unavailable.message || limits.externalUsage)
      ) {
        continue;
      }
      const notice = limits ? limitsNotice(limits, resolve) : null;
      const name = provider.displayName?.trim() || String(provider.driver);
      if (notice) notices.add(`${label(environmentLabel, name)}: ${notice}`);
    }
    for (const source of presentation.serverConfig?.usageLimitSources ?? []) {
      if (source.error) {
        notices.add(`${label(environmentLabel, source.label)}: ${source.error}`);
      } else if (source.accounts.length === 0 && source.unreadProviders?.length) {
        notices.add(
          resolve(
            msg`${{ source: label(environmentLabel, source.label) }}: No Codex, Claude, or Grok accounts. Skipped ${{ providers: source.unreadProviders.join(", ") }}.`,
          ),
        );
      } else if (
        (source.kind === "http" ? (source.quotaAccounts?.length ?? 0) : source.accounts.length) ===
        0
      ) {
        notices.add(
          resolve(msg`${{ source: label(environmentLabel, source.label) }}: No accounts reported.`),
        );
      }
      for (const account of source.accounts) {
        const name = failedAccounts.get(account);
        if (name === undefined) continue;
        const notice = limitsNotice(account.usageLimits, resolve);
        notices.add(`${label(environmentLabel, source.label)} · ${name}: ${notice}`);
      }
    }
  }
  return [...notices];
}

/** @public */
export function formatDuration(ms: number, resolve: M = mSource): string {
  const remaining = Math.max(0, ms);
  const days = Math.floor(remaining / DAY);
  const hours = Math.floor((remaining % DAY) / HOUR);
  const minutes = Math.floor((remaining % HOUR) / MINUTE);
  if (days > 0) return resolve(msg`${{ days }}d ${{ hours }}h`);
  if (hours > 0) return resolve(msg`${{ hours }}h ${{ minutes }}m`);
  // Time still left under a minute counts as a minute, so a countdown never reads "0m" early.
  return resolve(msg`${{ minutes: remaining > 0 ? Math.max(1, minutes) : 0 }}m`);
}

/** @public */
export function resetCreditChoices(
  credits: ServerProviderResetCredits,
  input: ProviderConsumeResetCreditInput,
  now: number,
  compact = false,
  resolve: M = mSource,
): ReadonlyArray<ResetCreditChoice> {
  const expiresIn = (at: string | undefined) =>
    at ? formatDuration(Date.parse(at) - now, resolve) : null;
  if (credits.options && "instanceId" in input) {
    return credits.options.map((option) => {
      const expires = expiresIn(option.expiresAt);
      const values = { label: option.label, count: option.availableCount };
      return {
        key: option.creditId,
        summary: expires
          ? resolve(
              msg`${{ label: values.label }} · ${{ count: values.count }} left · expires in ${{ expires }}`,
            )
          : resolve(msg`${{ label: values.label }} · ${{ count: values.count }} left`),
        actionLabel: resolve(msg({ context: "button that redeems a reset credit" })`Use`),
        confirmDescription: resolve(
          msg`${{ label: option.label }}: ${{ description: option.description }} This cannot be undone.`,
        ),
        availableCount: option.availableCount,
        input: { ...input, creditId: option.creditId },
      };
    });
  }
  const count = credits.availableCount;
  const expires = expiresIn(credits.nextExpiresAt);
  return [
    {
      key: "next",
      summary:
        count === 0
          ? resolve(msg("No reset credits banked"))
          : compact
            ? expires
              ? resolve(msg`${{ count }} banked · expires in ${{ expires }}`)
              : resolve(msg`${{ count }} banked`)
            : expires
              ? resolve(
                  msg`${plural(
                    { count },
                    {
                      one: part`${{ count }} reset credit banked · next expires in ${{ expires }}`,
                      other: part`${{ count }} reset credits banked · next expires in ${{ expires }}`,
                    },
                  )}`,
                )
              : resolve(
                  msg`${plural(
                    { count },
                    {
                      one: part`${{ count }} reset credit banked`,
                      other: part`${{ count }} reset credits banked`,
                    },
                  )}`,
                ),
      actionLabel: resolve(msg("Use reset")),
      confirmDescription: resolve(
        msg(
          "This redeems one credit on your account and clears the current rate-limit windows. It cannot be undone.",
        ),
      ),
      availableCount: count,
      input,
    },
  ];
}

/**
 * `full` reads "resets in 2h 5m", `in` reads "in 2h 5m", `refill` reads "↻ 2h 5m".
 * @public
 */
export function formatResetsIn(
  window: ServerProviderUsageWindow,
  now: number,
  resolve: M = mSource,
  style: "full" | "in" | "refill" = "full",
): string | null {
  const countdown = resetCountdown(window, now);
  if (countdown === null) return null;
  if (countdown.kind === "now") return resolve(msg("resets now"));
  if (countdown.kind === "momentarily") return resolve(msg("Resets momentarily"));
  const duration = formatDuration(countdown.ms, resolve);
  if (style === "in") {
    return resolve(msg({ context: "time until a usage window resets" })`in ${{ duration }}`);
  }
  if (style === "refill") return resolve(msg`↻ ${{ duration }}`);
  return resolve(msg`resets in ${{ duration }}`);
}
