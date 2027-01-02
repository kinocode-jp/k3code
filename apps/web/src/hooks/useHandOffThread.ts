import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { ModelSelection, ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { msg } from "gt-react";

import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { m } from "../i18n/messages";
import { newThreadId } from "../lib/utils";
import { waitForThreadShell } from "../state/entities";
import { threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { buildThreadRouteParams } from "../threadRoutes";
import { useStableCallback } from "./useStableCallback";

function failureToast(description: string) {
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title: m(msg("Could not continue in a new thread")),
      description,
    }),
  );
}

/** 元と同じタイトルの新しいスレッドを開く。元のIDと引き継ぎ指示だけを送る。 */
export function useHandOffThread() {
  const navigate = useNavigate();
  const handOff = useAtomCommand(threadEnvironment.handOff, { reportFailure: false });
  return useStableCallback(
    async (threadRef: ScopedThreadRef, title: string, modelSelection?: ModelSelection) => {
      const targetThreadId = newThreadId();
      const result = await handOff({
        environmentId: threadRef.environmentId,
        input: {
          sourceThreadId: threadRef.threadId,
          targetThreadId,
          title,
          modelSelection,
          resolve: m,
        },
      });
      if (result._tag === "Failure") {
        if (!isAtomCommandInterrupted(result)) {
          failureToast(
            thrownErrorMessage(squashAtomCommandFailure(result), m) ?? m(msg("An error occurred.")),
          );
        }
        return;
      }
      const targetRef = scopeThreadRef(threadRef.environmentId, targetThreadId);
      if (!(await waitForThreadShell(targetRef))) {
        failureToast(
          m(
            msg(
              "The new thread was created, but its data did not reach this client. Reconnect and open it from the sidebar.",
            ),
          ),
        );
        return;
      }
      await navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(targetRef),
      });
    },
  );
}
