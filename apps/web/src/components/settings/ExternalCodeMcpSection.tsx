import {
  type EnvironmentId,
  type ExternalCodeMcpProfile,
  type ProjectId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ShieldAlertIcon } from "lucide-react";

import { useProjects } from "../../state/entities";
import { Badge } from "../ui/badge";
import { Checkbox } from "../ui/checkbox";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

const PROFILE_OPTIONS: ReadonlyArray<ExternalCodeMcpProfile> = [
  "off",
  "readonly",
  "standard",
  "power",
];

export function ExternalCodeMcpSection({
  environmentId,
  canEdit,
  disabledReason,
}: {
  readonly environmentId: EnvironmentId;
  readonly canEdit: boolean;
  readonly disabledReason: string | undefined;
}) {
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const allProjects = useProjects();
  const projects = allProjects.filter((project) => project.environmentId === environmentId);

  const config = settings.externalCodeMcp;
  const allowedSet = new Set(config.allowedProjectIds);

  const profileLabels: Record<ExternalCodeMcpProfile, string> = {
    off: gt`Off`,
    readonly: gt`Read-only`,
    standard: gt`Standard (Recommended)`,
    power: gt`Power (Arbitrary commands)`,
  };

  const profileDescription: Record<ExternalCodeMcpProfile, string> = {
    off: gt`External MCP clients cannot access direct code tools.`,
    readonly: gt`External clients can inspect workspace snapshots, search, and read non-sensitive files.`,
    standard: gt`External clients can read, patch files with auto-rollback, and run allowlisted test/build commands.`,
    power: gt`External clients can read, patch files, and run arbitrary commands inside allowed projects.`,
  };

  const updateExternalCode = (
    patch: Partial<{
      readonly profile: ExternalCodeMcpProfile;
      readonly pauseWrites: boolean;
      readonly allowedProjectIds: ReadonlyArray<ProjectId>;
    }>,
  ) => {
    updateSettings({
      externalCodeMcp: {
        ...config,
        ...patch,
      },
    });
  };

  const toggleProject = (projectId: ProjectId) => {
    const next = allowedSet.has(projectId)
      ? config.allowedProjectIds.filter((id) => id !== projectId)
      : [...config.allowedProjectIds, projectId];
    updateExternalCode({ allowedProjectIds: next });
  };

  return (
    <SettingsSection
      id="external-code-mcp"
      title={gt`External Code MCP`}
      headerAction={
        config.pauseWrites ? (
          <Badge variant="warning" size="sm">
            <ShieldAlertIcon aria-hidden />
            {gt`Writes paused`}
          </Badge>
        ) : null
      }
    >
      <SettingsRow
        title={gt`Access profile`}
        description={disabledReason ?? profileDescription[config.profile]}
        control={
          <Select
            value={config.profile}
            disabled={!canEdit}
            onValueChange={(value) => {
              if (
                value === "off" ||
                value === "readonly" ||
                value === "standard" ||
                value === "power"
              ) {
                updateExternalCode({ profile: value });
              }
            }}
          >
            <SelectTrigger className="w-full sm:w-56">
              <SelectValue>{profileLabels[config.profile]}</SelectValue>
            </SelectTrigger>
            <SelectPopup alignItemWithTrigger={false}>
              {PROFILE_OPTIONS.map((option) => (
                <SelectItem key={option} value={option}>
                  {profileLabels[option]}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />

      <SettingsRow
        title={gt`Pause writes`}
        description={gt`Immediately block all file patches and command execution from external MCP clients without revoking sessions.`}
        control={
          <Switch
            checked={config.pauseWrites}
            disabled={!canEdit}
            aria-label={gt`Pause writes`}
            onCheckedChange={(checked) => updateExternalCode({ pauseWrites: checked })}
          />
        }
      />

      <SettingsRow
        title={gt`Allowed projects`}
        description={
          config.allowedProjectIds.length === 0
            ? gt`All registered projects in this environment are reachable. Select specific projects below to restrict access.`
            : gt`${config.allowedProjectIds.length} project(s) explicitly allowed for external MCP clients.`
        }
      >
        {projects.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {gt`No projects registered in this environment yet.`}
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {projects.map((project) => {
              const checked = allowedSet.has(project.id);
              return (
                <label
                  key={project.id}
                  className="flex cursor-pointer items-center gap-2.5 text-xs text-foreground"
                >
                  <Checkbox
                    checked={checked}
                    disabled={!canEdit}
                    onCheckedChange={() => toggleProject(project.id)}
                  />
                  <span className="truncate font-medium">{project.title}</span>
                  <span className="truncate text-muted-foreground">{project.workspaceRoot}</span>
                </label>
              );
            })}
          </div>
        )}
      </SettingsRow>
    </SettingsSection>
  );
}
