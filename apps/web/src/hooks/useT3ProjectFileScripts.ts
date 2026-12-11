import {
  K3_PROJECT_FILE_NAME,
  T3_PROJECT_FILE_NAME,
  type EnvironmentId,
  type T3ProjectFile,
  type T3ProjectFileScript,
} from "@t3tools/contracts";
import { parseT3ProjectFile } from "@t3tools/shared/t3ProjectFile";

import { useProjectFileQuery } from "~/components/files/projectFilesQueryState";

const NO_SCRIPTS: ReadonlyArray<T3ProjectFileScript> = [];

export interface T3ProjectFileState {
  status: "loading" | "missing" | "invalid" | "valid";
  file: T3ProjectFile | null;
  scripts: ReadonlyArray<T3ProjectFileScript>;
  refresh: () => void;
}

export function useT3ProjectFileState(
  environmentId: EnvironmentId,
  cwd: string | null,
): T3ProjectFileState {
  const k3Query = useProjectFileQuery(environmentId, cwd ?? "", K3_PROJECT_FILE_NAME, cwd !== null);
  const k3HasFile =
    k3Query.data !== null && k3Query.data !== undefined && k3Query.data.exists !== false;
  const t3Query = useProjectFileQuery(
    environmentId,
    cwd ?? "",
    T3_PROJECT_FILE_NAME,
    cwd !== null && !k3Query.isPending && !k3HasFile,
  );
  const activeQuery = k3HasFile ? k3Query : t3Query;
  const contents =
    activeQuery.data && activeQuery.data.exists !== false && !activeQuery.data.truncated
      ? activeQuery.data.contents
      : null;
  const isPending = k3Query.isPending || (!k3HasFile && t3Query.isPending);
  const refresh = () => {
    k3Query.refresh();
    t3Query.refresh();
  };
  if (contents === null) {
    return {
      status: isPending ? "loading" : "missing",
      file: null,
      scripts: NO_SCRIPTS,
      refresh,
    } as const;
  }
  const file = parseT3ProjectFile(contents);
  if (file === null) {
    return { status: "invalid", file: null, scripts: NO_SCRIPTS, refresh } as const;
  }
  return { status: "valid", file, scripts: file.scripts ?? NO_SCRIPTS, refresh } as const;
}
