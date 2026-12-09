import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useEffect, useRef } from "react";

import { restoreFocusOnThreadEnter } from "../../lib/terminalFocus";

/**
 * Restores thread focus, landing the caret a frame after composer entry.
 * Becoming enabled on an already-displayed thread (e.g. clicking into an inactive pane)
 * does not steal focus from the element the user interacted with.
 */
export function useFocusComposerOnThreadOpen(
  threadRef: ScopedThreadRef | null,
  root: HTMLElement | null,
  enabled: boolean,
  terminalOpen: boolean,
  focusComposer: () => void,
  hidden = false,
) {
  const threadKey = threadRef ? scopedThreadKey(threadRef) : null;
  const lastStateRef = useRef<{
    readonly threadKey: string | null;
    readonly terminalOpen: boolean;
    readonly everMounted: boolean;
  }>({ threadKey: null, terminalOpen, everMounted: false });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers thread focus tracking while enabled and restores DOM focus on thread entry, drawer toggles, or modal dismissal (not inactive pane clicks)
  useEffect(() => {
    if (!threadRef || !root) return;
    if (hidden) {
      lastStateRef.current = { threadKey: null, terminalOpen, everMounted: false };
      return;
    }

    const prev = lastStateRef.current;
    const isInitialMount = !prev.everMounted;
    const threadChanged = prev.threadKey !== threadKey;
    const terminalChanged = prev.terminalOpen !== terminalOpen;
    lastStateRef.current = { threadKey, terminalOpen, everMounted: true };

    if (!enabled) return;

    const shouldRestoreFocus = isInitialMount || threadChanged || terminalChanged;
    return restoreFocusOnThreadEnter(threadRef, {
      root,
      restoreFocus: shouldRestoreFocus,
      focusComposer: () => {
        // Keep focus on a sidebar rename input or the draft project picker trigger.
        const active = root.ownerDocument.activeElement;
        if (active?.matches("[data-sidebar-row] input, [data-draft-project-trigger]")) return;
        focusComposer();
      },
    });
  }, [threadKey, threadRef, root, enabled, terminalOpen, focusComposer, hidden]);
}
