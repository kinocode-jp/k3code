import { WS_METHODS } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export function createComputerUseEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const scheduler = createAtomCommandScheduler();
  const concurrency = {
    mode: "serial" as const,
    key: ({ environmentId }: { environmentId: string }) => environmentId,
  };
  return {
    state: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:computer-use:state",
      tag: WS_METHODS.subscribeComputerUseState,
    }),
    setEnabled: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:computer-use:set-enabled",
      tag: WS_METHODS.computerUseSetEnabled,
      scheduler,
      concurrency,
    }),
    uninstall: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:computer-use:uninstall",
      tag: WS_METHODS.computerUseUninstall,
      scheduler,
      concurrency,
    }),
    diagnose: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:computer-use:diagnose",
      tag: WS_METHODS.computerUseDiagnose,
      scheduler,
      concurrency,
    }),
    answerRequest: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:computer-use:answer-request",
      tag: WS_METHODS.computerUseAnswerRequest,
    }),
    skydiveState: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:skydive:state",
      tag: WS_METHODS.skydiveGetState,
      staleTimeMs: 5 * 60_000,
    }),
    launchSkydive: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:skydive:launch",
      tag: WS_METHODS.skydiveLaunch,
      scheduler,
      concurrency,
    }),
  };
}
