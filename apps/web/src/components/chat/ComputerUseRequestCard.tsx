import { useAtomValue } from "@effect/atom-react";
import {
  computerUseRequestDisplay,
  computerUseRequestFailureMessage,
  type ComputerUseRequestItem,
} from "@t3tools/client-runtime/computer-use-request";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";
import { pipe } from "effect/Function";
import { msg, T, useMessages } from "gt-react";
import { CheckIcon, LockIcon, MinusIcon, MonitorIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";

import { computerUseEnvironment } from "../../state/computerUse";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { WorkLogRow } from "./WorkLog";

const TITLE = msg("Desktop automation");

export function ComputerUseRequestCard(props: {
  readonly environmentId: EnvironmentId;
  readonly item: ComputerUseRequestItem;
  readonly visibility: OrchestrationV2ProjectedTurnItem["visibility"];
}) {
  const m = useMessages();
  const { item } = props;
  const display = computerUseRequestDisplay(item, props.visibility, m);
  if (display.kind !== "pending") {
    const Icon =
      display.kind === "pending-elsewhere"
        ? LockIcon
        : display.outcome === "enabled"
          ? CheckIcon
          : display.outcome === "failed"
            ? XIcon
            : MinusIcon;
    return (
      <WorkLogRow
        data-v2-item-type={item.type}
        icon={<Icon className="size-3.5 text-icon-muted" aria-hidden />}
        label={
          <>
            {m(TITLE)} · {display.label}
          </>
        }
      />
    );
  }
  return <PendingComputerUseRequest environmentId={props.environmentId} item={item} />;
}

function PendingComputerUseRequest(props: {
  readonly environmentId: EnvironmentId;
  readonly item: ComputerUseRequestItem;
}) {
  const m = useMessages();
  const answer = useAtomCommand(computerUseEnvironment.answerRequest, {
    label: "answer desktop automation request",
    reportFailure: false,
  });
  const canAnswer = useAtomValue(
    computerUseEnvironment.answerRequest.permissionAtom(props.environmentId),
  );
  const [submitting, setSubmitting] = useState<"enable" | "decline" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Two clicks can land before a render.
  const inFlight = useRef(false);

  const send = async (reply: "enable" | "decline") => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSubmitting(reply);
    setError(null);
    const result = await answer({
      environmentId: props.environmentId,
      input: {
        threadId: props.item.threadId,
        turnItemId: props.item.id,
        answer: reply,
      },
    }).finally(() => {
      inFlight.current = false;
      setSubmitting(null);
    });
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    pipe(
      squashAtomCommandFailure(result),
      (failure) => computerUseRequestFailureMessage(failure, m),
      setError,
    );
  };

  const disabled = submitting !== null || !canAnswer;

  return (
    <section
      data-v2-item-type={props.item.type}
      aria-label={m(TITLE)}
      className="flex min-w-0 flex-col gap-3 rounded-xl border border-border/60 bg-card p-4"
    >
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="flex items-center gap-1.5 text-sm font-medium text-foreground">
          <MonitorIcon className="size-3.5 shrink-0 text-icon-muted" aria-hidden />
          <T>Enable Desktop Automation?</T>
        </h3>
        {props.item.reason.trim().length > 0 ? (
          <p className="text-sm text-foreground">{props.item.reason}</p>
        ) : null}
        <p className="text-xs text-muted-foreground">
          {props.item.needsDownload ? (
            <T>
              Allows agents to inspect and operate desktop apps in the background using cua-driver.
              First-time enable downloads the driver automatically (~30–70 MB). You can turn it off
              anytime in Settings → Simulators.
            </T>
          ) : (
            <T>
              Allows agents to inspect and operate desktop apps in the background using cua-driver.
              You can turn it off anytime in Settings → Simulators.
            </T>
          )}
        </p>
      </div>
      {error !== null ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : !canAnswer ? (
        <p className="text-xs text-muted-foreground">
          <T>Only someone who can change settings on this machine can enable or decline it.</T>
        </p>
      ) : null}
      <div className="flex items-center justify-end gap-2">
        <Button
          type="button"
          size="sm"
          variant="ghost-muted"
          disabled={disabled}
          onClick={() => void send("decline")}
        >
          <T>Decline</T>
        </Button>
        <Button type="button" size="sm" disabled={disabled} onClick={() => void send("enable")}>
          {submitting === "enable" ? (
            props.item.needsDownload ? (
              <T>Downloading & enabling…</T>
            ) : (
              <T>Enabling…</T>
            )
          ) : (
            <T>Enable</T>
          )}
        </Button>
      </div>
    </section>
  );
}
