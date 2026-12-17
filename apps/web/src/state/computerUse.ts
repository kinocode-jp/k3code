import { createComputerUseEnvironmentAtoms } from "@t3tools/client-runtime/state/computerUse";
import {
  DEFAULT_COMPUTER_USE_STATE,
  DEFAULT_SKYDIVE_STATE,
  type ComputerUseState,
  type EnvironmentId,
  type SkydiveState,
} from "@t3tools/contracts";
import { useMessages } from "gt-react";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironmentQuery } from "./query";

export const computerUseEnvironment = createComputerUseEnvironmentAtoms(connectionAtomRuntime);

export function useComputerUseState(environmentId: EnvironmentId | null): {
  readonly state: ComputerUseState;
  readonly loaded: boolean;
  readonly error: string | null;
  readonly refresh: () => void;
} {
  const resolve = useMessages();
  const query = useEnvironmentQuery(
    environmentId === null ? null : computerUseEnvironment.state({ environmentId, input: {} }),
    resolve,
  );
  return {
    state: query.data ?? DEFAULT_COMPUTER_USE_STATE,
    loaded: query.data !== null,
    error: query.error,
    refresh: query.refresh,
  };
}

export function useSkydiveState(environmentId: EnvironmentId | null): {
  readonly state: SkydiveState;
  readonly loaded: boolean;
  readonly error: string | null;
  readonly refresh: () => void;
} {
  const resolve = useMessages();
  const query = useEnvironmentQuery(
    environmentId === null
      ? null
      : computerUseEnvironment.skydiveState({ environmentId, input: {} }),
    resolve,
  );
  return {
    state: query.data ?? DEFAULT_SKYDIVE_STATE,
    loaded: query.data !== null,
    error: query.error,
    refresh: query.refresh,
  };
}
