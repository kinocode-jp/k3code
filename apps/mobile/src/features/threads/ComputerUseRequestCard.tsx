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
import { msg, T, useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { View, type ColorValue } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { computerUseEnvironment } from "../../state/computerUse";
import { useAtomCommand } from "../../state/use-atom-command";

const TITLE = msg("Desktop automation");
const LOCK_SYMBOL: AppSymbolName = { ios: "lock", android: "lock" };

export function ComputerUseRequestCard(props: {
  readonly environmentId: EnvironmentId;
  readonly projectedItem: OrchestrationV2ProjectedTurnItem;
  readonly iconColor: ColorValue;
}) {
  const m = useMessages();
  const { item, visibility } = props.projectedItem;
  if (item.type !== "computer_use_request") return null;
  const display = computerUseRequestDisplay(item, visibility, m);
  if (display.kind === "pending") {
    return <PendingComputerUseRequest environmentId={props.environmentId} item={item} />;
  }
  const icon: AppSymbolName =
    display.kind === "pending-elsewhere"
      ? LOCK_SYMBOL
      : display.outcome === "enabled"
        ? "checkmark"
        : display.outcome === "failed"
          ? "xmark"
          : "minus";
  return (
    <View className="mb-3 min-h-9 flex-row items-center gap-2 px-1">
      <SymbolView name={icon} size={13} tintColor={props.iconColor} type="monochrome" />
      <Text className="flex-1 font-sans text-sm text-foreground-muted" numberOfLines={2}>
        {m(TITLE)} · {display.label}
      </Text>
    </View>
  );
}

function PendingComputerUseRequest(props: {
  readonly environmentId: EnvironmentId;
  readonly item: ComputerUseRequestItem;
}) {
  const m = useMessages();
  const gt = useGT();
  const answer = useAtomCommand(computerUseEnvironment.answerRequest, {
    label: "answer desktop automation request",
    reportFailure: false,
  });
  const canAnswer = useAtomValue(
    computerUseEnvironment.answerRequest.permissionAtom(props.environmentId),
  );
  const [submitting, setSubmitting] = useState<"enable" | "decline" | null>(null);
  const [error, setError] = useState<string | null>(null);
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
    <View className="mb-3 gap-3 rounded-[20px] border border-border bg-card-alt p-4">
      <View className="gap-1">
        <Text className="font-t3-bold text-base text-foreground">
          <T>Enable Desktop Automation?</T>
        </Text>
        {props.item.reason.trim().length > 0 ? (
          <Text className="font-sans text-sm text-foreground">{props.item.reason}</Text>
        ) : null}
        <Text className="font-sans text-xs text-foreground-muted">
          {props.item.needsDownload ? (
            <T>
              Allows agents to operate desktop apps in the background using cua-driver. First-time
              enable downloads the driver automatically (~30–70 MB).
            </T>
          ) : (
            <T>Allows agents to operate desktop apps in the background using cua-driver.</T>
          )}
        </Text>
      </View>
      {error !== null ? (
        <Text className="font-sans text-xs text-destructive">{error}</Text>
      ) : !canAnswer ? (
        <Text className="font-sans text-xs text-foreground-muted">
          <T>Only someone who can change settings on this machine can enable or decline it.</T>
        </Text>
      ) : null}
      <Button
        label={
          submitting === "enable"
            ? props.item.needsDownload
              ? gt("Downloading & enabling…")
              : gt("Enabling…")
            : gt("Enable")
        }
        tone="primary"
        fullWidth
        disabled={disabled}
        onPress={() => void send("enable")}
      />
      <Button
        label={gt("Decline")}
        tone="text"
        disabled={disabled}
        onPress={() => void send("decline")}
      />
    </View>
  );
}
