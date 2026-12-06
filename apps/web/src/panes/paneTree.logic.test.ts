import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { DraftId } from "../composerDraftStore";
import type { ThreadRouteTarget } from "../threadRoutes";
import {
  closeOtherPanesInLayout,
  closePaneInLayout,
  collectPaneLeaves,
  computePaneEdges,
  computePaneGeometry,
  countPaneLeaves,
  createInitialPaneLayout,
  cycleActivePaneInLayout,
  DEFAULT_SPLIT_RATIO,
  deserializePaneLayout,
  dropOnPaneInLayout,
  equalizeSplitsInLayout,
  MAX_PANES,
  MAX_SPLIT_RATIO,
  MIN_SPLIT_RATIO,
  openTargetInSplitInLayout,
  paneTargetKey,
  PRIMARY_PANE_ID,
  promotePaneTargetInLayout,
  serializePaneLayout,
  setActivePaneInLayout,
  setPaneTargetInLayout,
  setSplitRatioInLayout,
  splitPaneInLayout,
  syncRouteTargetInLayout,
} from "./paneTree.logic";

const ENV = "env-1" as EnvironmentId;

function serverTarget(id: string): ThreadRouteTarget {
  return { kind: "server", threadRef: scopeThreadRef(ENV, id as ThreadId) };
}

function draftTarget(id: string): ThreadRouteTarget {
  return { kind: "draft", draftId: id as DraftId };
}

describe("paneTree.logic", () => {
  it("splits horizontally and vertically, focusing the new pane and computing edges", () => {
    const initial = createInitialPaneLayout(serverTarget("t1"), PRIMARY_PANE_ID);
    const splitRight = splitPaneInLayout(initial, PRIMARY_PANE_ID, "horizontal", {
      newTarget: serverTarget("t2"),
      newPaneId: "pane-2",
      newSplitId: "split-1",
    });

    expect(splitRight.activePaneId).toBe("pane-2");
    expect(countPaneLeaves(splitRight.root)).toBe(2);

    const splitDown = splitPaneInLayout(splitRight, "pane-2", "vertical", {
      newTarget: serverTarget("t3"),
      newPaneId: "pane-3",
      newSplitId: "split-2",
    });

    expect(splitDown.activePaneId).toBe("pane-3");
    expect(collectPaneLeaves(splitDown.root).map((leaf) => leaf.id)).toEqual([
      PRIMARY_PANE_ID,
      "pane-2",
      "pane-3",
    ]);

    const edges = computePaneEdges(splitDown.root);
    expect(edges.get(PRIMARY_PANE_ID)).toEqual({
      atTop: true,
      atBottom: true,
      atLeft: true,
      atRight: false,
    });
    expect(edges.get("pane-2")).toEqual({
      atTop: true,
      atBottom: false,
      atLeft: false,
      atRight: true,
    });
    expect(edges.get("pane-3")).toEqual({
      atTop: false,
      atBottom: true,
      atLeft: false,
      atRight: true,
    });
  });

  it("collapses parent split when closing a pane and focuses a neighbor", () => {
    let layout = createInitialPaneLayout(serverTarget("t1"), PRIMARY_PANE_ID);
    layout = splitPaneInLayout(layout, PRIMARY_PANE_ID, "horizontal", {
      newTarget: serverTarget("t2"),
      newPaneId: "pane-2",
      newSplitId: "split-1",
    });
    layout = splitPaneInLayout(layout, "pane-2", "vertical", {
      newTarget: serverTarget("t3"),
      newPaneId: "pane-3",
      newSplitId: "split-2",
    });

    const closed = closePaneInLayout(layout, "pane-3");
    expect(countPaneLeaves(closed.root)).toBe(2);
    expect(closed.activePaneId).toBe("pane-2");

    const single = closePaneInLayout(closed, "pane-2");
    expect(single.root).toEqual({
      kind: "leaf",
      id: PRIMARY_PANE_ID,
      target: serverTarget("t1"),
    });
    expect(single.activePaneId).toBe(PRIMARY_PANE_ID);

    // Closing the last remaining pane is a no-op.
    expect(closePaneInLayout(single, PRIMARY_PANE_ID)).toBe(single);
  });

  it("prevents duplicate threads across panes by focusing the existing pane", () => {
    let layout = createInitialPaneLayout(serverTarget("t1"), PRIMARY_PANE_ID);
    layout = splitPaneInLayout(layout, PRIMARY_PANE_ID, "horizontal", {
      newTarget: serverTarget("t2"),
      newPaneId: "pane-2",
      newSplitId: "split-1",
    });

    const synced = syncRouteTargetInLayout(layout, serverTarget("t1"));
    expect(synced.activePaneId).toBe(PRIMARY_PANE_ID);
    expect(countPaneLeaves(synced.root)).toBe(2);

    const openAgain = openTargetInSplitInLayout(synced, serverTarget("t2"), "horizontal");
    expect(openAgain.activePaneId).toBe("pane-2");
    expect(countPaneLeaves(openAgain.root)).toBe(2);
  });

  it("fills an empty active pane instead of splitting again on openTargetInSplit", () => {
    let layout = createInitialPaneLayout(serverTarget("t1"), PRIMARY_PANE_ID);
    layout = splitPaneInLayout(layout, PRIMARY_PANE_ID, "horizontal", {
      newTarget: null,
      newPaneId: "pane-2",
      newSplitId: "split-1",
    });
    expect(layout.activePaneId).toBe("pane-2");

    const filled = openTargetInSplitInLayout(layout, serverTarget("t2"), "horizontal");
    expect(countPaneLeaves(filled.root)).toBe(2);
    expect(filled.activePaneId).toBe("pane-2");
    expect(collectPaneLeaves(filled.root)[1]?.target).toEqual(serverTarget("t2"));
  });

  it("swaps targets when dropping one pane onto another pane center, and moves on edge drop", () => {
    let layout = createInitialPaneLayout(serverTarget("t1"), PRIMARY_PANE_ID);
    layout = splitPaneInLayout(layout, PRIMARY_PANE_ID, "horizontal", {
      newTarget: serverTarget("t2"),
      newPaneId: "pane-2",
      newSplitId: "split-1",
    });

    const swapped = dropOnPaneInLayout(layout, {
      source: { kind: "pane", paneId: PRIMARY_PANE_ID },
      targetPaneId: "pane-2",
      position: "center",
    });
    expect(collectPaneLeaves(swapped.root).map((leaf) => paneTargetKey(leaf.target))).toEqual([
      paneTargetKey(serverTarget("t2")),
      paneTargetKey(serverTarget("t1")),
    ]);
    expect(swapped.activePaneId).toBe("pane-2");

    const movedBelow = dropOnPaneInLayout(layout, {
      source: { kind: "pane", paneId: PRIMARY_PANE_ID },
      targetPaneId: "pane-2",
      position: "bottom",
      newSplitId: "split-moved",
    });
    expect(movedBelow.root.kind).toBe("split");
    if (movedBelow.root.kind === "split") {
      expect(movedBelow.root.direction).toBe("vertical");
      expect(movedBelow.root.first.kind).toBe("leaf");
      expect(movedBelow.root.second.kind).toBe("leaf");
      if (movedBelow.root.first.kind === "leaf" && movedBelow.root.second.kind === "leaf") {
        expect(movedBelow.root.first.id).toBe("pane-2");
        expect(movedBelow.root.second.id).toBe(PRIMARY_PANE_ID);
      }
    }
    expect(movedBelow.activePaneId).toBe(PRIMARY_PANE_ID);
  });

  it("drops a sidebar target onto a pane edge to split before/after", () => {
    const layout = createInitialPaneLayout(serverTarget("t1"), PRIMARY_PANE_ID);
    const droppedLeft = dropOnPaneInLayout(layout, {
      source: { kind: "target", target: serverTarget("t2") },
      targetPaneId: PRIMARY_PANE_ID,
      position: "left",
      newPaneId: "pane-left",
      newSplitId: "split-left",
    });
    expect(collectPaneLeaves(droppedLeft.root).map((leaf) => leaf.id)).toEqual([
      "pane-left",
      PRIMARY_PANE_ID,
    ]);
    expect(droppedLeft.activePaneId).toBe("pane-left");
  });

  it("enforces MAX_PANES limit and clamps split ratios", () => {
    let layout = createInitialPaneLayout(serverTarget("t1"), PRIMARY_PANE_ID);
    for (let index = 2; index <= MAX_PANES + 2; index += 1) {
      layout = splitPaneInLayout(layout, layout.activePaneId, "horizontal", {
        newTarget: serverTarget(`t${index}`),
        newPaneId: `pane-${index}`,
        newSplitId: `split-${index}`,
      });
    }
    expect(countPaneLeaves(layout.root)).toBe(MAX_PANES);

    const clampedLow = setSplitRatioInLayout(layout, "split-2", 0.01);
    const clampedHigh = setSplitRatioInLayout(clampedLow, "split-3", 0.99);
    if (clampedHigh.root.kind === "split") {
      expect(clampedHigh.root.ratio).toBe(MIN_SPLIT_RATIO);
      if (clampedHigh.root.second.kind === "split") {
        expect(clampedHigh.root.second.ratio).toBe(MAX_SPLIT_RATIO);
      }
    }

    const equalized = equalizeSplitsInLayout(clampedHigh);
    if (equalized.root.kind === "split") {
      expect(equalized.root.ratio).toBe(DEFAULT_SPLIT_RATIO);
    }
  });

  it("cycles active pane, closes other panes, and promotes drafts cleanly", () => {
    let layout = createInitialPaneLayout(draftTarget("draft-1"), PRIMARY_PANE_ID);
    layout = splitPaneInLayout(layout, PRIMARY_PANE_ID, "horizontal", {
      newTarget: serverTarget("t2"),
      newPaneId: "pane-2",
      newSplitId: "split-1",
    });

    const cycled = cycleActivePaneInLayout(layout, 1);
    expect(cycled.activePaneId).toBe(PRIMARY_PANE_ID);
    expect(cycleActivePaneInLayout(cycled, -1).activePaneId).toBe("pane-2");

    const promoted = promotePaneTargetInLayout(cycled, PRIMARY_PANE_ID, serverTarget("t1"));
    expect(collectPaneLeaves(promoted.root)[0]?.target).toEqual(serverTarget("t1"));

    const kept = closeOtherPanesInLayout(setActivePaneInLayout(promoted, "pane-2"));
    expect(countPaneLeaves(kept.root)).toBe(1);
    expect(kept.activePaneId).toBe("pane-2");
  });

  it("serializes and deserializes layouts while dropping ephemeral drafts and duplicates", () => {
    let layout = createInitialPaneLayout(serverTarget("t1"), PRIMARY_PANE_ID);
    layout = splitPaneInLayout(layout, PRIMARY_PANE_ID, "horizontal", {
      newTarget: draftTarget("draft-ephemeral"),
      newPaneId: "pane-2",
      newSplitId: "split-1",
    });
    layout = setSplitRatioInLayout(layout, "split-1", 0.35);

    const persisted = serializePaneLayout(layout);
    const restored = deserializePaneLayout(persisted);
    expect(restored).not.toBeNull();
    expect(restored?.activePaneId).toBe("pane-2");
    const leaves = collectPaneLeaves(restored!.root);
    expect(leaves[0]?.target).toEqual(serverTarget("t1"));
    expect(leaves[1]?.target).toBeNull();
    if (restored!.root.kind === "split") {
      expect(restored!.root.ratio).toBe(0.35);
    }

    expect(deserializePaneLayout({ version: 99 })).toBeNull();
    expect(setPaneTargetInLayout(restored!, "pane-2", serverTarget("t3")).activePaneId).toBe(
      "pane-2",
    );
  });

  it("computes flat geometry rects and handles and fills empty panes on initial route sync", () => {
    let layout = createInitialPaneLayout(null, PRIMARY_PANE_ID);
    layout = splitPaneInLayout(layout, PRIMARY_PANE_ID, "horizontal", {
      newTarget: serverTarget("t2"),
      newPaneId: "pane-2",
      newSplitId: "split-1",
    });
    expect(layout.activePaneId).toBe("pane-2");

    // On initial reload, draft route lands in the empty pane instead of overwriting T2.
    const synced = syncRouteTargetInLayout(layout, draftTarget("draft-1"), {
      preferEmptyPane: true,
    });
    expect(synced.activePaneId).toBe(PRIMARY_PANE_ID);
    expect(collectPaneLeaves(synced.root).map((leaf) => paneTargetKey(leaf.target))).toEqual([
      paneTargetKey(draftTarget("draft-1")),
      paneTargetKey(serverTarget("t2")),
    ]);

    const geometry = computePaneGeometry(synced.root, { splitId: "split-1", ratio: 0.4 });
    expect(geometry.leaves).toHaveLength(2);
    expect(geometry.leaves[0]?.rect).toEqual({ left: 0, top: 0, width: 0.4, height: 1 });
    expect(geometry.leaves[1]?.rect).toEqual({ left: 0.4, top: 0, width: 0.6, height: 1 });
    expect(geometry.handles).toHaveLength(1);
    expect(geometry.handles[0]?.linePos).toBe(0.4);
  });
});
