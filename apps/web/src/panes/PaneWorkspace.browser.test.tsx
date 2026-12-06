import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../test/render";
import { SidebarProvider } from "../components/ui/sidebar";
import { PANE_LAYOUT_STORAGE_KEY, selectActivePaneLeaf, usePaneStore } from "./paneStore";
import { collectPaneLeaves } from "./paneTree.logic";
import { PaneWorkspace } from "./PaneWorkspace";

function acquireCleanPaneLayout(): Disposable {
  window.localStorage.removeItem(PANE_LAYOUT_STORAGE_KEY);
  usePaneStore.getState().resetToSinglePane(null);
  return {
    [Symbol.dispose]() {
      window.localStorage.removeItem(PANE_LAYOUT_STORAGE_KEY);
      usePaneStore.getState().resetToSinglePane(null);
    },
  };
}

describe("PaneWorkspace", () => {
  it("splits horizontally and vertically via menu controls, switches focus on click, and closes back to single pane", async () => {
    using _panes = acquireCleanPaneLayout();
    await using screen = await render(
      <SidebarProvider>
        <PaneWorkspace routeTarget={null} />
      </SidebarProvider>,
      { router: "/" },
    );

    const initialPaneEl = screen.container.querySelector("[data-pane-id]")!;
    expect(screen.container.querySelectorAll("[data-pane-id]").length).toBe(1);
    expect(
      screen.container.querySelector("[data-pane-workspace]")?.getAttribute("data-pane-workspace"),
    ).toBe("single");

    await userEvent.click(screen.getByRole("button", { name: "Split pane" }));
    await userEvent.click(page.getByRole("menuitem", { name: /Split right/ }));

    await vi.waitFor(() => {
      expect(screen.container.querySelectorAll("[data-pane-id]").length).toBe(2);
    });
    // Flat positioning keeps the original pane node mounted across 1 -> 2 splits.
    expect(screen.container.querySelectorAll("[data-pane-id]")[0]).toBe(initialPaneEl);
    expect(screen.container.querySelector("[data-pane-resize-handle='horizontal']")).not.toBeNull();

    // Split the active (right) pane vertically.
    const splitButtons = screen.container.querySelectorAll<HTMLButtonElement>(
      "[data-pane-split-trigger]",
    );
    expect(splitButtons.length).toBe(2);
    await userEvent.click(splitButtons[1]!);
    await userEvent.click(page.getByRole("menuitem", { name: /Split down/ }));

    await vi.waitFor(() => {
      expect(screen.container.querySelectorAll("[data-pane-id]").length).toBe(3);
    });
    expect(screen.container.querySelector("[data-pane-resize-handle='vertical']")).not.toBeNull();

    // Clicking the first pane activates it.
    const panes = screen.container.querySelectorAll<HTMLElement>("[data-pane-id]");
    const firstPane = panes[0]!;
    await userEvent.click(firstPane);
    await vi.waitFor(() => {
      expect(firstPane.getAttribute("data-pane-active")).toBe("true");
    });

    // Double-clicking a resize handle resets its split ratio to 0.5.
    const horizontalHandle = screen.container.querySelector<HTMLElement>(
      "[data-pane-resize-handle='horizontal']",
    )!;
    const rootSplit = usePaneStore.getState().root;
    if (rootSplit.kind === "split") {
      usePaneStore.getState().setSplitRatio(rootSplit.id, 0.3);
    }
    await vi.waitFor(() => {
      expect(horizontalHandle.getAttribute("aria-valuenow")).toBe("30");
    });
    await userEvent.dblClick(horizontalHandle);
    await vi.waitFor(() => {
      expect(horizontalHandle.getAttribute("aria-valuenow")).toBe("50");
    });

    // Keyboard resize via ArrowRight on focused separator.
    horizontalHandle.focus();
    await userEvent.keyboard("{ArrowRight}");
    await vi.waitFor(() => {
      expect(horizontalHandle.getAttribute("aria-valuenow")).toBe("55");
    });

    // Close an inactive pane without stealing active focus from the first pane.
    const firstPaneId = firstPane.getAttribute("data-pane-id");
    const closeButtons = screen.container.querySelectorAll<HTMLButtonElement>(
      "[data-pane-close-button]",
    );
    await userEvent.click(closeButtons[2]!);
    await vi.waitFor(() => {
      expect(screen.container.querySelectorAll("[data-pane-id]").length).toBe(2);
    });
    expect(usePaneStore.getState().activePaneId).toBe(firstPaneId);
    const remainingClose = screen.container.querySelector<HTMLButtonElement>(
      "[data-pane-close-button]",
    )!;
    await userEvent.click(remainingClose);
    await vi.waitFor(() => {
      expect(screen.container.querySelectorAll("[data-pane-id]").length).toBe(1);
    });
    expect(
      screen.container.querySelector("[data-pane-workspace]")?.getAttribute("data-pane-workspace"),
    ).toBe("single");
  });

  it("supports keyboard shortcuts to split, cycle focus, and close panes", async () => {
    using _panes = acquireCleanPaneLayout();
    await using screen = await render(
      <SidebarProvider>
        <PaneWorkspace routeTarget={null} />
      </SidebarProvider>,
      { router: "/" },
    );

    // Split right via Mod+\
    await userEvent.keyboard("{Control>}\\{/Control}");
    await vi.waitFor(() => {
      expect(screen.container.querySelectorAll("[data-pane-id]").length).toBe(2);
    });

    const panes = screen.container.querySelectorAll<HTMLElement>("[data-pane-id]");
    expect(panes[1]?.getAttribute("data-pane-active")).toBe("true");
    // Empty panes expose a workspace area and receive DOM focus on split.
    expect(panes[1]?.querySelector('[data-workspace-area="empty-pane"]')).not.toBeNull();
    await vi.waitFor(() => {
      expect(panes[1]?.contains(document.activeElement)).toBe(true);
    });

    // Cycle focus via Mod+Alt+]
    await userEvent.keyboard("{Control>}{Alt>}]{/Alt}{/Control}");
    await vi.waitFor(() => {
      expect(panes[0]?.getAttribute("data-pane-active")).toBe("true");
    });

    // Close active pane via Mod+Shift+W
    await userEvent.keyboard("{Control>}{Shift>}w{/Shift}{/Control}");
    await vi.waitFor(() => {
      expect(screen.container.querySelectorAll("[data-pane-id]").length).toBe(1);
    });
  });

  it("materializes the route target when closing a populated pane leaves a single empty pane", async () => {
    using _panes = acquireCleanPaneLayout();
    const routeTarget = {
      kind: "server" as const,
      threadRef: scopeThreadRef("env-1" as EnvironmentId, "t1" as ThreadId),
    };
    await using screen = await render(
      <SidebarProvider>
        <PaneWorkspace routeTarget={routeTarget} />
      </SidebarProvider>,
      { router: "/" },
    );

    await vi.waitFor(() => {
      expect(selectActivePaneLeaf(usePaneStore.getState())?.target).toEqual(routeTarget);
    });

    // Split right -> pane 1 has t1, pane 2 (active) is empty.
    usePaneStore.getState().splitActivePane("horizontal");
    await vi.waitFor(() => {
      expect(screen.container.querySelectorAll("[data-pane-id]").length).toBe(2);
    });
    const [populatedPane] = collectPaneLeaves(usePaneStore.getState().root);
    // Close the populated pane so only the empty pane remains.
    usePaneStore.getState().closePane(populatedPane!.id);

    // PaneRouterSync must materialize routeTarget onto the surviving single pane so a
    // subsequent split preserves t1 instead of creating two empty panes.
    await vi.waitFor(() => {
      const state = usePaneStore.getState();
      expect(state.root.kind).toBe("leaf");
      expect(selectActivePaneLeaf(state)?.target).toEqual(routeTarget);
    });

    usePaneStore.getState().splitActivePane("horizontal");
    const leaves = collectPaneLeaves(usePaneStore.getState().root);
    expect(leaves).toHaveLength(2);
    expect(leaves[0]?.target).toEqual(routeTarget);
    expect(leaves[1]?.target).toBeNull();
  });
});
