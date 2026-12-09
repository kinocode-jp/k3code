import * as Effect from "effect/Effect";

import * as CodeStructureService from "../../../workspace/CodeStructureService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { CodeStructureToolkit } from "./tools.ts";

const handlers = {
  t3_code_repo_map: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* CodeStructureService.CodeStructureService;
      return yield* service.repoMap(scope, input);
    }),
  ),
  t3_code_find_symbol: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* CodeStructureService.CodeStructureService;
      return yield* service.findSymbol(scope, input);
    }),
  ),
  t3_code_find_references: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* CodeStructureService.CodeStructureService;
      return yield* service.findReferences(scope, input);
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof CodeStructureToolkit.tools>;

export const layer = McpToolAccess.toLayer(CodeStructureToolkit, handlers);
