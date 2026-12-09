import {
  CodeFindReferencesInput,
  CodeFindReferencesResult,
  CodeFindSymbolInput,
  CodeFindSymbolResult,
  CodeRepoMapInput,
  CodeRepoMapResult,
  CodeStructureFailure,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as CodeStructureService from "../../../workspace/CodeStructureService.ts";

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  CodeStructureService.CodeStructureService,
];

const CodeStructureToolFailure = Schema.Union([CodeStructureFailure, OrchestratorMcpFailure]);

const RepoMapTool = Tool.make("t3_code_repo_map", {
  description:
    "Summarize top-level exported/declared symbols per tracked source file in a thread's workspace or subpath.",
  parameters: CodeRepoMapInput,
  success: CodeRepoMapResult,
  failure: CodeStructureToolFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Generate workspace repo map")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const FindSymbolTool = Tool.make("t3_code_find_symbol", {
  description:
    "Find top-level or member declarations (functions, classes, types, interfaces, structs) matching `symbol` in the workspace.",
  parameters: CodeFindSymbolInput,
  success: CodeFindSymbolResult,
  failure: CodeStructureToolFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Find symbol declarations")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const FindReferencesTool = Tool.make("t3_code_find_references", {
  description:
    "Find whole-word references to `symbol` across tracked source files in the workspace.",
  parameters: CodeFindReferencesInput,
  success: CodeFindReferencesResult,
  failure: CodeStructureToolFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Find symbol references")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const CodeStructureToolkit = Toolkit.make(RepoMapTool, FindSymbolTool, FindReferencesTool);
