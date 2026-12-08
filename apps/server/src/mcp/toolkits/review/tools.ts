import {
  CodeReviewError,
  OrchestratorMcpEnvironmentTarget,
  OrchestratorMcpFailure,
  RunCodeReviewInput,
  RunCodeReviewResult,
  ThreadId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as CodeReviewService from "../../../review/CodeReviewService.ts";

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  CodeReviewService.CodeReviewService,
  ThreadManagementService.ThreadManagementService,
  ProjectService.ProjectService,
];

const CodeReviewToolFailure = Schema.Union([CodeReviewError, OrchestratorMcpFailure]);

const CodeReviewTool = Tool.make("t3_code_review", {
  description:
    "Run two-stage adversarial code review on the current thread's working tree or branch range diff and return verified findings only.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    threadId: Schema.optional(ThreadId),
    mode: RunCodeReviewInput.fields.mode,
    baseRef: RunCodeReviewInput.fields.baseRef,
    headRef: RunCodeReviewInput.fields.headRef,
    verify: RunCodeReviewInput.fields.verify,
  }),
  success: RunCodeReviewResult,
  failure: CodeReviewToolFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Run two-stage code review")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const ReviewToolkit = Toolkit.make(CodeReviewTool);
