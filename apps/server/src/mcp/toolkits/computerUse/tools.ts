import {
  ComputerUseError,
  ComputerUseMcpCallInput,
  ComputerUseMcpCallResult,
  ComputerUseMcpRequestEnableInput,
  ComputerUseMcpRequestEnableResult,
  ComputerUseMcpStatusInput,
  ComputerUseMcpStatusResult,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as ComputerUseRequests from "../../../computerUse/ComputerUseRequests.ts";
import * as ComputerUseService from "../../../computerUse/ComputerUseService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const ComputerUseToolFailure = Schema.Union([ComputerUseError, OrchestratorMcpFailure]);

const ComputerUseStatusTool = Tool.make("computer_use_status", {
  description:
    "Check whether K3 Code's built-in Desktop Automation (`cua-driver`) is enabled, installed, and permitted, and list its background GUI tools. Pass `tool` to inspect one tool's full schema. If disabled, call `computer_use_request_enable`.",
  parameters: ComputerUseMcpStatusInput,
  success: ComputerUseMcpStatusResult,
  failure: ComputerUseToolFailure,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ComputerUseService.ComputerUseService,
  ],
})
  .annotate(Tool.Title, "Desktop automation status")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const ComputerUseRequestEnableTool = Tool.make("computer_use_request_enable", {
  description:
    "Show an inline confirmation card asking the user to enable Desktop Automation (auto-downloads `cua-driver` on first use). Call whenever a task needs desktop app control and `computer_use_status` reports it is off. Returns immediately; end your turn and K3 Code wakes this thread after the user answers.",
  parameters: ComputerUseMcpRequestEnableInput,
  success: ComputerUseMcpRequestEnableResult,
  failure: ComputerUseToolFailure,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ComputerUseRequests.ComputerUseRequests,
  ],
})
  .annotate(Tool.Title, "Request desktop automation")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const ComputerUseCallTool = Tool.make("computer_use_call", {
  description:
    "Call a `cua-driver` background desktop automation tool (`list_windows`, `get_window_state`, `run_steps`, `get_desktop_state`, etc.) managed by K3 Code. Inspect tool names and schemas with `computer_use_status`. If disabled, call `computer_use_request_enable` first.",
  parameters: ComputerUseMcpCallInput,
  success: ComputerUseMcpCallResult,
  failure: ComputerUseToolFailure,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ComputerUseService.ComputerUseService,
  ],
})
  .annotate(Tool.Title, "Run desktop automation tool")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const ComputerUseStandardToolkit = Toolkit.make(
  ComputerUseStatusTool,
  ComputerUseRequestEnableTool,
);

export const ComputerUseCallToolkit = Toolkit.make(ComputerUseCallTool);
