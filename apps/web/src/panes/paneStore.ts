import { create } from "zustand";

import type { DraftId } from "../composerDraftStore";
import type { ThreadRouteTarget } from "../threadRoutes";
import {
  closeOtherPanesInLayout,
  closePaneInLayout,
  collectPaneLeaves,
  countPaneLeaves,
  createInitialPaneLayout,
  cycleActivePaneInLayout,
  deserializePaneLayout,
  dropOnPaneInLayout,
  equalizeSplitsInLayout,
  findPaneByTargetKey,
  findPaneLeaf,
  openTargetInSplitInLayout,
  paneTargetKey,
  promotePaneTargetInLayout,
  serializePaneLayout,
  setActivePaneInLayout,
  setPaneTargetInLayout,
  setSplitRatioInLayout,
  splitPaneInLayout,
  syncRouteTargetInLayout,
  type PaneDropPosition,
  type PaneDropSource,
  type PaneId,
  type PaneLayoutState,
  type SplitDirection,
} from "./paneTree.logic";

export const PANE_LAYOUT_STORAGE_KEY = "k3code:pane-layout:v1";

function readPersistedPaneLayout(): PaneLayoutState {
  if (typeof window === "undefined") return createInitialPaneLayout();
  try {
    const raw = window.localStorage.getItem(PANE_LAYOUT_STORAGE_KEY);
    if (!raw) return createInitialPaneLayout();
    const parsed: unknown = JSON.parse(raw);
    return deserializePaneLayout(parsed) ?? createInitialPaneLayout();
  } catch {
    return createInitialPaneLayout();
  }
}

function persistPaneLayout(state: PaneLayoutState): void {
  if (typeof window === "undefined") return;
  try {
    if (countPaneLeaves(state.root) <= 1) {
      window.localStorage.removeItem(PANE_LAYOUT_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(
      PANE_LAYOUT_STORAGE_KEY,
      JSON.stringify(serializePaneLayout(state)),
    );
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}

export interface PaneStore extends PaneLayoutState {
  /** Monotonic counter bumped only by explicit pane actions (not external route sync). */
  readonly navigationRevision: number;
  /** Target key of a single pane collapsed by a pane action until the router catches up. */
  readonly pendingSinglePaneRouteKey: string | null;
  /** Stable set of server thread keys open in multi-pane mode (empty in single-pane mode). */
  readonly openPaneThreadKeys: ReadonlySet<string>;
  /** Stable set of draft ids open in multi-pane mode (empty in single-pane mode). */
  readonly openPaneDraftIds: ReadonlySet<DraftId>;
  readonly clearPendingSinglePaneRouteKey: () => void;
  readonly splitPane: (
    paneId: PaneId,
    direction: SplitDirection,
    options?: {
      readonly newTarget?: ThreadRouteTarget | null;
      readonly position?: "before" | "after";
      readonly focusNew?: boolean;
    },
  ) => void;
  readonly splitActivePane: (direction: SplitDirection) => void;
  readonly closePane: (paneId: PaneId) => void;
  readonly closeActivePane: () => void;
  readonly closeOtherPanes: (keepPaneId?: PaneId) => void;
  readonly setActivePane: (paneId: PaneId) => void;
  readonly focusOrFillEmptyPane: (target: ThreadRouteTarget) => boolean;
  readonly setPaneTarget: (
    paneId: PaneId,
    target: ThreadRouteTarget | null,
    options?: { readonly activate?: boolean },
  ) => void;
  readonly promotePaneTarget: (paneId: PaneId, target: ThreadRouteTarget | null) => void;
  readonly syncRouteTarget: (
    routeTarget: ThreadRouteTarget | null,
    options?: { readonly preferEmptyPane?: boolean },
  ) => void;
  readonly openTargetInSplit: (
    target: ThreadRouteTarget,
    direction?: SplitDirection,
    fromPaneId?: PaneId,
  ) => void;
  readonly dropOnPane: (input: {
    readonly source: PaneDropSource;
    readonly targetPaneId: PaneId;
    readonly position: PaneDropPosition;
  }) => void;
  readonly setSplitRatio: (splitId: string, ratio: number) => void;
  readonly equalizeSplits: () => void;
  readonly cycleActivePane: (delta: 1 | -1) => void;
  readonly resetToSinglePane: (target?: ThreadRouteTarget | null) => void;
}

const EMPTY_STRING_SET: ReadonlySet<string> = new Set();
const EMPTY_DRAFT_ID_SET: ReadonlySet<DraftId> = new Set();

function computeOpenPaneKeys(root: PaneLayoutState["root"]): {
  readonly openPaneThreadKeys: ReadonlySet<string>;
  readonly openPaneDraftIds: ReadonlySet<DraftId>;
} {
  if (root.kind === "leaf") {
    return { openPaneThreadKeys: EMPTY_STRING_SET, openPaneDraftIds: EMPTY_DRAFT_ID_SET };
  }
  const threadKeys = new Set<string>();
  const draftIds = new Set<DraftId>();
  for (const leaf of collectPaneLeaves(root)) {
    if (leaf.target?.kind === "server") {
      threadKeys.add(`${leaf.target.threadRef.environmentId}:${leaf.target.threadRef.threadId}`);
    } else if (leaf.target?.kind === "draft") {
      draftIds.add(leaf.target.draftId);
    }
  }
  return {
    openPaneThreadKeys: threadKeys.size > 0 ? threadKeys : EMPTY_STRING_SET,
    openPaneDraftIds: draftIds.size > 0 ? draftIds : EMPTY_DRAFT_ID_SET,
  };
}

export const usePaneStore = create<PaneStore>((set, get) => {
  const applyLayout = (
    updater: (state: PaneLayoutState) => PaneLayoutState,
    bumpNavigation: boolean,
  ) => {
    const current = get();
    const next = updater({ root: current.root, activePaneId: current.activePaneId });
    if (next.root === current.root && next.activePaneId === current.activePaneId) return;
    persistPaneLayout(next);
    const pendingSinglePaneRouteKey =
      bumpNavigation && next.root.kind === "leaf" ? paneTargetKey(next.root.target) : null;
    set({
      root: next.root,
      activePaneId: next.activePaneId,
      pendingSinglePaneRouteKey,
      ...(next.root !== current.root ? computeOpenPaneKeys(next.root) : {}),
      ...(bumpNavigation ? { navigationRevision: current.navigationRevision + 1 } : {}),
    });
  };

  const initial = readPersistedPaneLayout();
  const initialKeys = computeOpenPaneKeys(initial.root);

  return {
    root: initial.root,
    activePaneId: initial.activePaneId,
    navigationRevision: 0,
    pendingSinglePaneRouteKey: null,
    openPaneThreadKeys: initialKeys.openPaneThreadKeys,
    openPaneDraftIds: initialKeys.openPaneDraftIds,
    clearPendingSinglePaneRouteKey: () => {
      if (get().pendingSinglePaneRouteKey !== null) {
        set({ pendingSinglePaneRouteKey: null });
      }
    },
    splitPane: (paneId, direction, options) => {
      applyLayout((state) => splitPaneInLayout(state, paneId, direction, options), true);
    },
    splitActivePane: (direction) => {
      applyLayout(
        (state) => splitPaneInLayout(state, state.activePaneId, direction, { focusNew: true }),
        true,
      );
    },
    closePane: (paneId) => {
      applyLayout((state) => closePaneInLayout(state, paneId), true);
    },
    closeActivePane: () => {
      applyLayout((state) => closePaneInLayout(state, state.activePaneId), true);
    },
    closeOtherPanes: (keepPaneId) => {
      applyLayout((state) => closeOtherPanesInLayout(state, keepPaneId), true);
    },
    setActivePane: (paneId) => {
      applyLayout((state) => setActivePaneInLayout(state, paneId), true);
    },
    focusOrFillEmptyPane: (target) => {
      const key = paneTargetKey(target);
      if (key === null) return false;
      const current = get();
      const existing = findPaneByTargetKey(current.root, key);
      if (existing) {
        if (existing.id === current.activePaneId) return false;
        applyLayout((state) => setActivePaneInLayout(state, existing.id), true);
        return true;
      }
      if (current.root.kind === "split" && selectActivePaneLeaf(current)?.target === null) {
        applyLayout((state) => syncRouteTargetInLayout(state, target), true);
        return true;
      }
      return false;
    },
    setPaneTarget: (paneId, target, options) => {
      applyLayout((state) => setPaneTargetInLayout(state, paneId, target, options), true);
    },
    promotePaneTarget: (paneId, target) => {
      applyLayout((state) => promotePaneTargetInLayout(state, paneId, target), false);
    },
    syncRouteTarget: (routeTarget, options) => {
      applyLayout((state) => syncRouteTargetInLayout(state, routeTarget, options), false);
    },
    openTargetInSplit: (target, direction = "horizontal", fromPaneId) => {
      applyLayout(
        (state) =>
          openTargetInSplitInLayout(
            state,
            target,
            direction,
            fromPaneId ? { fromPaneId } : undefined,
          ),
        true,
      );
    },
    dropOnPane: (input) => {
      applyLayout((state) => dropOnPaneInLayout(state, input), true);
    },
    setSplitRatio: (splitId, ratio) => {
      applyLayout((state) => setSplitRatioInLayout(state, splitId, ratio), false);
    },
    equalizeSplits: () => {
      applyLayout((state) => equalizeSplitsInLayout(state), false);
    },
    cycleActivePane: (delta) => {
      applyLayout((state) => cycleActivePaneInLayout(state, delta), true);
    },
    resetToSinglePane: (target = null) => {
      const next = createInitialPaneLayout(target);
      persistPaneLayout(next);
      set({
        root: next.root,
        activePaneId: next.activePaneId,
        pendingSinglePaneRouteKey: null,
        openPaneThreadKeys: EMPTY_STRING_SET,
        openPaneDraftIds: EMPTY_DRAFT_ID_SET,
        navigationRevision: get().navigationRevision + 1,
      });
    },
  };
});

export function selectActivePaneLeaf(state: PaneLayoutState) {
  return findPaneLeaf(state.root, state.activePaneId);
}

export function selectIsMultiPane(state: PaneLayoutState): boolean {
  return state.root.kind === "split";
}

export function selectOpenPaneThreadKeys(state: PaneStore): ReadonlySet<string> {
  return state.openPaneThreadKeys;
}

export function selectOpenPaneDraftIds(state: PaneStore): ReadonlySet<DraftId> {
  return state.openPaneDraftIds;
}
