import {
  buildProjectGroups,
  derivePhysicalProjectKey,
} from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentId } from "@t3tools/contracts";
import { getClientSettings } from "../../hooks/useSettings";
import { readProjects } from "../../state/entities";
export function projectActionScope(machine: EnvironmentId, projectId: string) {
  const projects = readProjects();
  const project = projects.find((p) => p.id === projectId && p.environmentId === machine);
  if (!project) return;
  const checkout = derivePhysicalProjectKey(project);
  const group = buildProjectGroups({ projects, settings: getClientSettings() }).find((g) =>
    g.members.some((m) => m.physicalProjectKey === checkout),
  );
  return group ? { machine, project: group.key, checkout } : undefined;
}
