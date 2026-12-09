import { scopedProjectKey } from "@t3tools/client-runtime/environment";
import * as HomeProjectScopes from "@t3tools/client-runtime/state/home-project-scopes";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, SidebarProjectGroupingMode } from "@t3tools/contracts";

import { m, type MessageResolver } from "../../i18n/messages";

export {
  findHomeProjectScope,
  homeProjectIconFallbacksByKey,
  resolveHomeProjectFilterScope,
  sortHomeProjectScopes,
  type HomeProjectScope,
  type HomeProjectSortOrder,
} from "@t3tools/client-runtime/state/home-project-scopes";

export function buildHomeProjectScopes(
  input: {
    readonly projects: ReadonlyArray<EnvironmentProject>;
    readonly environmentId: EnvironmentId | null;
    readonly projectGroupingMode: SidebarProjectGroupingMode;
    readonly excludedProjectKeys?: ReadonlySet<string>;
  },
  resolve: MessageResolver = m,
): ReadonlyArray<HomeProjectScopes.HomeProjectScope> {
  const projects = input.excludedProjectKeys?.size
    ? input.projects.filter(
        (project) =>
          !input.excludedProjectKeys?.has(
            scopedProjectKey({ environmentId: project.environmentId, projectId: project.id }),
          ),
      )
    : input.projects;
  return HomeProjectScopes.buildHomeProjectScopes({ ...input, projects }, resolve);
}
