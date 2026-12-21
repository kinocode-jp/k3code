import {
  type EnvironmentId,
  AuthAccessWriteScope,
  AuthOrchestrationOperateScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  isManagedSettingPath,
  type ExternalCodeMcpProfile,
  type McpServerName,
  type ProjectId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ShieldAlertIcon } from "lucide-react";

import { useProjects } from "../../state/entities";
import { Badge } from "../ui/badge";
import { Checkbox } from "../ui/checkbox";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { useSearchableSetting } from "./settingsSearch";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useAtomValue } from "@effect/atom-react";
import { useManagedPolicy } from "../../state/managedPolicy";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSettingsScope } from "./SettingsScopeContext";

const PROFILE_OPTIONS: ReadonlyArray<ExternalCodeMcpProfile> = [
  "off",
  "readonly",
  "standard",
  "power",
];

export function ExternalCodeMcpSection({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const { scope } = useSettingsScope();
  const policy = useManagedPolicy(environmentId);
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const access = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings);
  const allProjects = useProjects();
  if (settings === null) return null;
  const lockedReason =
    policy && isManagedSettingPath(policy, "externalCodeMcp")
      ? gt`Managed by ${{ organization: policy.organization }}.`
      : undefined;
  const effectiveDisabledReason =
    lockedReason ??
    (scope.kind === "project" || scope.kind === "checkout"
      ? gt`These servers apply to the whole environment. Select All projects to change them.`
      : !canManage || !canWrite || !access || !operate
        ? gt`This connection lacks permission to change settings on the selected environment.`
        : undefined);
  const effectiveCanEdit = effectiveDisabledReason === undefined;
  const projects = allProjects.filter((project) => project.environmentId === environmentId);

  const config = settings.externalCodeMcp;
  const allowedSet = new Set(config.allowedProjectIds);
  const allowedMcpSet = new Set<string>(config.allowedMcpServers);
  const stdioMcpServers = Object.entries(settings.mcpServers)
    .filter(([, server]) => server.enabled && server.transport.type === "stdio")
    .map(([name, server]) => ({
      name: name as McpServerName,
      command:
        server.transport.type === "stdio"
          ? [server.transport.command, ...server.transport.args].join(" ")
          : "",
    }))
    .toSorted((a, b) => a.name.localeCompare(b.name));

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
      readonly mcpHubEnabled: boolean;
      readonly allowedMcpServers: ReadonlyArray<McpServerName>;
    }>,
  ) => {
    if (effectiveCanEdit)
      void updateSettings({
        environmentId,
        input: { patch: { externalCodeMcp: { ...config, ...patch } } },
      });
  };

  const toggleProject = (projectId: ProjectId) => {
    const next = allowedSet.has(projectId)
      ? config.allowedProjectIds.filter((id) => id !== projectId)
      : [...config.allowedProjectIds, projectId];
    updateExternalCode({ allowedProjectIds: next });
  };

  const toggleMcpServer = (serverName: McpServerName) => {
    const next = allowedMcpSet.has(serverName)
      ? config.allowedMcpServers.filter((name) => name !== serverName)
      : [...config.allowedMcpServers, serverName];
    updateExternalCode({ allowedMcpServers: next });
  };

  return (
    <SettingsSection
      {...searchableSetting("external-code-mcp")}
      title={gt`External Code MCP`}
      headerAction={
        lockedReason ? (
          <Badge variant="outline" size="sm">
            {lockedReason}
          </Badge>
        ) : config.pauseWrites ? (
          <Badge variant="warning" size="sm">
            <ShieldAlertIcon aria-hidden />
            {gt`Writes paused`}
          </Badge>
        ) : null
      }
    >
      <SettingsRow
        title={gt`Access profile`}
        description={effectiveDisabledReason ?? profileDescription[config.profile]}
        control={
          <Select
            value={config.profile}
            disabled={!effectiveCanEdit}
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
            disabled={!effectiveCanEdit}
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
          <p className="mt-3 pb-2.5 text-xs text-muted-foreground">
            {gt`No projects registered in this environment yet.`}
          </p>
        ) : (
          <div className="mt-3 flex flex-col gap-2 pb-2.5">
            {projects.map((project) => {
              const checked = allowedSet.has(project.id);
              return (
                <label
                  key={project.id}
                  className="flex cursor-pointer items-center gap-2.5 text-xs text-foreground"
                >
                  <Checkbox
                    checked={checked}
                    disabled={!effectiveCanEdit}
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
      <SettingsRow
        title={gt`Local stdio MCP Hub`}
        description={gt`Expose selected local stdio MCP servers to external clients in catalog mode (search & call) without flooding the tool list.`}
        control={
          <Switch
            checked={config.mcpHubEnabled}
            disabled={!effectiveCanEdit}
            aria-label={gt`Local stdio MCP Hub`}
            onCheckedChange={(checked) => updateExternalCode({ mcpHubEnabled: checked })}
          />
        }
      />

      {config.mcpHubEnabled ? (
        <SettingsRow
          title={gt`Allowed local stdio MCP servers`}
          description={
            config.allowedMcpServers.length === 0
              ? gt`No local stdio MCP servers are allowed yet. Select servers below to expose them in catalog mode.`
              : gt`${config.allowedMcpServers.length} local stdio MCP server(s) exposed to external clients.`
          }
        >
          {stdioMcpServers.length === 0 ? (
            <p className="mt-3 pb-2.5 text-xs text-muted-foreground">
              {gt`No enabled local stdio MCP servers configured above.`}
            </p>
          ) : (
            <div className="mt-3 flex flex-col gap-2 pb-2.5">
              {stdioMcpServers.map((server) => {
                const checked = allowedMcpSet.has(server.name);
                return (
                  <label
                    key={server.name}
                    className="flex cursor-pointer items-center gap-2.5 text-xs text-foreground"
                  >
                    <Checkbox
                      checked={checked}
                      disabled={!effectiveCanEdit}
                      onCheckedChange={() => toggleMcpServer(server.name)}
                    />
                    <span className="truncate font-medium">{server.name}</span>
                    <span className="truncate text-muted-foreground">{server.command}</span>
                  </label>
                );
              })}
            </div>
          )}
        </SettingsRow>
      ) : null}
    </SettingsSection>
  );
}
