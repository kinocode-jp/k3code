import { createContext, use, type PointerEvent as ReactPointerEvent } from "react";

import type { PaneEdges, PaneId, SplitDirection } from "./paneTree.logic";

export interface PaneViewContextValue {
  readonly paneId: PaneId;
  readonly isMultiPane: boolean;
  readonly isActivePane: boolean;
  readonly canSplitMore: boolean;
  readonly edges: PaneEdges;
  /** Changes whenever this pane's viewport rect moves or resizes (for native Electron browser slots). */
  readonly layoutVersion: string;
  readonly onSplitPane: (direction: SplitDirection) => void;
  readonly onClosePane: () => void;
  readonly onEqualizePanes: () => void;
  readonly onCloseOtherPanes: () => void;
  readonly onHeaderPointerDown?: (event: ReactPointerEvent<HTMLElement>) => void;
}

export const PaneViewContext = createContext<PaneViewContextValue | null>(null);

export function usePaneViewContext(): PaneViewContextValue | null {
  return use(PaneViewContext);
}
