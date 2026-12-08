import {
  type EnvironmentId,
  type ExternalCodeMcpProfile,
  type McpServerName,
  type ProjectId,
  type ServerSettings,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { msg, useGT, useMessages, type Msg } from "gt-react-native";
import { View } from "react-native";

import { ListChoiceRow as SettingsChoiceRow } from "../../../components/ui/ListChoiceRow";
import { useProjects } from "../../../state/entities";
import { SettingsRow } from "./SettingsRow";
import { SettingsSection } from "./SettingsSection";
import { SettingsSwitchRow } from "./SettingsSwitchRow";

const PROFILE_CHOICES: ReadonlyArray<{
  readonly profile: ExternalCodeMcpProfile;
  readonly label: string | Msg;
  readonly description: string | Msg;
}> = [
  {
    profile: "off",
    label: msg("Off"),
    description: msg("External MCP clients cannot access direct code tools."),
  },
  {
    profile: "readonly",
    label: msg("Read-only"),
    description: msg(
      "External clients can inspect workspace snapshots, search, and read non-sensitive files.",
    ),
  },
  {
    profile: "standard",
    label: msg("Standard (Recommended)"),
    description: msg(
      "External clients can read, patch files with auto-rollback, and run allowlisted test/build commands.",
    ),
  },
  {
    profile: "power",
    label: msg("Power (Arbitrary commands)"),
    description: msg(
      "External clients can read, patch files, and run arbitrary commands inside allowed projects.",
    ),
  },
];

export function ExternalCodeMcpMobileSection(props: {
  readonly environmentId: EnvironmentId | null;
  readonly settings: ServerSettings | null;
  readonly disabled: boolean;
  readonly footer?: string | undefined;
  readonly onChange: (patch: ServerSettingsPatch) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const allProjects = useProjects();

  if (props.environmentId === null || props.settings === null) {
    return (
      <SettingsSection title={gt`External Code MCP`} footer={props.footer}>
        <SettingsRow
          icon="server.rack"
          label={gt`External Code MCP`}
          value={gt`Select a single environment to configure External Code MCP.`}
          valuePosition="below"
        />
      </SettingsSection>
    );
  }

  const config = props.settings.externalCodeMcp;
  const projects = allProjects
    .filter((project) => project.environmentId === props.environmentId)
    .sort((a, b) => a.title.localeCompare(b.title));
  const allowedProjectSet = new Set<ProjectId>(config.allowedProjectIds);

  const stdioMcpServers = Object.entries(props.settings.mcpServers)
    .filter(([, server]) => server.enabled && server.transport.type === "stdio")
    .map(([name, server]) => ({
      name: name as McpServerName,
      command:
        server.transport.type === "stdio"
          ? [server.transport.command, ...server.transport.args].join(" ")
          : "",
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const allowedMcpSet = new Set<string>(config.allowedMcpServers);

  const updateExternalCode = (
    patch: Partial<{
      readonly profile: ExternalCodeMcpProfile;
      readonly pauseWrites: boolean;
      readonly allowedProjectIds: ReadonlyArray<ProjectId>;
      readonly mcpHubEnabled: boolean;
      readonly allowedMcpServers: ReadonlyArray<McpServerName>;
    }>,
  ) => {
    props.onChange({
      externalCodeMcp: {
        ...config,
        ...patch,
      },
    });
  };

  const toggleProject = (projectId: ProjectId, checked: boolean) => {
    const next = checked
      ? allowedProjectSet.has(projectId)
        ? config.allowedProjectIds
        : [...config.allowedProjectIds, projectId]
      : config.allowedProjectIds.filter((id) => id !== projectId);
    updateExternalCode({ allowedProjectIds: next });
  };

  const toggleMcpServer = (serverName: McpServerName, checked: boolean) => {
    const next = checked
      ? allowedMcpSet.has(serverName)
        ? config.allowedMcpServers
        : [...config.allowedMcpServers, serverName]
      : config.allowedMcpServers.filter((name) => name !== serverName);
    updateExternalCode({ allowedMcpServers: next });
  };

  return (
    <>
      <SettingsSection title={gt`External Code MCP`} footer={props.footer}>
        {PROFILE_CHOICES.map((choice, index) => (
          <SettingsChoiceRow
            key={choice.profile}
            label={m(choice.label)}
            description={m(choice.description)}
            selected={config.profile === choice.profile}
            separated={index > 0}
            disabled={props.disabled}
            onPress={() => updateExternalCode({ profile: choice.profile })}
          />
        ))}
        <View className="border-t border-border-subtle">
          <SettingsSwitchRow
            icon="bolt.circle"
            label={config.pauseWrites ? gt`Pause writes (Paused)` : gt`Pause writes`}
            subtitle={gt`Immediately block all file patches and command execution from external MCP clients without revoking sessions.`}
            value={config.pauseWrites}
            disabled={props.disabled}
            onValueChange={(checked) => updateExternalCode({ pauseWrites: checked })}
          />
        </View>
        <View className="border-t border-border-subtle">
          <SettingsSwitchRow
            icon="server.rack"
            label={gt`Local stdio MCP Hub`}
            subtitle={gt`Expose selected local stdio MCP servers to external clients in catalog mode (search & call) without flooding the tool list.`}
            value={config.mcpHubEnabled}
            disabled={props.disabled}
            onValueChange={(checked) => updateExternalCode({ mcpHubEnabled: checked })}
          />
        </View>
      </SettingsSection>

      <SettingsSection
        title={gt`External Code MCP projects`}
        footer={
          config.allowedProjectIds.length === 0
            ? gt`All registered projects in this environment are reachable. Enable specific projects above to restrict access.`
            : gt`${config.allowedProjectIds.length} project(s) explicitly allowed for external MCP clients.`
        }
      >
        {projects.length === 0 ? (
          <SettingsRow
            icon="folder"
            label={gt`No projects registered`}
            value={gt`No projects registered in this environment yet.`}
            valuePosition="below"
          />
        ) : (
          projects.map((project, index) => (
            <View
              key={project.id}
              className={index > 0 ? "border-t border-border-subtle" : undefined}
            >
              <SettingsSwitchRow
                icon="folder"
                label={project.title}
                subtitle={project.workspaceRoot}
                value={allowedProjectSet.has(project.id)}
                disabled={props.disabled}
                onValueChange={(checked) => toggleProject(project.id, checked)}
              />
            </View>
          ))
        )}
      </SettingsSection>

      {config.mcpHubEnabled ? (
        <SettingsSection
          title={gt`Allowed local stdio MCP servers`}
          footer={
            config.allowedMcpServers.length === 0
              ? gt`No local stdio MCP servers are allowed yet. Enable servers above to expose them in catalog mode.`
              : gt`${config.allowedMcpServers.length} local stdio MCP server(s) exposed to external clients.`
          }
        >
          {stdioMcpServers.length === 0 ? (
            <SettingsRow
              icon="server.rack"
              label={gt`No stdio MCP servers`}
              value={gt`No enabled local stdio MCP servers configured on this environment.`}
              valuePosition="below"
            />
          ) : (
            stdioMcpServers.map((server, index) => (
              <View
                key={server.name}
                className={index > 0 ? "border-t border-border-subtle" : undefined}
              >
                <SettingsSwitchRow
                  icon="server.rack"
                  label={server.name}
                  subtitle={server.command}
                  value={allowedMcpSet.has(server.name)}
                  disabled={props.disabled}
                  onValueChange={(checked) => toggleMcpServer(server.name, checked)}
                />
              </View>
            ))
          )}
        </SettingsSection>
      ) : null}
    </>
  );
}
