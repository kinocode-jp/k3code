import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

import type { ThreadRouteTarget } from "../threadRoutes";

export type PaneId = string;
export type SplitDirection = "horizontal" | "vertical";
export type PaneDropPosition = "left" | "right" | "top" | "bottom" | "center";

export interface PaneLeafNode {
  readonly kind: "leaf";
  readonly id: PaneId;
  readonly target: ThreadRouteTarget | null;
}

export interface PaneSplitNode {
  readonly kind: "split";
  readonly id: string;
  readonly direction: SplitDirection;
  readonly ratio: number;
  readonly first: PaneNode;
  readonly second: PaneNode;
}

export type PaneNode = PaneLeafNode | PaneSplitNode;

export interface PaneLayoutState {
  readonly root: PaneNode;
  readonly activePaneId: PaneId;
}

export interface PaneEdges {
  readonly atTop: boolean;
  readonly atBottom: boolean;
  readonly atLeft: boolean;
  readonly atRight: boolean;
}

export interface PaneRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface PaneLeafLayout {
  readonly leaf: PaneLeafNode;
  readonly rect: PaneRect;
  readonly edges: PaneEdges;
}

export interface PaneSplitHandleLayout {
  readonly splitId: string;
  readonly direction: SplitDirection;
  readonly ratio: number;
  readonly depth: number;
  readonly containerRect: PaneRect;
  readonly linePos: number;
  readonly start: number;
  readonly length: number;
}

export interface PaneGeometry {
  readonly leaves: ReadonlyArray<PaneLeafLayout>;
  readonly handles: ReadonlyArray<PaneSplitHandleLayout>;
}

export const PRIMARY_PANE_ID: PaneId = "pane-1";
export const MAX_PANES = 8;
export const MIN_SPLIT_RATIO = 0.15;
export const MAX_SPLIT_RATIO = 0.85;
export const DEFAULT_SPLIT_RATIO = 0.5;

let nextGeneratedId = 1;

function makeId(prefix: "pane" | "split"): string {
  nextGeneratedId += 1;
  return `${prefix}-${Date.now().toString(36)}-${nextGeneratedId.toString(36)}`;
}

export function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return DEFAULT_SPLIT_RATIO;
  return Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, ratio));
}

export function paneTargetKey(target: ThreadRouteTarget | null): string | null {
  if (target === null) return null;
  return target.kind === "server"
    ? `server:${scopedThreadKey(target.threadRef)}`
    : `draft:${target.draftId}`;
}

export function createInitialPaneLayout(
  target: ThreadRouteTarget | null = null,
  paneId: PaneId = PRIMARY_PANE_ID,
): PaneLayoutState {
  return {
    root: { kind: "leaf", id: paneId, target },
    activePaneId: paneId,
  };
}

export function collectPaneLeaves(node: PaneNode): ReadonlyArray<PaneLeafNode> {
  if (node.kind === "leaf") return [node];
  return [...collectPaneLeaves(node.first), ...collectPaneLeaves(node.second)];
}

export function countPaneLeaves(node: PaneNode): number {
  if (node.kind === "leaf") return 1;
  return countPaneLeaves(node.first) + countPaneLeaves(node.second);
}

export function findPaneLeaf(node: PaneNode, paneId: PaneId): PaneLeafNode | null {
  if (node.kind === "leaf") return node.id === paneId ? node : null;
  return findPaneLeaf(node.first, paneId) ?? findPaneLeaf(node.second, paneId);
}

export function findPaneByTargetKey(node: PaneNode, key: string): PaneLeafNode | null {
  if (node.kind === "leaf") {
    return paneTargetKey(node.target) === key ? node : null;
  }
  return findPaneByTargetKey(node.first, key) ?? findPaneByTargetKey(node.second, key);
}

export function computePaneEdges(node: PaneNode): ReadonlyMap<PaneId, PaneEdges> {
  const result = new Map<PaneId, PaneEdges>();
  for (const entry of computePaneGeometry(node).leaves) {
    result.set(entry.leaf.id, entry.edges);
  }
  return result;
}

export function computePaneGeometry(
  node: PaneNode,
  ratioOverride?: { readonly splitId: string; readonly ratio: number } | null,
): PaneGeometry {
  const leaves: PaneLeafLayout[] = [];
  const handles: PaneSplitHandleLayout[] = [];

  const visit = (current: PaneNode, rect: PaneRect, edges: PaneEdges, depth: number) => {
    if (current.kind === "leaf") {
      leaves.push({ leaf: current, rect, edges });
      return;
    }
    const effectiveRatio =
      ratioOverride && ratioOverride.splitId === current.id
        ? clampSplitRatio(ratioOverride.ratio)
        : clampSplitRatio(current.ratio);
    if (current.direction === "horizontal") {
      const firstWidth = rect.width * effectiveRatio;
      const secondWidth = rect.width - firstWidth;
      handles.push({
        splitId: current.id,
        direction: "horizontal",
        ratio: effectiveRatio,
        depth,
        containerRect: rect,
        linePos: rect.left + firstWidth,
        start: rect.top,
        length: rect.height,
      });
      visit(
        current.first,
        { left: rect.left, top: rect.top, width: firstWidth, height: rect.height },
        { ...edges, atRight: false },
        depth + 1,
      );
      visit(
        current.second,
        { left: rect.left + firstWidth, top: rect.top, width: secondWidth, height: rect.height },
        { ...edges, atLeft: false },
        depth + 1,
      );
    } else {
      const firstHeight = rect.height * effectiveRatio;
      const secondHeight = rect.height - firstHeight;
      handles.push({
        splitId: current.id,
        direction: "vertical",
        ratio: effectiveRatio,
        depth,
        containerRect: rect,
        linePos: rect.top + firstHeight,
        start: rect.left,
        length: rect.width,
      });
      visit(
        current.first,
        { left: rect.left, top: rect.top, width: rect.width, height: firstHeight },
        { ...edges, atBottom: false },
        depth + 1,
      );
      visit(
        current.second,
        { left: rect.left, top: rect.top + firstHeight, width: rect.width, height: secondHeight },
        { ...edges, atTop: false },
        depth + 1,
      );
    }
  };

  visit(
    node,
    { left: 0, top: 0, width: 1, height: 1 },
    { atTop: true, atBottom: true, atLeft: true, atRight: true },
    0,
  );
  return { leaves, handles };
}

function mapNode(node: PaneNode, fn: (leaf: PaneLeafNode) => PaneNode): PaneNode {
  if (node.kind === "leaf") return fn(node);
  const nextFirst = mapNode(node.first, fn);
  const nextSecond = mapNode(node.second, fn);
  if (nextFirst === node.first && nextSecond === node.second) return node;
  return { ...node, first: nextFirst, second: nextSecond };
}

function removeLeafFromNode(node: PaneNode, paneId: PaneId): PaneNode | null {
  if (node.kind === "leaf") {
    return node.id === paneId ? null : node;
  }
  const nextFirst = removeLeafFromNode(node.first, paneId);
  if (nextFirst === null) return node.second;
  const nextSecond = removeLeafFromNode(node.second, paneId);
  if (nextSecond === null) return node.first;
  if (nextFirst === node.first && nextSecond === node.second) return node;
  return { ...node, first: nextFirst, second: nextSecond };
}

function replaceLeafWithSplit(
  node: PaneNode,
  targetPaneId: PaneId,
  direction: SplitDirection,
  insertedLeaf: PaneLeafNode,
  position: "before" | "after",
  splitId: string,
): PaneNode {
  return mapNode(node, (leaf) => {
    if (leaf.id !== targetPaneId) return leaf;
    return {
      kind: "split",
      id: splitId,
      direction,
      ratio: DEFAULT_SPLIT_RATIO,
      first: position === "before" ? insertedLeaf : leaf,
      second: position === "before" ? leaf : insertedLeaf,
    };
  });
}

export function splitPaneInLayout(
  state: PaneLayoutState,
  paneId: PaneId,
  direction: SplitDirection,
  options?: {
    readonly newTarget?: ThreadRouteTarget | null;
    readonly position?: "before" | "after";
    readonly focusNew?: boolean;
    readonly newPaneId?: PaneId;
    readonly newSplitId?: string;
  },
): PaneLayoutState {
  if (!findPaneLeaf(state.root, paneId)) return state;
  const newTarget = options?.newTarget ?? null;
  const targetKey = paneTargetKey(newTarget);
  if (targetKey !== null) {
    const existing = findPaneByTargetKey(state.root, targetKey);
    if (existing !== null) {
      return state.activePaneId === existing.id ? state : { ...state, activePaneId: existing.id };
    }
  }
  if (countPaneLeaves(state.root) >= MAX_PANES) {
    return state;
  }
  const newPaneId = options?.newPaneId ?? makeId("pane");
  const newSplitId = options?.newSplitId ?? makeId("split");
  const position = options?.position ?? "after";
  const focusNew = options?.focusNew ?? true;
  const insertedLeaf: PaneLeafNode = { kind: "leaf", id: newPaneId, target: newTarget };
  const nextRoot = replaceLeafWithSplit(
    state.root,
    paneId,
    direction,
    insertedLeaf,
    position,
    newSplitId,
  );
  return {
    root: nextRoot,
    activePaneId: focusNew ? newPaneId : state.activePaneId,
  };
}

export function closePaneInLayout(state: PaneLayoutState, paneId: PaneId): PaneLayoutState {
  const leaves = collectPaneLeaves(state.root);
  if (leaves.length <= 1) return state;
  const index = leaves.findIndex((leaf) => leaf.id === paneId);
  if (index === -1) return state;
  const nextRoot = removeLeafFromNode(state.root, paneId);
  if (nextRoot === null) return state;
  let nextActivePaneId = state.activePaneId;
  if (state.activePaneId === paneId) {
    const fallbackLeaf = leaves[index + 1] ?? leaves[index - 1] ?? leaves[0]!;
    nextActivePaneId = fallbackLeaf.id;
  }
  return {
    root: nextRoot,
    activePaneId: nextActivePaneId,
  };
}

export function closeOtherPanesInLayout(
  state: PaneLayoutState,
  keepPaneId: PaneId = state.activePaneId,
): PaneLayoutState {
  const kept = findPaneLeaf(state.root, keepPaneId);
  if (!kept) return state;
  if (state.root.kind === "leaf" && state.root.id === kept.id && state.activePaneId === kept.id) {
    return state;
  }
  return {
    root: kept,
    activePaneId: kept.id,
  };
}

export function setActivePaneInLayout(state: PaneLayoutState, paneId: PaneId): PaneLayoutState {
  if (state.activePaneId === paneId) return state;
  if (!findPaneLeaf(state.root, paneId)) return state;
  return { ...state, activePaneId: paneId };
}

export function setPaneTargetInLayout(
  state: PaneLayoutState,
  paneId: PaneId,
  target: ThreadRouteTarget | null,
  options?: { readonly activate?: boolean },
): PaneLayoutState {
  const leaf = findPaneLeaf(state.root, paneId);
  if (!leaf) return state;
  const nextKey = paneTargetKey(target);
  if (nextKey !== null) {
    const existing = findPaneByTargetKey(state.root, nextKey);
    if (existing !== null && existing.id !== paneId) {
      return state.activePaneId === existing.id ? state : { ...state, activePaneId: existing.id };
    }
  }
  if (paneTargetKey(leaf.target) === nextKey) {
    if (options?.activate && state.activePaneId !== paneId) {
      return { ...state, activePaneId: paneId };
    }
    return state;
  }
  const nextRoot = mapNode(state.root, (candidate) =>
    candidate.id === paneId ? { ...candidate, target } : candidate,
  );
  return {
    root: nextRoot,
    activePaneId: options?.activate ? paneId : state.activePaneId,
  };
}

/**
 * Replaces a pane's target unconditionally (for draft-to-server promotion or clearing a deleted thread),
 * removing any duplicate in another pane by focusing or clearing the duplicate if needed.
 */
export function promotePaneTargetInLayout(
  state: PaneLayoutState,
  paneId: PaneId,
  target: ThreadRouteTarget | null,
): PaneLayoutState {
  const leaf = findPaneLeaf(state.root, paneId);
  if (!leaf) return state;
  const nextKey = paneTargetKey(target);
  if (paneTargetKey(leaf.target) === nextKey) return state;
  const nextRoot = mapNode(state.root, (candidate) => {
    if (candidate.id === paneId) return { ...candidate, target };
    if (nextKey !== null && paneTargetKey(candidate.target) === nextKey) {
      return { ...candidate, target: null };
    }
    return candidate;
  });
  return { ...state, root: nextRoot };
}

export function syncRouteTargetInLayout(
  state: PaneLayoutState,
  routeTarget: ThreadRouteTarget | null,
  options?: { readonly preferEmptyPane?: boolean },
): PaneLayoutState {
  if (routeTarget === null) return state;
  const key = paneTargetKey(routeTarget);
  if (key === null) return state;
  const existing = findPaneByTargetKey(state.root, key);
  if (existing !== null) {
    return state.activePaneId === existing.id ? state : { ...state, activePaneId: existing.id };
  }
  if (options?.preferEmptyPane) {
    const activeLeaf = findPaneLeaf(state.root, state.activePaneId);
    if (activeLeaf && activeLeaf.target !== null) {
      const emptyLeaf = collectPaneLeaves(state.root).find((leaf) => leaf.target === null);
      if (emptyLeaf) {
        return setPaneTargetInLayout(state, emptyLeaf.id, routeTarget, { activate: true });
      }
    }
  }
  return setPaneTargetInLayout(state, state.activePaneId, routeTarget);
}

export function openTargetInSplitInLayout(
  state: PaneLayoutState,
  target: ThreadRouteTarget,
  direction: SplitDirection,
  options?: {
    readonly fromPaneId?: PaneId;
    readonly newPaneId?: PaneId;
    readonly newSplitId?: string;
  },
): PaneLayoutState {
  const key = paneTargetKey(target);
  if (key !== null) {
    const existing = findPaneByTargetKey(state.root, key);
    if (existing !== null) {
      return state.activePaneId === existing.id ? state : { ...state, activePaneId: existing.id };
    }
  }
  const anchorPaneId = options?.fromPaneId ?? state.activePaneId;
  const anchorLeaf = findPaneLeaf(state.root, anchorPaneId);
  if (!anchorLeaf) return state;
  if (anchorLeaf.target === null) {
    return setPaneTargetInLayout(state, anchorLeaf.id, target, { activate: true });
  }
  if (countPaneLeaves(state.root) >= MAX_PANES) {
    return setPaneTargetInLayout(state, anchorLeaf.id, target, { activate: true });
  }
  return splitPaneInLayout(state, anchorLeaf.id, direction, {
    newTarget: target,
    position: "after",
    focusNew: true,
    ...(options?.newPaneId ? { newPaneId: options.newPaneId } : {}),
    ...(options?.newSplitId ? { newSplitId: options.newSplitId } : {}),
  });
}

export type PaneDropSource =
  | { readonly kind: "target"; readonly target: ThreadRouteTarget }
  | { readonly kind: "pane"; readonly paneId: PaneId };

export function dropOnPaneInLayout(
  state: PaneLayoutState,
  input: {
    readonly source: PaneDropSource;
    readonly targetPaneId: PaneId;
    readonly position: PaneDropPosition;
    readonly newPaneId?: PaneId;
    readonly newSplitId?: string;
  },
): PaneLayoutState {
  const targetLeaf = findPaneLeaf(state.root, input.targetPaneId);
  if (!targetLeaf) return state;

  if (input.source.kind === "pane") {
    const sourceLeaf = findPaneLeaf(state.root, input.source.paneId);
    if (!sourceLeaf || sourceLeaf.id === targetLeaf.id) return state;

    if (input.position === "center") {
      const nextRoot = mapNode(state.root, (leaf) => {
        if (leaf.id === sourceLeaf.id) return { ...leaf, target: targetLeaf.target };
        if (leaf.id === targetLeaf.id) return { ...leaf, target: sourceLeaf.target };
        return leaf;
      });
      return { root: nextRoot, activePaneId: targetLeaf.id };
    }

    const withoutSource = removeLeafFromNode(state.root, sourceLeaf.id);
    if (withoutSource === null || !findPaneLeaf(withoutSource, targetLeaf.id)) return state;
    const direction: SplitDirection =
      input.position === "left" || input.position === "right" ? "horizontal" : "vertical";
    const placement = input.position === "left" || input.position === "top" ? "before" : "after";
    const splitId = input.newSplitId ?? makeId("split");
    return {
      root: replaceLeafWithSplit(
        withoutSource,
        targetLeaf.id,
        direction,
        sourceLeaf,
        placement,
        splitId,
      ),
      activePaneId: sourceLeaf.id,
    };
  }

  // source.kind === "target"
  const sourceKey = paneTargetKey(input.source.target);
  const existing = sourceKey ? findPaneByTargetKey(state.root, sourceKey) : null;

  if (existing !== null) {
    if (existing.id === targetLeaf.id) {
      return state.activePaneId === existing.id ? state : { ...state, activePaneId: existing.id };
    }
    return dropOnPaneInLayout(state, {
      source: { kind: "pane", paneId: existing.id },
      targetPaneId: targetLeaf.id,
      position: input.position,
      ...(input.newSplitId ? { newSplitId: input.newSplitId } : {}),
    });
  }

  if (input.position === "center" || targetLeaf.target === null) {
    return setPaneTargetInLayout(state, targetLeaf.id, input.source.target, { activate: true });
  }

  const direction: SplitDirection =
    input.position === "left" || input.position === "right" ? "horizontal" : "vertical";
  const placement = input.position === "left" || input.position === "top" ? "before" : "after";
  if (countPaneLeaves(state.root) >= MAX_PANES) {
    return setPaneTargetInLayout(state, targetLeaf.id, input.source.target, { activate: true });
  }
  return splitPaneInLayout(state, targetLeaf.id, direction, {
    newTarget: input.source.target,
    position: placement,
    focusNew: true,
    ...(input.newPaneId ? { newPaneId: input.newPaneId } : {}),
    ...(input.newSplitId ? { newSplitId: input.newSplitId } : {}),
  });
}

export function setSplitRatioInLayout(
  state: PaneLayoutState,
  splitId: string,
  ratio: number,
): PaneLayoutState {
  const clamped = clampSplitRatio(ratio);
  const update = (node: PaneNode): PaneNode => {
    if (node.kind === "leaf") return node;
    if (node.id === splitId) {
      if (Math.abs(node.ratio - clamped) < 0.0001) return node;
      return { ...node, ratio: clamped };
    }
    const nextFirst = update(node.first);
    const nextSecond = update(node.second);
    if (nextFirst === node.first && nextSecond === node.second) return node;
    return { ...node, first: nextFirst, second: nextSecond };
  };
  const nextRoot = update(state.root);
  return nextRoot === state.root ? state : { ...state, root: nextRoot };
}

export function equalizeSplitsInLayout(state: PaneLayoutState): PaneLayoutState {
  const reset = (node: PaneNode): PaneNode => {
    if (node.kind === "leaf") return node;
    const nextFirst = reset(node.first);
    const nextSecond = reset(node.second);
    if (
      nextFirst === node.first &&
      nextSecond === node.second &&
      node.ratio === DEFAULT_SPLIT_RATIO
    ) {
      return node;
    }
    return { ...node, ratio: DEFAULT_SPLIT_RATIO, first: nextFirst, second: nextSecond };
  };
  const nextRoot = reset(state.root);
  return nextRoot === state.root ? state : { ...state, root: nextRoot };
}

export function cycleActivePaneInLayout(state: PaneLayoutState, delta: 1 | -1): PaneLayoutState {
  const leaves = collectPaneLeaves(state.root);
  if (leaves.length <= 1) return state;
  const currentIndex = leaves.findIndex((leaf) => leaf.id === state.activePaneId);
  const startIndex = currentIndex === -1 ? 0 : currentIndex;
  const nextIndex = (startIndex + delta + leaves.length) % leaves.length;
  const nextPane = leaves[nextIndex];
  if (!nextPane || nextPane.id === state.activePaneId) return state;
  return { ...state, activePaneId: nextPane.id };
}

interface PersistedPaneLeaf {
  readonly kind: "leaf";
  readonly id: string;
  readonly environmentId: string | null;
  readonly threadId: string | null;
}

interface PersistedPaneSplit {
  readonly kind: "split";
  readonly id: string;
  readonly direction: SplitDirection;
  readonly ratio: number;
  readonly first: PersistedPaneNode;
  readonly second: PersistedPaneNode;
}

type PersistedPaneNode = PersistedPaneLeaf | PersistedPaneSplit;

export interface PersistedPaneLayout {
  readonly version: 1;
  readonly root: PersistedPaneNode;
  readonly activePaneId: string;
}

function serializeNode(node: PaneNode): PersistedPaneNode {
  if (node.kind === "leaf") {
    return {
      kind: "leaf",
      id: node.id,
      environmentId: node.target?.kind === "server" ? node.target.threadRef.environmentId : null,
      threadId: node.target?.kind === "server" ? node.target.threadRef.threadId : null,
    };
  }
  return {
    kind: "split",
    id: node.id,
    direction: node.direction,
    ratio: clampSplitRatio(node.ratio),
    first: serializeNode(node.first),
    second: serializeNode(node.second),
  };
}

export function serializePaneLayout(state: PaneLayoutState): PersistedPaneLayout {
  return {
    version: 1,
    root: serializeNode(state.root),
    activePaneId: state.activePaneId,
  };
}

export function deserializePaneLayout(raw: unknown): PaneLayoutState | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  if (record.version !== 1 || !record.root || typeof record.root !== "object") return null;

  const seenPaneIds = new Set<string>();
  const seenSplitIds = new Set<string>();
  const seenTargetKeys = new Set<string>();
  let leafCount = 0;

  const parseNode = (value: unknown): PaneNode | null => {
    if (!value || typeof value !== "object") return null;
    const node = value as Record<string, unknown>;
    if (node.kind === "leaf") {
      if (leafCount >= MAX_PANES) return null;
      const id =
        typeof node.id === "string" && node.id.length > 0 && !seenPaneIds.has(node.id)
          ? node.id
          : makeId("pane");
      seenPaneIds.add(id);
      leafCount += 1;

      let target: ThreadRouteTarget | null = null;
      if (
        typeof node.environmentId === "string" &&
        node.environmentId.length > 0 &&
        typeof node.threadId === "string" &&
        node.threadId.length > 0
      ) {
        const candidate: ThreadRouteTarget = {
          kind: "server",
          threadRef: scopeThreadRef(node.environmentId as EnvironmentId, node.threadId as ThreadId),
        };
        const key = paneTargetKey(candidate);
        if (key && !seenTargetKeys.has(key)) {
          seenTargetKeys.add(key);
          target = candidate;
        }
      }
      return { kind: "leaf", id, target };
    }
    if (node.kind === "split") {
      const direction =
        node.direction === "horizontal" || node.direction === "vertical" ? node.direction : null;
      if (!direction) return null;
      const first = parseNode(node.first);
      const second = parseNode(node.second);
      if (first && second) {
        const id =
          typeof node.id === "string" && node.id.length > 0 && !seenSplitIds.has(node.id)
            ? node.id
            : makeId("split");
        seenSplitIds.add(id);
        return {
          kind: "split",
          id,
          direction,
          ratio: typeof node.ratio === "number" ? clampSplitRatio(node.ratio) : DEFAULT_SPLIT_RATIO,
          first,
          second,
        };
      }
      return first ?? second;
    }
    return null;
  };

  const root = parseNode(record.root);
  if (!root) return null;
  const leaves = collectPaneLeaves(root);
  if (leaves.length === 0) return null;
  const activePaneId =
    typeof record.activePaneId === "string" && findPaneLeaf(root, record.activePaneId)
      ? record.activePaneId
      : leaves[0]!.id;
  return { root, activePaneId };
}
