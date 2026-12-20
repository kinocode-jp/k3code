import { useThreadShell } from "~/state/entities";
import { useAtomValue } from "@effect/atom-react";
import {
  HANDOFF_LINK_DEFAULT_ACCESS,
  handoffDestinationReason,
  handoffLinkCandidates,
  handoffRequestDisplay,
  type HandoffRequestItem,
  handoffRequestTarget,
} from "@t3tools/client-runtime/handoff-request";
import { linkRequestFailureMessage } from "@t3tools/client-runtime/link-request";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthAccessWriteScope,
  type AuthMcpClientAccess,
  type EnvironmentId,
  type OrchestrationV2ProjectedTurnItem,
  type ProjectId,
} from "@t3tools/contracts";
import * as Result from "effect/Result";
import { T, msg, useGT, useMessages } from "gt-react";
import { CheckIcon, LockIcon, MinusIcon, MonitorUpIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useK3RelayAccountState } from "~/k3relay/hostApi";

import { useEnvironments } from "~/state/environments";
import { mintPairingCodeOn } from "~/state/peerPairingCode";
import { peerLinkEnvironment, useLinkableMachines } from "~/state/peerLinks";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentsWithScope } from "~/state/session";
import { canMoveThreadsAtom, threadHandoffEnvironment } from "~/state/threadHandoff";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { LinkAccessPicker } from "../settings/LinkAccessPicker";
import { useHandoffProject } from "./useHandoffProject";
import { WorkLogRow } from "./WorkLog";

const TITLE = msg("Move this thread");

/** An agent's ask to move its thread: the user picks the machine and moves it, or declines. */
export function HandoffRequestCard(props: {
  readonly environmentId: EnvironmentId;
  readonly item: HandoffRequestItem;
  readonly visibility: OrchestrationV2ProjectedTurnItem["visibility"];
}) {
  const m = useMessages();
  const display = handoffRequestDisplay(props.item, props.visibility, m);
  if (display.kind === "pending") {
    return <PendingHandoffRequest environmentId={props.environmentId} item={props.item} />;
  }
  const Icon =
    display.kind === "pending-elsewhere" ? LockIcon : display.accepted ? CheckIcon : MinusIcon;
  return (
    <WorkLogRow
      data-v2-item-type={props.item.type}
      icon={<Icon className="size-3.5 text-icon-muted" aria-hidden />}
      label={
        <>
          {m(TITLE)} · {display.label}
        </>
      }
    />
  );
}

export function PendingHandoffRequest(props: {
  readonly environmentId: EnvironmentId;
  readonly item: Pick<HandoffRequestItem, "threadId"> &
    Partial<Pick<HandoffRequestItem, "id" | "type" | "projectId" | "environmentId">>;
  readonly onClose?: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { item } = props;
  const canMove = useAtomValue(canMoveThreadsAtom(props.environmentId));
  const targets = useEnvironmentQuery(
    threadHandoffEnvironment.options({
      environmentId: props.environmentId,
      input: { threadId: item.threadId },
    }),
  );
  const mayLinkHere = useAtomValue(peerLinkEnvironment.link.permissionAtom(props.environmentId));
  const { state: account } = useK3RelayAccountState(mayLinkHere ? props.environmentId : null);
  const directory = JSON.stringify([
    props.environmentId,
    account?.signedInAt,
    account?.directory?.hosts,
  ]);
  const previousDirectory = useRef(directory);
  const refresh = targets.refresh;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 接続アカウントや端末の変更時にサーバーの移動先候補を取り直す。
  useEffect(() => {
    if (previousDirectory.current === directory) return;
    previousDirectory.current = directory;
    refresh();
  }, [directory, refresh]);
  const targetData = targets.isPending || targets.error !== null ? null : targets.data;
  const start = useAtomCommand(threadHandoffEnvironment.start, { reportFailure: false });
  const cancel = useAtomCommand(threadHandoffEnvironment.cancel, { reportFailure: false });
  const link = useAtomCommand(peerLinkEnvironment.link, {
    // The failure cause holds the request, and with it the code; keep it out of the console.
    reportFailure: false,
    reportDefect: false,
  });
  const [selection, setSelection] = useState<{
    id: EnvironmentId;
    access: AuthMcpClientAccess;
    session: number | null;
  } | null>(null);
  const session = account?.signedInAt ?? null;
  const picked = selection?.id;
  const access = selection?.session === session ? selection.access : HANDOFF_LINK_DEFAULT_ACCESS;
  const pick = (id: EnvironmentId, level: AuthMcpClientAccess = HANDOFF_LINK_DEFAULT_ACCESS) =>
    setSelection({ id, access: level, session });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Two clicks can land before a render.
  const inFlight = useRef(false);
  const transfer = useThreadShell({
    environmentId: props.environmentId,
    threadId: item.threadId,
  })?.handoff;
  const progress =
    transfer?.state === "departing"
      ? transfer.confirmingImport
        ? transfer.recoveryAction === "update"
          ? gt`Update K3 Code on ${{ host: transfer.label }}.`
          : transfer.recoveryAction === "reauthorize"
            ? transfer.label +
              " · " +
              gt`In Settings → Environments on the source computer, link the destination again with permission to start threads. The transfer will resume automatically.`
            : gt`Restoring on the other device…`
        : transfer.transferring
          ? gt`Transferring changes…`
          : gt`Preparing work…`
      : gt`Checking devices…`;
  const machines = useLinkableMachines(props.environmentId, true, targetData?.connect);
  const allOptions = targetData?.options ?? [];
  const candidatesToLink = handoffLinkCandidates(machines, allOptions);
  const options = allOptions.filter(
    (option) =>
      !option.reauthorize ||
      !candidatesToLink.some((machine) => machine.environmentId === option.environmentId),
  );
  const { environments } = useEnvironments();
  const current = environments.find((env) => env.environmentId === props.environmentId);
  const deviceName = (id: EnvironmentId, label: string) => {
    const os =
      environments.find((env) => env.environmentId === id)?.serverConfig?.environment.platform.os ??
      targetData?.connect?.find((d) => d.environmentId === id)?.os;
    const platform =
      os === "darwin" ? "macOS" : os === "windows" ? "Windows" : os === "linux" ? "Linux" : null;
    return platform ? label + " · " + platform : label;
  };
  // Machines this client is connected to and may link the thread's environment to itself.
  const mayLink = useEnvironmentsWithScope(candidatesToLink, AuthAccessWriteScope);
  // Linking is changed on this thread's machine too, which this session may not be allowed to.
  const linkable = candidatesToLink.filter(
    (machine) =>
      targetData !== null &&
      mayLinkHere &&
      mayLink.has(machine.environmentId) &&
      !options.some((option) => option.environmentId === machine.environmentId),
  );
  const available = [
    ...options.filter((o) => o.reason === null || o.projectSelectionRequired),
    ...linkable,
  ];
  const discovered = (targetData?.connect ?? []).filter(
    (device) =>
      !options.some((o) => o.environmentId === device.environmentId) &&
      !machines.some(
        (m) => m.environmentId === device.environmentId || m.connectHostId === device.hostId,
      ),
  );
  const lastSeen = (id: EnvironmentId, hostId?: string) => {
    const device = targetData?.connect?.find((d) => d.environmentId === id || d.hostId === hostId);
    return device && !device.online && device.lastSeenAt
      ? " · " + new Date(device.lastSeenAt).toLocaleString()
      : null;
  };
  const unavailable = machines.filter(
    (machine) =>
      !options.some((o) => o.environmentId === machine.environmentId) &&
      !linkable.some((l) => l.environmentId === machine.environmentId),
  );
  const wanted =
    picked ??
    item.environmentId ??
    (available.length === 1 ? available[0]?.environmentId : undefined);
  const toLink = linkable.find((machine) => machine.environmentId === wanted);
  const chosen = toLink === undefined ? handoffRequestTarget(options, wanted) : undefined;
  const target = toLink ?? chosen;
  const suggestedProject =
    target?.environmentId === item.environmentId ? item.projectId : undefined;
  const needsProject =
    suggestedProject === undefined &&
    (toLink !== undefined
      ? targets.data?.scratch !== true
      : chosen?.projectSelectionRequired === true);
  const project = useHandoffProject(
    { environmentId: props.environmentId, threadId: item.threadId },
    target?.environmentId,
    needsProject,
    submitting || !canMove,
    chosen?.projectChoices,
  );

  const answer = async (send: () => ReturnType<typeof start> | ReturnType<typeof cancel>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSubmitting(true);
    setError(null);
    const result = await send().finally(() => {
      inFlight.current = false;
      setSubmitting(false);
    });
    if (result._tag === "Success") {
      props.onClose?.();
      return;
    }
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    const failure = squashAtomCommandFailure(result);
    setError(failure instanceof Error ? failure.message : gt`The thread could not be moved.`);
  };
  const disabled = submitting || !canMove;

  const move = (environmentId: EnvironmentId, projectId?: ProjectId) =>
    start({
      environmentId: props.environmentId,
      input: {
        threadId: item.threadId,
        environmentId,
        ...(item.id === undefined ? {} : { turnItemId: item.id }),
        ...(projectId === undefined ? {} : { projectId }),
      },
    });

  /** Links the thread's environment to `machine`; resolves to what went wrong, or null. */
  const linkTo = async (machine: (typeof linkable)[number]): Promise<unknown> => {
    const [url, ...alternateUrls] = machine.urls;
    if (url === undefined) return "interrupted";
    const code = await mintPairingCodeOn(machine.environmentId, access);
    if (Result.isFailure(code)) return code.failure;
    const linked = await link({
      environmentId: props.environmentId,
      input: {
        url,
        ...(alternateUrls.length === 0 ? {} : { alternateUrls }),
        pairingCode: code.success,
        access,
        expectedEnvironmentId: machine.environmentId,
        expectedLabel: machine.label,
      },
    });
    if (linked._tag !== "Failure") return null;
    return isAtomCommandInterrupted(linked) ? "interrupted" : squashAtomCommandFailure(linked);
  };

  /** Links to a machine this client is connected to, then moves the thread there. */
  const linkAndMove = async (machine: (typeof linkable)[number], projectId?: ProjectId) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSubmitting(true);
    setError(null);
    const failure = await linkTo(machine);
    inFlight.current = false;
    setSubmitting(false);
    if (failure !== null) {
      if (failure !== "interrupted") setError(linkRequestFailureMessage(failure, m));
      return;
    }
    targets.refresh();
    await answer(() => move(machine.environmentId, projectId));
  };

  const moveToTarget = (projectId?: ProjectId) => {
    if (toLink !== undefined) void linkAndMove(toLink, projectId);
    else if (chosen !== undefined) void answer(() => move(chosen.environmentId, projectId));
  };

  return (
    <section
      data-v2-item-type={item.type}
      aria-label={m(TITLE)}
      className="flex min-w-0 flex-col gap-3 rounded-xl border border-border/60 bg-card p-4"
    >
      <div className="flex min-w-0 flex-col gap-1">
        {item.id !== undefined && (
          <h3 className="flex items-center gap-1.5 text-sm font-medium text-foreground">
            <MonitorUpIcon className="size-3.5 shrink-0 text-icon-muted" aria-hidden />
            <T>Move this thread to another machine?</T>
          </h3>
        )}
        <p className="text-xs text-muted-foreground">
          <T>
            It moves with its conversation and its code, uncommitted changes included. This copy
            becomes read-only.
          </T>
        </p>
      </div>
      <div className="space-y-1 text-xs text-muted-foreground">
        {current && (
          <p>
            ● {deviceName(current.environmentId, current.entry.target.label)} · {gt`This machine`}
          </p>
        )}
        {discovered.map((device) => (
          <p key={device.hostId} className="text-xs text-muted-foreground">
            {device.online ? "● " : "○ "}
            {device.environmentId
              ? deviceName(device.environmentId, device.label)
              : device.label} ·{" "}
            {device.online ? gt({ context: "host connection status" })`Online` : gt`Offline`}
            {device.status === "approval-required" && " · " + gt`Access required`}
            {device.status === "unavailable" && " · " + gt`Unavailable`}
            {!device.online && device.lastSeenAt
              ? " · " + new Date(device.lastSeenAt).toLocaleString()
              : null}
          </p>
        ))}
        {unavailable.map((machine) => (
          <p key={machine.environmentId}>
            {machine.connected ? "● " : "○ "}
            {deviceName(machine.environmentId, machine.label)} ·{" "}
            {machine.connected ? gt`Access required` : gt`Offline`}
            {lastSeen(machine.environmentId, machine.connectHostId)}
          </p>
        ))}
      </div>
      <Select
        value={target?.environmentId ?? null}
        disabled={disabled || (options.length === 0 && linkable.length === 0)}
        onValueChange={(value) => {
          if (value) pick(value);
        }}
      >
        <SelectTrigger size="sm" aria-label={gt`Machine to continue on`}>
          <SelectValue>
            {(target ? deviceName(target.environmentId, target.label) : undefined) ??
              (targetData === null && targets.error === null
                ? gt`Checking devices…`
                : !options.length && !linkable.length
                  ? gt`No available devices`
                  : gt`Choose a machine`)}
          </SelectValue>
        </SelectTrigger>
        <SelectPopup alignItemWithTrigger={false}>
          {options.map((option) => (
            <SelectItem
              key={option.environmentId}
              value={option.environmentId}
              disabled={option.reason !== null && !option.projectSelectionRequired}
            >
              {option.reason === null || option.projectSelectionRequired
                ? deviceName(option.environmentId, option.label)
                : option.handoffUpdateRequired
                  ? gt`Update K3 Code on ${{ host: option.label }}.`
                  : `${option.label}: ${handoffDestinationReason(option.reason, m)}`}
            </SelectItem>
          ))}
          {linkable.map((machine) => (
            <SelectItem key={machine.environmentId} value={machine.environmentId}>
              {gt`${{ machine: deviceName(machine.environmentId, machine.label) }} (not linked yet)`}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
      {toLink !== undefined ? (
        <div className="flex min-w-0 flex-col gap-2">
          <p className="text-xs text-muted-foreground">
            {gt`Choose what agents on this machine may do on ${{ machine: toLink.label }}. This permission stays in effect until revoked or expired.`}
          </p>
          <LinkAccessPicker
            value={access}
            onChange={(level) => pick(toLink.environmentId, level)}
            disabled={disabled}
            forWriting
          />
        </div>
      ) : null}
      {submitting && (
        <p role="status" className="text-xs text-muted-foreground">
          {progress}
        </p>
      )}
      {project.picker}
      {needsProject && project.picker === null && project.clone === undefined ? (
        <p className="text-xs text-muted-foreground">
          {chosen?.reason == null
            ? gt`No project is available on this machine.`
            : handoffDestinationReason(chosen.reason, m)}
        </p>
      ) : null}
      {(error ?? targets.error) !== null ? (
        <p role="alert" className="text-xs text-destructive">
          {error ?? targets.error}
        </p>
      ) : !canMove ? (
        <p className="text-xs text-muted-foreground">
          <T>Only someone who can run agents on this machine can move it or decline.</T>
        </p>
      ) : null}
      <div className="flex items-center justify-end gap-2">
        <Button
          type="button"
          size="sm"
          variant="ghost-muted"
          disabled={submitting || targets.isPending}
          onClick={refresh}
        >{gt`Refresh`}</Button>
        <Button
          type="button"
          size="sm"
          variant="ghost-muted"
          disabled={disabled}
          onClick={() =>
            item.id === undefined
              ? props.onClose?.()
              : void answer(() =>
                  cancel({
                    environmentId: props.environmentId,
                    input: {
                      threadId: item.threadId,
                      ...(item.id === undefined ? {} : { turnItemId: item.id }),
                    },
                  }),
                )
          }
        >
          {item.id === undefined ? gt`Cancel` : gt`Not now`}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={
            disabled ||
            target === undefined ||
            (needsProject && !project.projectId && !project.clone)
          }
          onClick={() => {
            if (project.clone) project.clone(moveToTarget);
            else moveToTarget(project.projectId ?? suggestedProject);
          }}
        >
          {project.clone ? (
            gt`Add project and move`
          ) : toLink === undefined ? (
            <T>Move</T>
          ) : (
            <T>Link and move</T>
          )}
        </Button>
      </div>
    </section>
  );
}
