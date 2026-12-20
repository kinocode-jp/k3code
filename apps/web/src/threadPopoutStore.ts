import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { AssistantCitation, ScopedThreadRef } from "@t3tools/contracts";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { create } from "zustand";

import { isElectron } from "./env";
import { readAppliedThemeCss, subscribeThemeCss } from "./themeCss";
import { trackPenPresses } from "./lib/pressPointer";

import {
  destinationKey,
  readLayout,
  saveLayout,
  type Destination,
  type Placement,
  type ToolDestination,
} from "./popoutLayout";

interface WindowHost {
  readonly key: string;
  /** The window's name, which is how the desktop app finds it. */
  readonly name: string;
  readonly placement: Placement;
  readonly window: Window;
  /** Where React draws the chat. */
  readonly chat: HTMLElement;
  /** Where the chat's menus, popovers, tooltips and dialogs mount. */
  readonly popups: HTMLElement;
  /** The chat, which `openThreadPopout` loads before it lists the window. */
  readonly ChatView: typeof import("./components/ChatView").default;
  readonly stopMirroringStyles: () => void;
}

export interface ThreadPopout extends WindowHost {
  readonly threadRef: ScopedThreadRef;
}
export interface ToolPopout extends WindowHost {
  readonly destination: ToolDestination;
}
export type Popout = ThreadPopout | ToolPopout;
export function allPopouts(state = useThreadPopoutStore.getState()) {
  return [...state.popouts, ...state.tools];
}

/**
 * Threads shown in their own window. The window is an empty document this page draws into, so a
 * pop-out shares this page's connections, drafts and thread state instead of starting a client.
 *
 * Desktop only: a browser freezes the frames, timers and resize observers of a covered or
 * background page, which would freeze the pop-outs it draws. The desktop app keeps its page running.
 */
export const useThreadPopoutStore = create<{
  readonly popouts: ReadonlyArray<ThreadPopout>;
  readonly tools: ReadonlyArray<ToolPopout>;
  /**
   * The quote each pop-out last went to, by thread key. The main window keeps a quote in its URL;
   * a pop-out must leave that URL alone.
   */
  readonly citations: Readonly<Record<string, ThreadPopoutCitation>>;
  /** The pop-out the user last worked in, by thread key; null when that is the main window. */
  readonly workingKey: string | null;
}>(() => ({ popouts: [], tools: [], citations: {}, workingKey: null }));

export interface ThreadPopoutCitation {
  readonly citation: AssistantCitation;
  /** Changes on every click, so the same quote can be revealed again. */
  readonly activation: string;
}

export const threadPopoutsSupported = isElectron;

// `window.open` reuses a window that has the same name, and a closing window keeps its name for a
// moment. A fresh name for each pop-out always makes a new window.
let openedPopouts = 0;

function findThreadPopout(threadRef: ScopedThreadRef): ThreadPopout | undefined {
  const key = scopedThreadKey(threadRef);
  return useThreadPopoutStore.getState().popouts.find((popout) => popout.key === key);
}

export function useThreadPopout(threadRef: ScopedThreadRef | null): ThreadPopout | undefined {
  const key = threadRef === null ? null : scopedThreadKey(threadRef);
  return useThreadPopoutStore((state) => state.popouts.find((popout) => popout.key === key));
}

/**
 * The pop-out the user is working in, if it is not the main window. The app's dialogs and toasts
 * are hosted once, in the main window's tree; they draw in this window so the user sees them.
 */
export function useWorkingThreadPopout(): Popout | undefined {
  return useThreadPopoutStore((state) =>
    allPopouts(state).find((popout) => popout.key === state.workingKey),
  );
}

let watchingMainWindowFocus = false;
function watchMainWindowFocus(): void {
  if (watchingMainWindowFocus) return;
  watchingMainWindowFocus = true;
  window.addEventListener("focus", () => useThreadPopoutStore.setState({ workingKey: null }));
}

export function isThreadPoppedOut(threadRef: ScopedThreadRef): boolean {
  return findThreadPopout(threadRef) !== undefined;
}

/** The window that shows the thread by itself, if it has one. */
export function threadPopoutWindow(threadRef: ScopedThreadRef): Window | undefined {
  return findThreadPopout(threadRef)?.window;
}

/** Whether the user is looking at the thread in its own window. */
export function isThreadPopoutFocused(threadRef: ScopedThreadRef): boolean {
  return findThreadPopout(threadRef)?.window.document.hasFocus() ?? false;
}

/** Shows a quote of the thread in its own window. */
export function showThreadPopoutCitation(
  threadRef: ScopedThreadRef,
  citation: ThreadPopoutCitation,
): void {
  useThreadPopoutStore.setState((state) => ({
    citations: { ...state.citations, [scopedThreadKey(threadRef)]: citation },
  }));
}

/** The pop-out that has the keyboard, if one does. */
export function focusedThreadPopout(): Popout | undefined {
  return allPopouts().find((popout) => popout.window.document.hasFocus());
}

/**
 * The clipboard of the window the user is working in. A document can write to the clipboard only
 * while it has focus, and a click in a pop-out leaves this page's document without it.
 */
export function focusedClipboard(): Clipboard {
  return (focusedThreadPopout()?.window.navigator ?? navigator).clipboard;
}

/**
 * Raises the thread's window, and says whether it has one. A page cannot raise an Electron window
 * by itself.
 */
export function revealThreadPopout(threadRef: ScopedThreadRef): boolean {
  const popout = findThreadPopout(threadRef);
  if (popout) void window.desktopBridge?.revealThreadPopout(popout.name);
  return popout !== undefined;
}

interface WindowControlsOverlay extends EventTarget {
  readonly visible: boolean;
}

function windowControlsOverlayOf(view: Window | null): WindowControlsOverlay | undefined {
  const navigator: (Navigator & { windowControlsOverlay?: WindowControlsOverlay }) | undefined =
    view?.navigator;
  return navigator?.windowControlsOverlay;
}

/**
 * Copies this page's styles and root attributes into `child`, and keeps them current. The `wco`
 * class is the child's own: each window reports whether its native buttons cover its page.
 */
function mirrorDocumentStyles(child: Document): () => void {
  const copies = new Map<Node, Node>();
  const overlay = windowControlsOverlayOf(child.defaultView);
  const syncHead = () => {
    const sources = document.head.querySelectorAll('style, link[rel="stylesheet"]');
    const live = new Set<Node>(sources);
    for (const [source, copy] of copies) {
      if (live.has(source)) continue;
      copy.parentNode?.removeChild(copy);
      copies.delete(source);
    }
    for (const source of sources) {
      const previous = copies.get(source);
      if (previous?.textContent === source.textContent) continue;
      const copy = child.importNode(source, true);
      if (previous) previous.parentNode?.replaceChild(copy, previous);
      else child.head.appendChild(copy);
      copies.set(source, copy);
    }
  };
  const syncRoot = () => {
    const source = document.documentElement;
    for (const name of child.documentElement.getAttributeNames()) {
      if (!source.hasAttribute(name)) child.documentElement.removeAttribute(name);
    }
    for (const name of source.getAttributeNames()) {
      child.documentElement.setAttribute(name, source.getAttribute(name) ?? "");
    }
    child.documentElement.classList.toggle("wco", overlay?.visible === true);
  };
  syncHead();
  syncRoot();
  // A theme's own CSS is a constructed sheet, which only the document that made it can use.
  const view = child.defaultView;
  const themeCopy = view ? new view.CSSStyleSheet() : null;
  const syncThemeCss = () => themeCopy?.replaceSync(readAppliedThemeCss());
  if (themeCopy) child.adoptedStyleSheets = [themeCopy];
  syncThemeCss();
  const stopThemeCss = subscribeThemeCss(syncThemeCss);
  const headObserver = new MutationObserver(syncHead);
  headObserver.observe(document.head, { childList: true, subtree: true, characterData: true });
  const rootObserver = new MutationObserver(syncRoot);
  rootObserver.observe(document.documentElement, { attributes: true });
  overlay?.addEventListener("geometrychange", syncRoot);
  return () => {
    headObserver.disconnect();
    rootObserver.disconnect();
    overlay?.removeEventListener("geometrychange", syncRoot);
    stopThemeCss();
  };
}

/**
 * Marks the pop-out's body while macOS draws its window buttons over the page, which it does
 * except in full screen. A new pop-out starts windowed unless it opens from a full screen window;
 * then the desktop app sends its state once at creation. The root's attributes are this page's,
 * which `mirrorDocumentStyles` copies over.
 */
function trackWindowButtons(child: Document, name: string): () => void {
  if (!isMacPlatform(navigator.platform)) return () => {};
  child.body.toggleAttribute("data-popout-window-buttons", true);
  const onChange = window.desktopBridge?.onWindowFullscreenStateChange;
  if (typeof onChange !== "function") return () => {};
  return onChange((fullscreen) => {
    child.body.toggleAttribute("data-popout-window-buttons", !fullscreen);
    child.body.toggleAttribute("data-window-fullscreen", fullscreen);
  }, name);
}

/**
 * A node made by another window's document is not an instance of this page's `Element`, which
 * breaks `instanceof` checks across the app and its libraries. React, and libraries that portal
 * into a node of their own, make nodes with the document they draw in. The pop-out's document
 * makes them with this page's document instead, and adopts them when they are inserted.
 */
function makeNodesWithThisDocument(child: Document): void {
  Object.defineProperties(child, {
    createElement: { value: document.createElement.bind(document) },
    createElementNS: { value: document.createElementNS.bind(document) },
    createTextNode: { value: document.createTextNode.bind(document) },
    createComment: { value: document.createComment.bind(document) },
    createDocumentFragment: { value: document.createDocumentFragment.bind(document) },
  });
}

function createPopoutContainer(child: Document): HTMLElement {
  const container = document.createElement("div");
  child.body.appendChild(container);
  return container;
}

/**
 * The packaged app loads its styles from files. A chat drawn before they arrive is measured
 * unstyled, and the timeline keeps the widest width it has measured.
 */
function stylesLoaded(child: Document): Promise<unknown> {
  const pending = [
    ...child.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'),
  ].filter((link) => link.sheet === null);
  return Promise.all(
    pending.map(
      (link) =>
        new Promise((resolve) => {
          link.addEventListener("load", resolve, { once: true });
          link.addEventListener("error", resolve, { once: true });
        }),
    ),
  );
}

const opening = new Set<string>();
// One entry for each open that is still waiting. `closeAllThreadPopouts` calls them.
const cancelPendingOpens = new Set<() => void>();

/**
 * Opens the thread in its own window, or raises the one it already has. False when the window
 * could not be made; a request that another one overtakes is not a failure. `popOutThread`
 * reports a failure to the user.
 */
export function openThreadPopout(threadRef: ScopedThreadRef, project = false): Promise<boolean> {
  return openPopout({ kind: project ? "project" : "thread", threadRef });
}

function persistWindows() {
  if (threadPopoutsSupported && !leaving && !restoring)
    saveLayout(allPopouts().map((p) => p.placement));
}
let leaving = false;
let restoring = false;

function updatePlacement(name: string, update: Partial<Placement>) {
  const replace = <T extends Popout>(p: T) =>
    p.name !== name ? p : { ...p, placement: { ...p.placement, ...update } };
  useThreadPopoutStore.setState((state) => ({
    popouts: state.popouts.map(replace),
    tools: state.tools.map(replace),
  }));
  persistWindows();
}

export async function pinPopout(name: string, pinned: boolean) {
  const configure = window.desktopBridge?.configurePopout;
  if (!configure) return;
  await configure({ name, pinned });
  updatePlacement(name, { pinned });
}

export function switchPopoutThread(name: string, threadRef: ScopedThreadRef) {
  if (revealThreadPopout(threadRef)) return;
  const current = useThreadPopoutStore.getState().popouts.find((p) => p.name === name);
  if (!current || current.threadRef.environmentId !== threadRef.environmentId) return;
  const key = scopedThreadKey(threadRef);
  if (opening.has(key)) return;
  const destination: Destination = { kind: "project", threadRef };
  useThreadPopoutStore.setState((state) => {
    const { [current.key]: _removed, ...citations } = state.citations;
    return {
      citations,
      workingKey: state.workingKey === current.key ? key : state.workingKey,
      popouts: state.popouts.map((p) =>
        p.name === name ? { ...p, key, threadRef, placement: { ...p.placement, destination } } : p,
      ),
    };
  });
  persistWindows();
}

export function observePopouts() {
  const onLeave = () => {
    leaving = true;
  };
  window.addEventListener("pagehide", onLeave);
  const stop = window.desktopBridge?.onPopoutBounds?.((name, bounds) =>
    updatePlacement(name, { bounds }),
  );
  return () => {
    window.removeEventListener("pagehide", onLeave);
    stop?.();
  };
}

export async function restorePopouts() {
  if (restoring || allPopouts().length) return;
  restoring = true;
  try {
    await Promise.allSettled(
      readLayout()
        .slice(0, 24)
        .map((p) => openPopout(p.destination, { saved: p })),
    );
  } finally {
    restoring = false;
    persistWindows();
  }
}

export async function openPopout(
  destination: Destination,
  { saved, dropPoint }: { saved?: Placement; dropPoint?: { x: number; y: number } } = {},
): Promise<boolean> {
  const key = destinationKey(destination);
  const existing = allPopouts().find((p) => p.key === key);
  if (existing) {
    if (destination.kind === "project" && existing.placement.destination.kind === "thread")
      updatePlacement(existing.name, { destination });
    void window.desktopBridge?.revealThreadPopout(existing.name);
    return true;
  }
  const placement = saved ?? {
    destination,
    pinned: destination.kind === "attention",
    ...(destination.kind === "attention" || destination.kind === "activity"
      ? { bounds: { x: window.screenX + 24, y: window.screenY + 48, width: 420, height: 540 } }
      : {}),
  };
  // A second request for the same thread can arrive while the first one waits.
  if (opening.has(key)) return true;
  opening.add(key);
  let cancelled = false;
  // The window and its style mirror until the store lists them. An open that stops before then
  // closes both.
  let pending: { readonly window: Window; readonly stopMirroringStyles: () => void } | null = null;
  const cancel = () => {
    cancelled = true;
    pending?.window.close();
  };
  cancelPendingOpens.add(cancel);
  try {
    openedPopouts += 1;
    const name = `t3-thread-popout:${openedPopouts}`;
    await window.desktopBridge?.allowThreadPopout(name);
    if (cancelled) return true;
    const child = window.open("about:blank", name, "popup");
    if (child === null) return false;
    makeNodesWithThisDocument(child.document);
    trackPenPresses(child.document);
    const stopMirroringDocument = mirrorDocumentStyles(child.document);
    const stopTrackingWindowButtons = trackWindowButtons(child.document, name);
    const stopMirroringStyles = () => {
      stopMirroringDocument();
      stopTrackingWindowButtons();
    };
    pending = { window: child, stopMirroringStyles };
    // A window closed while it gets ready never reports its styles as loaded.
    const closed = new Promise<"closed">((resolve) => {
      child.addEventListener("pagehide", () => resolve("closed"), { once: true });
    });
    // The chat loads here, with the first pop-out, so pages without one do not download it. It
    // must not load under Suspense instead: React holds a suspended tree back for a moment before
    // it shows it, and the composer's editor is destroyed when its first render is not shown at
    // once.
    const ready = await Promise.race([
      Promise.all([import("./components/threadPopoutChat"), stylesLoaded(child.document)]),
      closed,
    ]);
    if (ready === "closed" || cancelled || child.closed) return true;
    // The chat's file icons point at a sprite, which they find only in their own document.
    ready[0].ensurePierreIconSprite(child.document);
    await window.desktopBridge?.configurePopout?.({
      name,
      pinned: placement.pinned,
      ...(dropPoint ? { dropPoint } : {}),
      ...(placement.bounds ? { bounds: placement.bounds } : {}),
    });
    if (cancelled || child.closed) return true;
    const host: WindowHost = {
      key,
      name,
      placement,
      window: child,
      chat: createPopoutContainer(child.document),
      popups: createPopoutContainer(child.document),
      ChatView: ready[0].ChatView,
      stopMirroringStyles,
    };
    // The user closing the window returns the thread to the main window.
    child.addEventListener("pagehide", () => closePopout(name));
    watchMainWindowFocus();
    child.addEventListener("focus", () =>
      useThreadPopoutStore.setState({
        workingKey: allPopouts().find((p) => p.name === name)?.key ?? null,
      }),
    );
    // A new window opens in front, but the user can leave it while the chat loads.
    useThreadPopoutStore.setState((state) => ({
      ...("threadRef" in destination && destination.kind !== "panel"
        ? { popouts: [...state.popouts, { ...host, threadRef: destination.threadRef }] }
        : { tools: [...state.tools, { ...host, destination }] }),
      workingKey: child.document.hasFocus() ? key : state.workingKey,
    }));
    pending = null;
    persistWindows();
    return true;
  } finally {
    // Also when the chat fails to load, which `popOutThread` reports.
    pending?.stopMirroringStyles();
    pending?.window.close();
    opening.delete(key);
    cancelPendingOpens.delete(cancel);
  }
}

/** Closes every pop-out. Nothing draws into them once the part of the app that does is gone. */
export function closeAllThreadPopouts(): void {
  for (const cancel of cancelPendingOpens) cancel();
  for (const popout of allPopouts()) closePopout(popout.name);
}

/** Closes the thread's window, which returns the thread to the main window. */
export function closeThreadPopout(threadRef: ScopedThreadRef): void {
  const popout = findThreadPopout(threadRef);
  if (popout) closePopout(popout.name);
}
export function closePopout(name: string) {
  const popout = allPopouts().find((p) => p.name === name);
  if (!popout) return;
  useThreadPopoutStore.setState((state) => {
    const { [popout.key]: _citation, ...citations } = state.citations;
    return {
      popouts: state.popouts.filter((entry) => entry !== popout),
      tools: state.tools.filter((entry) => entry !== popout),
      citations,
      workingKey: state.workingKey === popout.key ? null : state.workingKey,
    };
  });
  persistWindows();
  popout.stopMirroringStyles();
  popout.window.close();
}
