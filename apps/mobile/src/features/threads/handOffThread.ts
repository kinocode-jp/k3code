import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { type ModelSelection, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentServerConfigsAtom } from "../../state/server";
import { environmentThreadShells, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { waitForThreadShell } from "./threadForkNavigation";

/** サーバーが対応していて、元のスレッドに引き継ぐ会話があるとき。実行中でも引き継げる。 */
export function canHandOffThread(thread: EnvironmentThreadShell): boolean {
  const config = appAtomRegistry.get(environmentServerConfigsAtom).get(thread.environmentId);
  return (
    config?.environment.capabilities.compactHandoff === true && thread.latestUserMessageAt != null
  );
}

/** 元と同じタイトルの新しいスレッドを作る。元のIDと引き継ぎ指示だけを送る。 */
export function useHandOffThread() {
  const gt = useGT();
  const handOff = useAtomCommand(threadEnvironment.handOff, { reportFailure: false });
  return async (
    thread: EnvironmentThreadShell,
    modelSelection?: ModelSelection,
  ): Promise<EnvironmentThreadShell | null> => {
    const targetThreadId = ThreadId.make(uuidv4());
    const result = await handOff({
      environmentId: thread.environmentId,
      input: {
        sourceThreadId: thread.id,
        modelSelection,
        resolve: m,
        targetThreadId,
        title: thread.title,
        creationSource: "mobile",
      },
    });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        Dialog.alert(
          gt`Could not continue in a new thread`,
          errorDisplayMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`,
        );
      }
      return null;
    }
    const targetRef = scopeThreadRef(thread.environmentId, targetThreadId);
    if (!(await waitForThreadShell(targetRef))) {
      Dialog.alert(
        gt`Could not continue in a new thread`,
        gt`The new thread was created, but it did not reach this device.`,
      );
      return null;
    }
    return appAtomRegistry.get(environmentThreadShells.threadShellAtom(targetRef));
  };
}
