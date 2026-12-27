import { useAtomValue } from "@effect/atom-react";
import type { ModelSelection, ScopedThreadRef } from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import { T } from "gt-react";
import { useState } from "react";
import { useHandOffThread } from "../../hooks/useHandOffThread";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useThreadShell } from "../../state/entities";
import { providersIgnoringCheckedAtAtom } from "../../state/server";
import { modelHandoffDialog } from "../../state/threadHandoff";
import { DialogWindow } from "../DialogWindow";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { ProviderModelPicker } from "./ProviderModelPicker";

export function ModelHandoffDialogHost() {
  const request = useAtomValue(modelHandoffDialog.atom);
  if (!request) return null;
  return (
    <ModelHandoffDialog
      key={request.id}
      threadRef={request.threadRef}
      close={() => modelHandoffDialog.close(request)}
    />
  );
}

function ModelHandoffDialog({
  threadRef,
  close,
}: {
  threadRef: ScopedThreadRef;
  close: () => void;
}) {
  const { environmentId } = threadRef;
  const thread = useThreadShell(threadRef);
  const settings = useEnvironmentSettings(environmentId);
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  const handOff = useHandOffThread();
  const [picked, setPicked] = useState<ModelSelection | null>(null);
  if (!thread) return null;
  const current = thread.modelSelection;
  const active = picked ?? current;
  const entries = providerInstanceEntriesFor(providers, settings, thread.projectId);
  const changed = active.instanceId !== current.instanceId || active.model !== current.model;
  return (
    <DialogWindow onWindowClosed={close}>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <DialogPopup className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              <T>Continue in new thread with a different model</T>
            </DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <p className="mb-3 truncate text-sm text-muted-foreground">{thread.title}</p>
            <ProviderModelPicker
              environmentId={environmentId}
              activeInstanceId={active.instanceId}
              model={active.model}
              lockedProvider={null}
              instanceEntries={entries}
              modelOptionsByInstance={getCustomModelOptionsByInstance(
                settings,
                providers,
                active.instanceId,
                active.model,
              )}
              isComposerOwned={false}
              onInstanceModelChange={(instanceId, model) =>
                setPicked(createModelSelection(instanceId, model))
              }
            />
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" onClick={close}>
              <T>Cancel</T>
            </Button>
            <Button
              disabled={
                !changed ||
                !entries.some((entry) => entry.enabled && entry.instanceId === active.instanceId)
              }
              onClick={() => {
                close();
                void handOff(threadRef, thread.title, active);
              }}
            >
              <T>Continue</T>
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </DialogWindow>
  );
}
