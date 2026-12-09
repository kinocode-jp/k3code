import * as Effect from "effect/Effect";

import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as ScratchpadService from "../../ScratchpadService.ts";
import { ScratchpadToolkit } from "./tools.ts";

const handlers = {
  t3_scratchpad_write: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* ScratchpadService.ScratchpadService;
      return yield* service.write(scope, input);
    }),
  ),
  t3_scratchpad_read: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* ScratchpadService.ScratchpadService;
      return yield* service.read(scope, input);
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof ScratchpadToolkit.tools>;

export const layer = McpToolAccess.toLayer(ScratchpadToolkit, handlers);
