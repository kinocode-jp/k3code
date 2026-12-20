import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  LegacyImportKind,
  LegacyImportProgress,
  LegacyImportScanResult,
} from "@t3tools/contracts";
import { ClientSettingsSchema } from "@t3tools/contracts/settings";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";
import { managedCapabilityDenial } from "@t3tools/client-runtime/contract-labels";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages, plural, part } from "gt-react";
import { useContext, useEffect, useRef, useState } from "react";

import { isElectron } from "../../env";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { updateClientSettings } from "../../hooks/useSettings";
import {
  legacyImportProgress,
  legacyImportRestart,
  legacyImportRun,
  legacyImportScan,
} from "../../state/legacyImport";
import { isWindowsPlatform } from "../../lib/utils";
import { usePrimaryManagedPolicy } from "../../state/managedPolicy";
import { previewBridge } from "../preview/previewBridge";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";

const scanAtom = (environmentId: EnvironmentId) => legacyImportScan({ environmentId, input: {} });
const progressAtom = (environmentId: EnvironmentId) =>
  legacyImportProgress({ environmentId, input: {} });
const NO_PROGRESS = Atom.make(AsyncResult.initial<LegacyImportProgress | null>());

const SERVER_SHUTDOWN_DELAY_MS = 750;
const RESTART_POLL_INTERVAL_MS = 300;
// 数 GB の履歴を取り込んだ最初の起動は、スレッドの後始末に 1 分ほどかかることがある。
const RESTART_TIMEOUT_MS = 180_000;

const megabytes = (bytes: number) => Math.max(1, Math.round(bytes / (1024 * 1024)));
const minutesFrom = (seconds: number) => Math.max(1, Math.round(seconds / 60));
const clockTime = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
// 数 % 進むまでは速さが落ち着かないので、残りの見込みを出さない。
const MIN_FRACTION_FOR_ESTIMATE = 0.03;
const MIN_SECONDS_FOR_ESTIMATE = 5;

const progressBarClassName =
  "block h-1.5 w-full appearance-none overflow-hidden rounded-full bg-muted forced-colors:border [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-primary forced-colors:[&::-moz-progress-bar]:bg-[Highlight] [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-primary forced-colors:[&::-webkit-progress-value]:bg-[Highlight]";

/** What the server is doing now, how long it has taken and how long it may still take. */
function ImportProgressPanel({ progress }: { readonly progress: LegacyImportProgress | null }) {
  const gt = useGT();
  const [nowMs, setNowMs] = useState(() => Date.now());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 経過時間の表示を 1 秒ごとに進める（取り込み中だけ）
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  if (progress === null) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {gt`Starting the import…`}
      </p>
    );
  }
  // 別のマシンのサーバーは時計がずれていることがあるので、負にならないようにする。
  const elapsedSeconds = Math.max(0, (nowMs - progress.startedAtMs) / 1000);
  const total = progress.total;
  const fraction = total !== undefined && total > 0 ? Math.min(1, progress.done / total) : null;
  const remainingSeconds =
    progress.step === "history" &&
    fraction !== null &&
    fraction >= MIN_FRACTION_FOR_ESTIMATE &&
    fraction < 1 &&
    elapsedSeconds >= MIN_SECONDS_FOR_ESTIMATE
      ? (elapsedSeconds * (1 - fraction)) / fraction
      : null;

  const status =
    progress.step === "providers"
      ? gt`Importing provider settings…`
      : progress.step === "settings"
        ? gt`Importing settings and keyboard shortcuts…`
        : progress.step === "history"
          ? total === undefined
            ? gt`Copying history…`
            : gt`Copying history: ${{ done: Math.floor(progress.done / (1024 * 1024)) }} of ${{ total: megabytes(total) }} MB`
          : total === undefined
            ? gt`Copying attachments…`
            : gt`Copying attachments: ${{ done: progress.done }} of ${{ total }}`;

  return (
    <div className="flex flex-col gap-2 rounded-md border border-border/60 px-3 py-2.5">
      <p role="status" className="text-sm text-foreground tabular-nums">
        {status}
      </p>
      {fraction !== null ? (
        <progress
          aria-label={gt`Import progress`}
          className={progressBarClassName}
          value={fraction}
          max={1}
        />
      ) : null}
      <p className="flex flex-wrap justify-between gap-x-3 text-xs text-muted-foreground tabular-nums">
        <span>{gt`${{ time: clockTime(elapsedSeconds) }} elapsed`}</span>
        {remainingSeconds === null ? null : remainingSeconds < 60 ? (
          <span>{gt`Less than a minute left`}</span>
        ) : (
          <span>
            {gt`${plural({ count: minutesFrom(remainingSeconds) }, { one: part`About ${{ count: minutesFrom(remainingSeconds) }} minute left`, other: part`About ${{ count: minutesFrom(remainingSeconds) }} minutes left` })}`}
          </span>
        )}
      </p>
      <p className="text-xs text-muted-foreground">
        {gt`Keep the app open until the import finishes.`}
      </p>
    </div>
  );
}

function waitForLegacyImportApplied(
  registry: AtomRegistry.AtomRegistry,
  atom: ReturnType<typeof scanAtom>,
  signal: AbortSignal,
): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    let settled = false;
    let readyToCheck = false;
    let pollTimer: number | undefined;

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(delayTimer);
      window.clearTimeout(timeoutTimer);
      if (pollTimer !== undefined) window.clearInterval(pollTimer);
      unsubscribe();
      signal.removeEventListener("abort", onAbort);
      resolve(ok);
    };

    const check = (result: AsyncResult.AsyncResult<LegacyImportScanResult, unknown>) => {
      if (!readyToCheck) return;
      if (!result.waiting && result._tag === "Success" && !result.value.sessionsStaged) {
        finish(true);
      }
    };

    const onAbort = () => finish(false);
    signal.addEventListener("abort", onAbort);

    const unsubscribe = registry.subscribe(atom, check);
    const delayTimer = window.setTimeout(() => {
      readyToCheck = true;
      const current = registry.get(atom);
      check(current);
      if (!settled && !current.waiting) {
        registry.refresh(atom);
      }
      if (!settled) {
        pollTimer = window.setInterval(() => {
          const latest = registry.get(atom);
          check(latest);
          if (!settled && !latest.waiting) {
            registry.refresh(atom);
          }
        }, RESTART_POLL_INTERVAL_MS);
      }
    }, SERVER_SHUTDOWN_DELAY_MS);

    const timeoutTimer = window.setTimeout(() => finish(false), RESTART_TIMEOUT_MS);
  });
}

/** Reads the other install's device-local settings key by key, so one stale key skips only itself. */
function decodeClientSettings(settings: Readonly<Record<string, unknown>>) {
  const decode = Schema.decodeUnknownOption(ClientSettingsSchema);
  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(settings)) {
    if (Object.hasOwn(ClientSettingsSchema.fields, key) && Option.isSome(decode({ [key]: value })))
      patch[key] = value;
  }
  return patch;
}

/** The imported kinds, to be listed once the data is in. */
type Outcome =
  | { readonly _tag: "idle" }
  | { readonly _tag: "running" }
  | { readonly _tag: "failed"; readonly message: string }
  | { readonly _tag: "done"; readonly restartRequired: boolean }
  | { readonly _tag: "restarting" };

/**
 * Carries settings, providers and history over from a T3 Code install on this machine. Used by
 * first-run setup and by Settings, so the same choice stays available later.
 */
export function LegacyImportDialog({
  environmentId,
  open,
  onOpenChange,
  onRestarted,
}: {
  readonly environmentId: EnvironmentId;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRestarted?: () => void;
}) {
  const gt = useGT();
  const registry = useContext(RegistryContext);
  const scan = AsyncResult.getOrElse(useAtomValue(scanAtom(environmentId)), () => null);
  const progress = AsyncResult.getOrElse(
    useAtomValue(open ? progressAtom(environmentId) : NO_PROGRESS),
    () => null,
  );
  const run = useAtomCommand(legacyImportRun, { reportFailure: false });
  const restart = useAtomCommand(legacyImportRestart, { reportFailure: false });
  const [unchecked, setUnchecked] = useState<ReadonlySet<LegacyImportKind>>(new Set());
  const [outcome, setOutcome] = useState<Outcome>({ _tag: "idle" });
  const restartAbortRef = useRef<AbortController | null>(null);
  const navigate = useNavigate();
  const [browserSignInsAvailable, setBrowserSignInsAvailable] = useState(false);
  const messages = useMessages();
  const cookieImportDenied =
    managedCapabilityDenial(usePrimaryManagedPolicy(), "browserCookieImport", messages) !==
    undefined;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- aborts any pending restart wait when the dialog unmounts
  useEffect(() => () => restartAbortRef.current?.abort(), []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- このデスクトップに T3 Code のアプリ内ブラウザの cookie があるかを、開くたびに読み直す
  useEffect(() => {
    // T3 Code の取り込み元は Windows だけ。ほかでは全ブラウザを調べる処理を走らせない。
    if (!open || !previewBridge || !isWindowsPlatform(navigator.platform)) return;
    let cancelled = false;
    void previewBridge
      .listBrowserImportSources()
      .then((sources) => {
        if (cancelled) return;
        const t3code = sources.find((source) => source.id === "t3code");
        setBrowserSignInsAvailable(
          t3code !== undefined &&
            t3code.unavailable !== "notInstalled" &&
            t3code.unavailable !== "unsupportedPlatform",
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open]);

  const available = (scan?.items ?? []).filter((item) => item.available);
  const chosen = available.filter((item) => !unchecked.has(item.kind));
  // 取り込みの途中で開き直した案内も、終わるまで別の取り込みを始めさせない。
  const importing = outcome._tag === "running" || (progress !== null && outcome._tag === "idle");
  const busy = importing || outcome._tag === "restarting";

  const labels: Record<LegacyImportKind, string> = {
    settings: gt`Settings and keyboard shortcuts`,
    providers: gt`Provider settings`,
    sessions: gt`Sessions and history`,
  };

  const close = () => {
    if (busy) return;
    setOutcome({ _tag: "idle" });
    onOpenChange(false);
  };

  const startImport = async () => {
    setOutcome({ _tag: "running" });
    const result = await run({
      environmentId,
      input: { kinds: chosen.map((item) => item.kind) },
    });
    if (result._tag === "Success") {
      if (result.value.clientSettings !== undefined) {
        await updateClientSettings(decodeClientSettings(result.value.clientSettings)).catch(
          () => undefined,
        );
      }
      registry.refresh(scanAtom(environmentId));
      setOutcome({ _tag: "done", restartRequired: result.value.restartRequired });
      return;
    }
    if (isAtomCommandInterrupted(result)) {
      setOutcome({ _tag: "idle" });
      return;
    }
    setOutcome({
      _tag: "failed",
      message: thrownErrorMessage(squashAtomCommandFailure(result)) ?? gt`Unknown error.`,
    });
  };

  const restartNow = async () => {
    restartAbortRef.current?.abort();
    const controller = new AbortController();
    restartAbortRef.current = controller;

    setOutcome({ _tag: "restarting" });
    const result = await restart({ environmentId, input: {} });
    if (controller.signal.aborted) return;
    if (result._tag !== "Success") {
      if (isAtomCommandInterrupted(result)) {
        setOutcome({ _tag: "done", restartRequired: true });
        return;
      }
      setOutcome({
        _tag: "failed",
        message: thrownErrorMessage(squashAtomCommandFailure(result)) ?? gt`Unknown error.`,
      });
      return;
    }
    if (!result.value.restarting) {
      registry.refresh(scanAtom(environmentId));
      setOutcome({ _tag: "done", restartRequired: true });
      return;
    }

    const restarted = await waitForLegacyImportApplied(
      registry,
      scanAtom(environmentId),
      controller.signal,
    );
    if (controller.signal.aborted) return;
    if (!restarted) {
      registry.refresh(scanAtom(environmentId));
      setOutcome({ _tag: "done", restartRequired: true });
      return;
    }

    onOpenChange(false);
    if (onRestarted !== undefined) {
      onRestarted();
    } else {
      window.location.reload();
    }
  };

  const done = outcome._tag === "done" || outcome._tag === "restarting";

  // ブラウザのログインはこのデスクトップで取り込むので、web やリモートの画面には出さない。
  // 押すと案内が閉じるので、履歴などの取り込みを済ませたあとか、取り込むものがないときだけ出す。
  const browserSignIns =
    previewBridge !== null &&
    browserSignInsAvailable &&
    !cookieImportDenied &&
    (done || available.length === 0) &&
    !busy &&
    !(outcome._tag === "done" && outcome.restartRequired) ? (
      <div className="flex items-start justify-between gap-3 rounded-md border border-border/60 px-3 py-2.5">
        <span className="flex min-w-0 flex-col">
          <span className="text-sm text-foreground">{gt`Browser sign-ins`}</span>
          <span className="text-xs text-muted-foreground">
            {gt`Cookies from T3 Code's in-app browser are imported separately, into this app's default browser profile.`}
          </span>
        </span>
        <Button
          size="sm"
          variant="outline"
          className="shrink-0"
          onClick={() => {
            close();
            void navigate({ to: "/settings/browser", search: { importFrom: "t3code" } });
          }}
        >
          {gt`Import browser sign-ins`}
        </Button>
      </div>
    ) : null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
        else onOpenChange(next);
      }}
    >
      <DialogPopup className="w-full sm:w-[30rem]">
        <DialogHeader>
          <DialogTitle>{gt`Import from T3 Code`}</DialogTitle>
          <DialogDescription>
            {scan === null || scan.sourceDir === null ? (
              <T>No T3 Code data was found on this computer.</T>
            ) : (
              <T>
                Choose what to bring over from your T3 Code install. Your T3 Code data is only read,
                never changed.
              </T>
            )}
          </DialogDescription>
        </DialogHeader>
        {scan !== null && scan.sourceDir !== null ? (
          <DialogPanel>
            <div className="flex flex-col gap-1">
              {available.map((item) => (
                <label
                  key={item.kind}
                  className="flex items-start gap-2.5 rounded-md px-2 py-2 hover:bg-muted/40"
                >
                  <Checkbox
                    className="mt-0.5"
                    checked={!unchecked.has(item.kind)}
                    disabled={busy || done}
                    onCheckedChange={(checked) =>
                      setUnchecked((current) => {
                        const next = new Set(current);
                        if (checked === true) next.delete(item.kind);
                        else next.add(item.kind);
                        return next;
                      })
                    }
                  />
                  <span className="flex min-w-0 flex-col">
                    <span className="text-sm text-foreground">{labels[item.kind]}</span>
                    <span className="text-xs text-muted-foreground">
                      {item.kind === "providers" && item.count !== undefined
                        ? gt`${plural({ count: item.count }, { one: part`${{ count: item.count }} provider`, other: part`${{ count: item.count }} providers` })}`
                        : null}
                      {item.kind === "sessions"
                        ? gt`Replaces the history in this app after a restart. ${{ size: item.sizeBytes === undefined ? 0 : megabytes(item.sizeBytes) }} MB. The current history is kept as a backup file.`
                        : null}
                      {item.kind === "sessions" && item.estimatedSeconds !== undefined ? (
                        <span className="mt-1 block">
                          {item.estimatedSeconds < 60
                            ? gt`Copying takes less than a minute.`
                            : gt`${plural({ count: minutesFrom(item.estimatedSeconds) }, { one: part`Copying takes about ${{ count: minutesFrom(item.estimatedSeconds) }} minute.`, other: part`Copying takes about ${{ count: minutesFrom(item.estimatedSeconds) }} minutes.` })}`}
                        </span>
                      ) : null}
                      {item.kind === "sessions" ? (
                        <span className="mt-1 block">
                          {gt`So nothing runs twice, threads still working in T3 Code stop here and scheduled tasks arrive paused. Continue them in this app once you stop using T3 Code.`}
                        </span>
                      ) : null}
                      {item.kind === "settings"
                        ? gt`Appearance, shortcuts and preferences. Sign-ins and devices stay.`
                        : null}
                    </span>
                  </span>
                </label>
              ))}
              {available.length === 0 ? (
                <p className="px-2 py-2 text-sm text-muted-foreground">
                  <T>There is nothing to import.</T>
                </p>
              ) : null}
            </div>
            {importing ? (
              <div className="mt-3">
                <ImportProgressPanel progress={progress} />
              </div>
            ) : null}
            {outcome._tag === "failed" ? (
              <p className="mt-3 text-sm text-destructive-foreground">
                {gt`Could not import: ${{ message: outcome.message }}`}
              </p>
            ) : null}
            {done ? (
              <p className="mt-3 text-sm text-foreground">
                {outcome._tag === "done" && !outcome.restartRequired
                  ? gt`Imported.`
                  : scan.canRestart
                    ? gt`Imported. Restart to finish bringing over your history.`
                    : gt`Imported. Quit and reopen the app to finish bringing over your history.`}
              </p>
            ) : null}
            {browserSignIns}
          </DialogPanel>
        ) : browserSignIns !== null ? (
          <DialogPanel>{browserSignIns}</DialogPanel>
        ) : null}
        <DialogFooter>
          {outcome._tag === "restarting" ? (
            <Button disabled>{gt`Restarting…`}</Button>
          ) : outcome._tag === "done" && outcome.restartRequired && scan?.canRestart === true ? (
            <Button onClick={() => void restartNow()}>{gt`Restart now`}</Button>
          ) : null}
          <Button variant="outline" disabled={busy} onClick={close}>
            {done ? gt`Close` : gt`Skip`}
          </Button>
          {!done && available.length > 0 ? (
            <Button disabled={busy || chosen.length === 0} onClick={() => void startImport()}>
              {importing ? gt`Importing…` : gt`Import`}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** First run: asks once, when this computer has T3 Code data to bring over. */
export function LegacyImportPrompt({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const scan = AsyncResult.getOrElse(useAtomValue(scanAtom(environmentId)), () => null);
  const [prompted, setPrompted] = useLocalStorage(
    "k3code:legacy-import-prompted",
    false,
    Schema.Boolean,
  );
  const [reopen, setReopen] = useState(false);
  const hasData =
    scan !== null && scan.sourceDir !== null && scan.items.some((item) => item.available);
  return (
    <>
      {hasData ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-sm">
          <T>T3 Code data found on this computer.</T>
          <Button size="sm" variant="outline" onClick={() => setReopen(true)}>
            <T>Review import</T>
          </Button>
        </div>
      ) : null}
      <LegacyImportDialog
        environmentId={environmentId}
        open={hasData && (!prompted || reopen)}
        onOpenChange={(open) => {
          if (!open) {
            setPrompted(true);
            setReopen(false);
          }
        }}
        onRestarted={() => {
          setPrompted(true);
          if (isElectron) {
            window.location.hash = "#/";
            window.location.reload();
          } else {
            window.location.replace("/");
          }
        }}
      />
    </>
  );
}
