import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import type { DraftId } from "../composerDraftStore";
import type { ThreadRouteTarget } from "../threadRoutes";
import {
  PANE_LAYOUT_STORAGE_KEY,
  selectActivePaneLeaf,
  selectIsMultiPane,
  selectOpenPaneDraftIds,
  selectOpenPaneThreadKeys,
  usePaneStore,
} from "./paneStore";
import { countPaneLeaves } from "./paneTree.logic";

const ENV = "env-1" as EnvironmentId;

function serverTarget(id: string): ThreadRouteTarget {
  return { kind: "server", threadRef: scopeThreadRef(ENV, id as ThreadId) };
}

describe("paneStore", () => {
  beforeEach(() => {
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(PANE_LAYOUT_STORAGE_KEY);
    }
    usePaneStore.getState().resetToSinglePane(null);
  });

  it("tracks split, focus, close, and open thread keys", () => {
    usePaneStore.getState().syncRouteTarget(serverTarget("t1"));
    expect(selectIsMultiPane(usePaneStore.getState())).toBe(false);

    usePaneStore.getState().openTargetInSplit(serverTarget("t2"), "horizontal");
    const multiState = usePaneStore.getState();
    expect(selectIsMultiPane(multiState)).toBe(true);
    expect(countPaneLeaves(multiState.root)).toBe(2);
    expect(selectActivePaneLeaf(multiState)?.target).toEqual(serverTarget("t2"));
    expect([...selectOpenPaneThreadKeys(multiState)]).toEqual(["env-1:t1", "env-1:t2"]);

    usePaneStore.getState().closeActivePane();
    const backToSingle = usePaneStore.getState();
    expect(selectIsMultiPane(backToSingle)).toBe(false);
    expect(selectActivePaneLeaf(backToSingle)?.target).toEqual(serverTarget("t1"));
  });

  it("increments navigationRevision on pane actions but not on external route sync", () => {
    const startRev = usePaneStore.getState().navigationRevision;
    usePaneStore.getState().syncRouteTarget(serverTarget("t1"));
    expect(usePaneStore.getState().navigationRevision).toBe(startRev);

    usePaneStore.getState().splitActivePane("horizontal");
    expect(usePaneStore.getState().navigationRevision).toBe(startRev + 1);
  });

  it("tracks open draft ids in multi-pane mode and clears them in single-pane mode", () => {
    const draftTarget: ThreadRouteTarget = { kind: "draft", draftId: "draft-1" as DraftId };
    usePaneStore.getState().syncRouteTarget(serverTarget("t1"));
    usePaneStore.getState().openTargetInSplit(draftTarget, "horizontal");

    const multiState = usePaneStore.getState();
    expect([...selectOpenPaneDraftIds(multiState)]).toEqual(["draft-1"]);
    expect([...selectOpenPaneThreadKeys(multiState)]).toEqual(["env-1:t1"]);

    usePaneStore.getState().closeActivePane();
    const singleState = usePaneStore.getState();
    expect(selectOpenPaneDraftIds(singleState).size).toBe(0);
    expect(selectOpenPaneThreadKeys(singleState).size).toBe(0);
  });

  it("focusOrFillEmptyPane activates an open pane or fills an active empty pane", () => {
    usePaneStore.getState().syncRouteTarget(serverTarget("t1"));
    usePaneStore.getState().splitActivePane("horizontal");
    // Pane 1 has t1, Pane 2 (active) is empty.
    expect(selectActivePaneLeaf(usePaneStore.getState())?.target).toBeNull();

    // Filling the active empty pane with an unopened thread t2 succeeds.
    expect(usePaneStore.getState().focusOrFillEmptyPane(serverTarget("t2"))).toBe(true);
    expect(selectActivePaneLeaf(usePaneStore.getState())?.target).toEqual(serverTarget("t2"));

    // Calling again for t1 (open in Pane 1) switches focus to Pane 1.
    expect(usePaneStore.getState().focusOrFillEmptyPane(serverTarget("t1"))).toBe(true);
    expect(selectActivePaneLeaf(usePaneStore.getState())?.target).toEqual(serverTarget("t1"));

    // Calling for t1 again when Pane 1 is already active is a no-op (returns false).
    const revBeforeNoop = usePaneStore.getState().navigationRevision;
    expect(usePaneStore.getState().focusOrFillEmptyPane(serverTarget("t1"))).toBe(false);
    expect(usePaneStore.getState().navigationRevision).toBe(revBeforeNoop);

    // Calling for an unopened thread t3 while active pane is populated returns false.
    expect(usePaneStore.getState().focusOrFillEmptyPane(serverTarget("t3"))).toBe(false);
    expect(selectActivePaneLeaf(usePaneStore.getState())?.target).toEqual(serverTarget("t1"));
  });

  it("tracks pendingSinglePaneRouteKey only when collapsing to a populated single pane", () => {
    usePaneStore.getState().syncRouteTarget(serverTarget("t1"));
    expect(usePaneStore.getState().pendingSinglePaneRouteKey).toBeNull();

    usePaneStore.getState().openTargetInSplit(serverTarget("t2"), "horizontal");
    expect(usePaneStore.getState().pendingSinglePaneRouteKey).toBeNull();

    // Closing the active pane (t2) collapses to single pane t1 and records it until the router catches up.
    usePaneStore.getState().closeActivePane();
    expect(usePaneStore.getState().pendingSinglePaneRouteKey).toBe("server:env-1:t1");

    usePaneStore.getState().clearPendingSinglePaneRouteKey();
    expect(usePaneStore.getState().pendingSinglePaneRouteKey).toBeNull();

    // closeOtherPanes collapsing back to single pane also records pendingSinglePaneRouteKey,
    // and an external syncRouteTarget clears it.
    usePaneStore.getState().openTargetInSplit(serverTarget("t2"), "horizontal");
    usePaneStore.getState().closeOtherPanes();
    expect(usePaneStore.getState().pendingSinglePaneRouteKey).toBe("server:env-1:t2");

    usePaneStore.getState().syncRouteTarget(serverTarget("t3"));
    expect(usePaneStore.getState().pendingSinglePaneRouteKey).toBeNull();
  });
});
