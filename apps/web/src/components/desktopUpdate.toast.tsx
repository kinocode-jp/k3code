import { m } from "../i18n/messages";
import { getMessages } from "gt-react";
import { type M } from "gt-react";
import {
  K3_STORE_PRODUCT_ID,
  K3_STORE_URI,
  type DesktopBridge,
  type DesktopUpdateState,
} from "@t3tools/contracts";
import { msg, T } from "gt-react";
import { ArrowRightIcon } from "lucide-react";

import {
  getDesktopUpdateDownloadedVersion,
  getDesktopUpdateReleaseUrl,
} from "./desktopUpdate.logic";
import { toastManager } from "./ui/toast";

type DesktopUpdateShell = Pick<DesktopBridge, "openExternal">;

async function openMicrosoftStore() {
  const shell = window.desktopBridge;
  for (const url of [K3_STORE_URI, "https://apps.microsoft.com/detail/" + K3_STORE_PRODUCT_ID]) {
    try {
      if (await shell?.openExternal(url)) return;
    } catch {}
  }
  toastManager.add({ type: "error", title: m(msg("Unable to open link")) });
}

// ストアに取り込みを頼む。ストアがまだこの端末に配っていないときや頼めなかったときは、
// これまでどおりストアの製品ページを開く。
export async function updateFromMicrosoftStore() {
  const bridge = window.desktopBridge;
  if (!bridge || typeof bridge.downloadUpdate !== "function") return openMicrosoftStore();
  const progress = toastManager.add({
    type: "loading",
    title: m(msg("Updating through Microsoft Store…")),
    description: m(msg("K3 Code closes when the update is installed. Open it again afterward.")),
  });
  let accepted = false;
  try {
    accepted = (await bridge.downloadUpdate()).accepted;
  } catch {}
  toastManager.close(progress);
  if (!accepted) await openMicrosoftStore();
}

export function showMicrosoftStoreUpdate(version: string) {
  toastManager.add({
    type: "info",
    title: m(msg`Update v${{ version }} available`),
    description: (
      <button
        type="button"
        onClick={updateFromMicrosoftStore}
        className="cursor-pointer font-medium text-brand underline"
      >
        <T>Update in Microsoft Store</T>
      </button>
    ),
  });
}

export async function openDesktopUpdateReleaseNotes(
  shell: DesktopUpdateShell | undefined,
  releaseUrl: string,
): Promise<void> {
  try {
    if (shell && (await shell.openExternal(releaseUrl))) return;
  } catch {}
  toastManager.add({
    type: "error",
    title: (await getMessages())(msg("Unable to open release notes")),
  });
}

function ReleaseNotesLink({
  shell,
  releaseUrl,
}: {
  shell: DesktopUpdateShell;
  releaseUrl: string;
}) {
  return (
    <button
      className="ml-2 inline cursor-pointer text-muted-foreground underline decoration-dotted underline-offset-4 transition-colors hover:text-foreground"
      onClick={() => {
        void openDesktopUpdateReleaseNotes(shell, releaseUrl);
      }}
      type="button"
    >
      <T>Read more</T>
      <ArrowRightIcon
        aria-hidden
        className="ml-1 inline size-3 -rotate-45 align-[-0.125em]"
        strokeWidth={2.25}
      />
    </button>
  );
}

export function showDesktopUpdateAvailableToast(
  shell: DesktopUpdateShell,
  state: DesktopUpdateState,
  onDownload: () => void,
): void {
  const version = state.availableVersion;
  if (!version) return;
  const releaseUrl = getDesktopUpdateReleaseUrl(version);
  toastManager.add({
    type: "info",
    title: m(msg`Update v${{ version }} available`),
    description: (
      <>
        <T>A newer version of K3 Code is ready to download.</T>
        <button
          className="ml-2 inline cursor-pointer font-medium text-brand underline decoration-solid underline-offset-4 transition-colors hover:text-brand/80"
          onClick={onDownload}
          type="button"
        >
          <T>Download</T>
        </button>
        {releaseUrl ? <ReleaseNotesLink releaseUrl={releaseUrl} shell={shell} /> : null}
      </>
    ),
  });
}

export function showDesktopUpdateDownloadedToast(
  shell: DesktopUpdateShell,
  state: DesktopUpdateState,
  m: M,
): void {
  const releaseUrl = getDesktopUpdateReleaseUrl(getDesktopUpdateDownloadedVersion(state));
  toastManager.add({
    type: "success",
    title: m(msg("Update downloaded")),
    description: (
      <>
        <T>Restart the app from the update button to install it.</T>
        {releaseUrl ? <ReleaseNotesLink releaseUrl={releaseUrl} shell={shell} /> : null}
      </>
    ),
  });
}
