import { useThreadShell } from "../../state/entities";
import { useAtomValue } from "@effect/atom-react";
import {
  HANDOFF_LINK_DEFAULT_ACCESS,
  handoffLinkCandidates,
  handoffRequestDisplay,
  type HandoffRequestItem,
  handoffRequestTarget,
} from "@t3tools/client-runtime/handoff-request";
import {
  linkRequestFailureMessage,
  type LinkableMachine,
} from "@t3tools/client-runtime/link-request";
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
import { T, msg, useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { View, type ColorValue } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { SettingsSection } from "../settings/components/SettingsSection";
import { peerLinkEnvironment, useLinkableMachines } from "../../state/peerLinks";
import { useEnvironments } from "../../state/environments";
import { mintPairingCodeOn } from "../../state/peerPairingCode";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { threadHandoffEnvironment, useCanMoveThreads } from "../../state/threadHandoff";
import { useAtomCommand } from "../../state/use-atom-command";
import { threadHasQueuedMessages, useQueuedThreadKeys } from "../../state/use-thread-outbox";
import { useHandoffProject } from "./useHandoffProject";
import { LINK_ACCESS_CHOICES } from "./LinkRequestCard";

const TITLE = msg("Move this thread");
const LOCK_SYMBOL: AppSymbolName = { ios: "lock", android: "lock" };

/** An agent's ask to move its thread: the user picks the machine and moves it, or declines. */
export function HandoffRequestCard(props: {
  readonly environmentId: EnvironmentId;
  readonly projectedItem: OrchestrationV2ProjectedTurnItem;
  readonly iconColor: ColorValue;
}) {
  const m = useMessages();
  const { item, visibility } = props.projectedItem;
  if (item.type !== "handoff_request") return null;
  const display = handoffRequestDisplay(item, visibility, m);
  if (display.kind === "pending") {
    return <PendingHandoffRequest environmentId={props.environmentId} item={item} />;
  }
  const icon: AppSymbolName =
    display.kind === "pending-elsewhere" ? LOCK_SYMBOL : display.accepted ? "checkmark" : "minus";
  return (
    <View className="mb-3 min-h-9 flex-row items-center gap-2 px-1">
      <SymbolView name={icon} size={13} tintColor={props.iconColor} type="monochrome" />
      <Text className="flex-1 font-sans text-sm text-foreground-muted" numberOfLines={2}>
        {m(TITLE)} · {display.label}
      </Text>
    </View>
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
  const canMove = useCanMoveThreads(props.environmentId);
  const targets = useEnvironmentQuery(
    threadHandoffEnvironment.options({
      environmentId: props.environmentId,
      input: { threadId: item.threadId },
    }),
  );
  const start = useAtomCommand(threadHandoffEnvironment.start, { reportFailure: false });
  const cancel = useAtomCommand(threadHandoffEnvironment.cancel, { reportFailure: false });
  const link = useAtomCommand(peerLinkEnvironment.link, {
    // The failure cause holds the request, and with it the code; keep it out of the logs.
    reportFailure: false,
    reportDefect: false,
  });
  const [picked, setPicked] = useState<EnvironmentId | null>(null);
  const [access, setAccess] = useState<AuthMcpClientAccess>(HANDOFF_LINK_DEFAULT_ACCESS);
  const [busy, setBusy] = useState<"move" | "decline" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Two taps can land before a re-render; this guard is synchronous.
  const inFlight = useRef(false);
  // A message in the outbox exists only on this device, and a moved thread refuses it.
  const outboxWaiting = useQueuedThreadKeys().has(
    scopedThreadKey(props.environmentId, item.threadId),
  );
  const transfer = useThreadShell({
    environmentId: props.environmentId,
    threadId: item.threadId,
  })?.handoff;
  const progress =
    transfer?.state === "departing"
      ? transfer.confirmingImport
        ? gt`Restoring on the other device…`
        : transfer.transferring
          ? gt`Transferring changes…`
          : gt`Preparing work…`
      : gt`Checking devices…`;
  const machines = useLinkableMachines(props.environmentId, true, targets.data?.connect);
  const allOptions = targets.data?.options ?? [];
  const candidatesToLink = handoffLinkCandidates(machines, allOptions);
  const options = allOptions.filter(
    (option) =>
      !option.reauthorize ||
      !candidatesToLink.some((machine) => machine.environmentId === option.environmentId),
  );
  const { environments } = useEnvironments();
  const current = environments.find((env) => env.environmentId === props.environmentId);
  const deviceName = (id: EnvironmentId, label: string) => {
    const os = environments.find((env) => env.environmentId === id)?.serverConfig?.environment
      .platform.os;
    const platform =
      os === "darwin" ? "macOS" : os === "windows" ? "Windows" : os === "linux" ? "Linux" : null;
    return platform ? label + " · " + platform : label;
  };
  // Machines this client is connected to that the thread's environment has no link to yet.
  // Linking is changed on this thread's machine too, which this session may not be allowed to.
  const mayLinkHere = useAtomValue(peerLinkEnvironment.link.permissionAtom(props.environmentId));
  const linkable = candidatesToLink.filter(
    (machine) =>
      targets.data !== null &&
      mayLinkHere &&
      !options.some((option) => option.environmentId === machine.environmentId),
  );
  const available = [
    ...options.filter((o) => o.reason === null || o.projectSelectionRequired),
    ...linkable,
  ];
  const discovered = (targets.data?.connect ?? []).filter(
    (device) =>
      !options.some((o) => o.environmentId === device.environmentId) &&
      !machines.some(
        (m) =>
          m.environmentId === device.environmentId ||
          m.urls.some((url) => url === "https://" + device.hostId + ".k3-peer.invalid"),
      ),
  );
  const unavailable = machines.filter(
    (machine) =>
      !options.some((o) => o.environmentId === machine.environmentId) &&
      !linkable.some((l) => l.environmentId === machine.environmentId),
  );
  const wanted =
    picked ??
    item.environmentId ??
    (available.length === 1 ? available[0]?.environmentId : undefined);
  const pickedLinkable = linkable.find((machine) => machine.environmentId === wanted);
  // This device creates the link's code there, which its session must be allowed to.
  const mayLink = useEnvironmentScope(pickedLinkable?.environmentId ?? null, AuthAccessWriteScope);
  const toLink = mayLink ? pickedLinkable : undefined;
  const chosen = pickedLinkable === undefined ? handoffRequestTarget(options, wanted) : undefined;
  const target = toLink ?? chosen;
  const suggestedProject =
    target?.environmentId === item.environmentId ? item.projectId : undefined;
  const needsProject =
    suggestedProject === undefined &&
    (toLink !== undefined || chosen?.projectSelectionRequired === true);
  const project = useHandoffProject(
    { environmentId: props.environmentId, threadId: item.threadId },
    target?.environmentId,
    needsProject,
    busy !== null || !canMove,
    chosen?.projectChoices,
    item.id,
  );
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

  const answer = async (
    key: "move" | "decline",
    send: () => ReturnType<typeof start> | ReturnType<typeof cancel>,
  ) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(key);
    setError(null);
    const result = await send().finally(() => {
      inFlight.current = false;
      setBusy(null);
    });
    if (result._tag === "Success") {
      props.onClose?.();
      return;
    }
    if (result._tag !== "Failure") return;
    if (isAtomCommandInterrupted(result)) return;
    const failure = squashAtomCommandFailure(result);
    setError(failure instanceof Error ? failure.message : gt`The thread could not be moved.`);
  };

  /** Links the thread's environment to `machine`; resolves to what went wrong, or null. */
  const linkTo = async (machine: LinkableMachine): Promise<unknown> => {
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
  const linkAndMove = async (machine: LinkableMachine) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy("move");
    setError(null);
    const failure = await linkTo(machine);
    inFlight.current = false;
    setBusy(null);
    if (failure !== null) {
      if (failure !== "interrupted") setError(linkRequestFailureMessage(failure, m));
      return;
    }
    // Linking took a while; a message queued here meanwhile would be stranded by the move.
    if (threadHasQueuedMessages(scopedThreadKey(props.environmentId, item.threadId))) return;
    targets.refresh();
    if (project.clone) project.clone();
    else
      await answer("move", () =>
        move(machine.environmentId, project.projectId ?? suggestedProject),
      );
  };

  return (
    <View className="mb-3 gap-3 rounded-[20px] border border-border bg-card-alt p-4">
      <View className="gap-1">
        {item.id !== undefined && (
          <Text className="font-t3-bold text-base text-foreground">
            <T>Move this thread to another machine?</T>
          </Text>
        )}
        <Text className="font-sans text-xs text-foreground-muted">
          {busy === "move"
            ? progress
            : outboxWaiting
              ? gt`A message is still waiting to send from this device. Send or discard it first.`
              : targets.data === null
                ? (targets.error ?? gt`Checking devices…`)
                : options.length === 0 && linkable.length === 0
                  ? gt`No available devices`
                  : gt`It moves with its conversation and its code, uncommitted changes included. This copy becomes read-only.`}
        </Text>
      </View>
      {error !== null ? (
        <Text accessibilityRole="alert" className="font-sans text-sm text-danger-foreground">
          {error}
        </Text>
      ) : !canMove ? (
        <Text className="font-sans text-xs text-foreground-muted">
          <T>Only someone who can run agents on this machine can move it or decline.</T>
        </Text>
      ) : null}
      {current && (
        <Text className="text-sm text-foreground-muted">
          ● {deviceName(current.environmentId, current.entry.target.label)} · {gt`This machine`}
        </Text>
      )}
      {discovered.map((device) => (
        <Text key={device.hostId} className="text-sm text-foreground-muted">
          {device.online ? "● " : "○ "}
          {device.label} · {device.online ? gt`Access required` : gt`Offline`}
          {!device.online && device.lastSeenAt
            ? " · " + new Date(device.lastSeenAt).toLocaleString()
            : null}
        </Text>
      ))}
      {unavailable.map((machine) => (
        <Text className="text-sm text-foreground-muted" key={machine.environmentId}>
          ○ {deviceName(machine.environmentId, machine.label)} ·{" "}
          {machine.connected ? gt`Access required` : gt`Offline`}
        </Text>
      ))}
      {options.length > 0 || linkable.length > 0 ? (
        <SettingsSection title={gt`Machine`}>
          {options.map((option, index) => (
            <ListChoiceRow
              key={option.environmentId}
              label={deviceName(option.environmentId, option.label)}
              {...(option.reason === null ? {} : { description: option.reason })}
              selected={chosen?.environmentId === option.environmentId}
              separated={index > 0}
              disabled={
                busy !== null ||
                (option.reason !== null && !option.projectSelectionRequired) ||
                !canMove
              }
              onPress={() => setPicked(option.environmentId)}
            />
          ))}
          {linkable.map((machine, index) => (
            <ListChoiceRow
              key={machine.environmentId}
              label={deviceName(machine.environmentId, machine.label)}
              description={gt`Not linked yet`}
              selected={pickedLinkable?.environmentId === machine.environmentId}
              separated={options.length + index > 0}
              disabled={busy !== null || !canMove}
              onPress={() => setPicked(machine.environmentId)}
            />
          ))}
        </SettingsSection>
      ) : null}
      {pickedLinkable !== undefined && !mayLink ? (
        <Text className="font-sans text-xs text-foreground-muted">
          {gt`This device may not create a link on ${{ machine: pickedLinkable.label }}. Link it from Settings on a device that can.`}
        </Text>
      ) : null}
      {toLink !== undefined ? (
        <>
          <Text className="font-sans text-xs text-foreground-muted">
            {gt`Choose what agents on this machine may do on ${{ machine: toLink.label }}. This permission stays in effect until revoked or expired.`}
          </Text>
          <SettingsSection title={gt`What agents here may do there`}>
            {/* A thread cannot be moved over a read-only link. */}
            {LINK_ACCESS_CHOICES.filter((choice) => choice.access !== "read-only").map(
              (choice, index) => (
                <ListChoiceRow
                  key={choice.access}
                  label={m(choice.label)}
                  description={m(choice.description)}
                  selected={choice.access === access}
                  separated={index > 0}
                  disabled={busy !== null}
                  onPress={() => setAccess(choice.access)}
                />
              ),
            )}
          </SettingsSection>
        </>
      ) : null}
      {project.picker}
      {needsProject && project.picker === null && project.clone === undefined ? (
        <Text className="font-sans text-xs text-foreground-muted">
          {chosen?.reason ?? gt`No project is available on this machine.`}
        </Text>
      ) : null}
      <Button
        label={
          project.clone
            ? gt`Add project and move`
            : toLink === undefined
              ? gt`Move`
              : gt`Link and move`
        }
        tone="primary"
        fullWidth
        loading={busy === "move"}
        disabled={
          busy !== null ||
          outboxWaiting ||
          !canMove ||
          target === undefined ||
          (needsProject && !project.projectId && !project.clone)
        }
        onPress={() => {
          if (toLink !== undefined) void linkAndMove(toLink);
          else if (project.clone) project.clone();
          else if (chosen !== undefined)
            void answer("move", () =>
              move(chosen.environmentId, project.projectId ?? suggestedProject),
            );
        }}
      />
      <Button
        label={gt`Not now`}
        tone="text"
        loading={busy === "decline"}
        disabled={busy !== null || !canMove}
        onPress={() =>
          item.id === undefined
            ? props.onClose?.()
            : void answer("decline", () =>
                cancel({
                  environmentId: props.environmentId,
                  input: {
                    threadId: item.threadId,
                    ...(item.id === undefined ? {} : { turnItemId: item.id }),
                  },
                }),
              )
        }
      />
    </View>
  );
}
