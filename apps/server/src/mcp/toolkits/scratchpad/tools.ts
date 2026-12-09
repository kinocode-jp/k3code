import {
  OrchestratorMcpFailure,
  ScratchpadFailure,
  ScratchpadReadInput,
  ScratchpadReadResult,
  ScratchpadWriteInput,
  ScratchpadWriteResult,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as ScratchpadService from "../../ScratchpadService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ScratchpadService.ScratchpadService,
  ThreadManagementService.ThreadManagementService,
];

const ScratchpadToolFailure = Schema.Union([ScratchpadFailure, OrchestratorMcpFailure]);

const ScratchpadWriteTool = Tool.make("t3_scratchpad_write", {
  description:
    "Write or append a shared note to this thread family's scratchpad so parallel subagents and parent/child threads can coordinate without waking turns. Keyed by root thread lineage.",
  parameters: ScratchpadWriteInput,
  success: ScratchpadWriteResult,
  failure: ScratchpadToolFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Write shared scratchpad note")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const ScratchpadReadTool = Tool.make("t3_scratchpad_read", {
  description:
    "Read shared coordination notes written by parent or sibling subagents in this thread family's scratchpad. Filter by exact `key` or `prefix`, or omit both to list all entries.",
  parameters: ScratchpadReadInput,
  success: ScratchpadReadResult,
  failure: ScratchpadToolFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Read shared scratchpad notes")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const ScratchpadToolkit = Toolkit.make(ScratchpadWriteTool, ScratchpadReadTool);
