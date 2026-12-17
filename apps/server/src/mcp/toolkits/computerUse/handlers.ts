import * as Effect from "effect/Effect";

import * as ComputerUseRequests from "../../../computerUse/ComputerUseRequests.ts";
import * as ComputerUseService from "../../../computerUse/ComputerUseService.ts";
import * as SkydiveService from "../../../computerUse/SkydiveService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { ComputerUseCallToolkit, ComputerUseStandardToolkit } from "./tools.ts";

export const layerStandard = McpToolAccess.toLayer(ComputerUseStandardToolkit, {
  computer_use_status: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const computerUse = yield* ComputerUseService.ComputerUseService;
      return yield* computerUse.getMcpStatus(input);
    }),
  ),
  computer_use_request_enable: McpToolAccess.actsAsFullAccessCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const requests = yield* ComputerUseRequests.ComputerUseRequests;
      return yield* requests.requestEnable(scope, input);
    }),
  ),
  skydive_status: McpToolAccess.readsAsCaller(() =>
    Effect.gen(function* () {
      const skydive = yield* SkydiveService.SkydiveService;
      return yield* skydive.getState;
    }),
  ),
  skydive_launch: McpToolAccess.actsAsFullAccessCaller((input) =>
    Effect.gen(function* () {
      const skydive = yield* SkydiveService.SkydiveService;
      return yield* skydive.launch(input);
    }),
  ),
});

export const layerCall = McpToolAccess.toLayer(ComputerUseCallToolkit, {
  computer_use_call: McpToolAccess.actsAsFullAccessCaller((input) =>
    Effect.gen(function* () {
      const computerUse = yield* ComputerUseService.ComputerUseService;
      return yield* computerUse.callTool(input);
    }),
  ),
});
