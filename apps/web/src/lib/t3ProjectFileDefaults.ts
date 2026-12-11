import {
  K3_PROJECT_FILE_NAME,
  T3_PROJECT_FILE_NAME,
  type EnvironmentId,
  type ProjectReadFileResult,
  type T3ProjectFile,
} from "@t3tools/contracts";
import { parseT3ProjectFile } from "@t3tools/shared/t3ProjectFile";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";

import {
  getProjectFileQueryAtom,
  resolveProjectFileQueryData,
} from "~/components/files/projectFilesQueryState";
import { appAtomRegistry } from "~/rpc/atomRegistry";

function toProjectFile(
  environmentId: EnvironmentId,
  workspaceRoot: string,
  fileName: string,
  result: ProjectReadFileResult | null,
): { readonly exists: boolean; readonly file: T3ProjectFile | null } {
  const data = resolveProjectFileQueryData(environmentId, workspaceRoot, fileName, result);
  if (data === null || data.exists === false) return { exists: false, file: null };
  if (data.truncated) return { exists: true, file: null };
  return { exists: true, file: parseT3ProjectFile(data.contents) };
}

// Matches the destination read bound used when a draft changes project or machine.
const REFRESH_WAIT_MS = 5_000;

async function readSingleProjectFile(
  environmentId: EnvironmentId,
  workspaceRoot: string,
  fileName: string,
  signal?: AbortSignal,
): Promise<{ readonly exists: boolean; readonly file: T3ProjectFile | null }> {
  const query = getProjectFileQueryAtom(environmentId, workspaceRoot, fileName);
  // A refresh that fails, or stalls on a reconnecting host, keeps the last file read.
  const lastRead = Option.getOrNull(AsyncResult.value(appAtomRegistry.get(query)));
  const refreshWait = AbortSignal.timeout(REFRESH_WAIT_MS);
  const result = await executeAtomQuery(appAtomRegistry, query, {
    reportDefect: false,
    reportFailure: false,
    signal:
      lastRead === null ? signal : AbortSignal.any(signal ? [signal, refreshWait] : [refreshWait]),
  });
  return toProjectFile(
    environmentId,
    workspaceRoot,
    fileName,
    result._tag === "Success" ? result.value : lastRead,
  );
}

export async function readT3ProjectFile(
  environmentId: EnvironmentId,
  workspaceRoot: string,
  signal?: AbortSignal,
): Promise<T3ProjectFile | null> {
  const k3 = await readSingleProjectFile(
    environmentId,
    workspaceRoot,
    K3_PROJECT_FILE_NAME,
    signal,
  );
  if (k3.exists) return k3.file;
  const t3 = await readSingleProjectFile(
    environmentId,
    workspaceRoot,
    T3_PROJECT_FILE_NAME,
    signal,
  );
  return t3.file;
}

/** The project's settled k3.json (or legacy t3.json), or `undefined` while loading. */
export function peekT3ProjectFile(
  environmentId: EnvironmentId,
  workspaceRoot: string,
): T3ProjectFile | null | undefined {
  const k3Result = appAtomRegistry.get(
    getProjectFileQueryAtom(environmentId, workspaceRoot, K3_PROJECT_FILE_NAME),
  );
  if (AsyncResult.isSuccess(k3Result) && !k3Result.waiting) {
    const k3 = toProjectFile(environmentId, workspaceRoot, K3_PROJECT_FILE_NAME, k3Result.value);
    if (k3.exists) return k3.file;
  }
  const t3Result = appAtomRegistry.get(
    getProjectFileQueryAtom(environmentId, workspaceRoot, T3_PROJECT_FILE_NAME),
  );
  if (AsyncResult.isSuccess(t3Result) && !t3Result.waiting) {
    return toProjectFile(environmentId, workspaceRoot, T3_PROJECT_FILE_NAME, t3Result.value).file;
  }
  return undefined;
}
