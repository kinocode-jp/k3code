import * as Effect from "effect/Effect";

import * as ExternalCodeService from "../../../externalCode/ExternalCodeService.ts";
import * as ExternalMcpHubService from "../../../externalCode/ExternalMcpHubService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { ExternalCodeToolkit } from "./tools.ts";

const handlers = {
  ext_workspace_snapshot: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* ExternalCodeService.ExternalCodeService;
      return yield* service.workspaceSnapshot(scope, input);
    }),
  ),
  ext_files_read_batch: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* ExternalCodeService.ExternalCodeService;
      return yield* service.readBatch(scope, input);
    }),
  ),
  ext_files_search_batch: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* ExternalCodeService.ExternalCodeService;
      return yield* service.searchBatch(scope, input);
    }),
  ),
  ext_code_map: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* ExternalCodeService.ExternalCodeService;
      return yield* service.codeMap(scope, input);
    }),
  ),
  ext_code_find_symbol: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* ExternalCodeService.ExternalCodeService;
      return yield* service.findSymbol(scope, input);
    }),
  ),
  ext_code_find_references: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* ExternalCodeService.ExternalCodeService;
      return yield* service.findReferences(scope, input);
    }),
  ),
  ext_files_patch: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* ExternalCodeService.ExternalCodeService;
      return yield* service.patchFiles(scope, input);
    }),
  ),
  ext_run_command: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* ExternalCodeService.ExternalCodeService;
      return yield* service.runCommand(scope, input);
    }),
  ),
  ext_mcp_list_servers: McpToolAccess.reads(() =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const hub = yield* ExternalMcpHubService.ExternalMcpHubService;
      return yield* hub.listServers(scope);
    }),
  ),
  ext_mcp_search_tools: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const hub = yield* ExternalMcpHubService.ExternalMcpHubService;
      return yield* hub.searchTools(scope, input);
    }),
  ),
  ext_mcp_call_tool: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const hub = yield* ExternalMcpHubService.ExternalMcpHubService;
      return yield* hub.callTool(scope, input);
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof ExternalCodeToolkit.tools>;

export const layer = McpToolAccess.toLayer(ExternalCodeToolkit, handlers);
