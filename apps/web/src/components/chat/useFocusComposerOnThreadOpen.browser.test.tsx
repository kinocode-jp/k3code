import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { StrictMode, useRef, useState } from "react";
import { expect, it, vi } from "vite-plus/test";

import { act, fakeTimers, render } from "../../../test/render";
import { useFocusComposerOnThreadOpen } from "./useFocusComposerOnThreadOpen";

function ThreadProbe(props: { threadId: string; enabled?: boolean; hidden?: boolean }) {
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  useFocusComposerOnThreadOpen(
    scopeThreadRef(EnvironmentId.make("rename"), ThreadId.make(props.threadId)),
    root,
    props.enabled ?? true,
    false,
    () => composerRef.current?.focus(),
    props.hidden ?? false,
  );
  return (
    <div ref={setRoot}>
      <div data-sidebar-row="thread:beta">
        <input aria-label="Thread title" />
      </div>
      <button type="button">Pane action</button>
      <textarea aria-label="Message" ref={composerRef} />
    </div>
  );
}

// regression: #27195 double-clicking another thread's row lost its rename field to the composer
it("keeps the sidebar rename input when a double-click opens another thread", async () => {
  // Focus lands immediately on mount and must not steal a rename input on the next frame either.
  using _frames = fakeTimers();
  await using screen = await render(<ThreadProbe threadId="alpha" />, {
    // A bare hook probe; nothing here navigates.
    router: false,
  });
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Message" }).element());

  const renameInput = screen.getByRole("textbox", { name: "Thread title" });
  renameInput.element().focus();
  await screen.rerender(<ThreadProbe threadId="beta" />);
  await act(() => vi.advanceTimersToNextFrame());
  await expect.element(renameInput).toHaveFocus();
});

it("does not steal focus when an already-mounted inactive pane becomes enabled", async () => {
  using _frames = fakeTimers();
  await using screen = await render(<ThreadProbe threadId="alpha" enabled={false} />, {
    router: false,
  });
  await act(() => vi.advanceTimersToNextFrame());
  const button = screen.getByRole("button", { name: "Pane action" });
  button.element().focus();
  await expect.element(button).toHaveFocus();

  await screen.rerender(<ThreadProbe threadId="alpha" enabled />);
  await act(() => vi.advanceTimersToNextFrame());
  await expect.element(button).toHaveFocus();
});

it("focuses the composer on initial mount under React.StrictMode", async () => {
  using _frames = fakeTimers();
  await using screen = await render(
    <StrictMode>
      <ThreadProbe threadId="alpha" />
    </StrictMode>,
    { router: false },
  );
  await act(() => vi.advanceTimersToNextFrame());
  await expect.element(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();
});

it("restores composer focus when returning from a hidden modal overlay", async () => {
  using _frames = fakeTimers();
  await using screen = await render(<ThreadProbe threadId="alpha" enabled />, {
    router: false,
  });
  await act(() => vi.advanceTimersToNextFrame());
  await expect.element(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();

  const button = screen.getByRole("button", { name: "Pane action" });
  button.element().focus();
  await screen.rerender(<ThreadProbe threadId="alpha" enabled={false} hidden />);
  await act(() => vi.advanceTimersToNextFrame());

  await screen.rerender(<ThreadProbe threadId="alpha" enabled hidden={false} />);
  await act(() => vi.advanceTimersToNextFrame());
  await expect.element(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();
});
