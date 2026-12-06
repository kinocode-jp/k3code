import type { ComputerUseRequestItem } from "@t3tools/client-runtime/computer-use-request";
import { EnvironmentId, NodeId, RunId, ThreadId, TurnItemId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { ComputerUseRequestCard } from "./ComputerUseRequestCard";

const ENV_ID = EnvironmentId.make("env-cu-test");
const NOW = DateTime.makeUnsafe("2026-12-06T12:00:00.000Z");

function makeItem(overrides: Partial<ComputerUseRequestItem> = {}): ComputerUseRequestItem {
  return {
    id: TurnItemId.make("turn-item:cu-1"),
    threadId: ThreadId.make("thread-cu-1"),
    runId: RunId.make("run-cu-1"),
    nodeId: NodeId.make("node-cu-1"),
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 1,
    status: "waiting",
    title: "Enable Desktop Automation",
    startedAt: NOW,
    completedAt: null,
    updatedAt: NOW,
    type: "computer_use_request",
    reason: "Click the Export button in Excel",
    needsDownload: true,
    computerUseStatus: "pending",
    ...overrides,
  };
}

it("renders the pending confirmation card with reason, download notice, and actions", async () => {
  await using screen = await render(
    <ComputerUseRequestCard environmentId={ENV_ID} item={makeItem()} visibility="local" />,
  );

  const region = screen.getByRole("region", { name: "Desktop automation" });
  await expect.element(region).toBeVisible();
  expect(region.element().textContent).toContain("Enable Desktop Automation?");
  expect(region.element().textContent).toContain("Click the Export button in Excel");
  expect(region.element().textContent).toContain("downloads the driver automatically");
  await expect.element(screen.getByRole("button", { name: "Enable" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Decline" })).toBeVisible();
});

it("collapses answered requests into a compact status row", async () => {
  await using _screen = await render(
    <ComputerUseRequestCard
      environmentId={ENV_ID}
      item={makeItem({ status: "completed", computerUseStatus: "enabled", completedAt: NOW })}
      visibility="local"
    />,
  );

  expect(document.body.textContent).toContain("Desktop automation");
  expect(document.body.textContent).toContain("Enabled");
  expect(document.querySelectorAll("button").length).toBe(0);
});
