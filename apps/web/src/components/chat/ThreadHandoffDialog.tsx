import { useAtomValue } from "@effect/atom-react";
import { T } from "gt-react";
import { threadHandoffDialog } from "~/state/threadHandoff";
import { DialogWindow } from "../DialogWindow";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { PendingHandoffRequest } from "./HandoffRequestCard";

export function ThreadHandoffDialogHost() {
  const request = useAtomValue(threadHandoffDialog.atom);
  if (request === null) return null;
  const close = () => threadHandoffDialog.close(request);
  return (
    <DialogWindow key={request.id} onWindowClosed={close}>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <DialogPopup className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              <T>Continue on another machine</T>
            </DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <PendingHandoffRequest
              environmentId={request.threadRef.environmentId}
              item={{ threadId: request.threadRef.threadId }}
              onClose={close}
            />
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </DialogWindow>
  );
}
