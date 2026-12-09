import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  ExternalCodeMcpProfile,
  McpServerName,
  ProjectId,
  ServerSettings,
  ServerSettingsPatch,
} from "@t3tools/contracts";
import { msg, type Msg } from "gt-i18n";

import { useMessages } from "../../i18n/messages.ts";
import { environmentProjects } from "../../state/threads.ts";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { ChoiceRow, ToggleRow } from "./controls.tsx";

const PROFILE_CHOICES: ReadonlyArray<{
  readonly profile: ExternalCodeMcpProfile;
  readonly title: string | Msg;
  readonly description: string | Msg;
}> = [
  {
    profile: "off",
    title: msg("Off"),
    description: msg("External MCP clients cannot access direct code tools."),
  },
  {
    profile: "readonly",
    title: msg("Read-only"),
    description: msg(
      "External clients can inspect workspace snapshots, search, and read non-sensitive files.",
    ),
  },
  {
    profile: "standard",
    title: msg("Standard (Recommended)"),
    description: msg(
      "External clients can read, patch files with auto-rollback, and run allowlisted test/build commands.",
    ),
  },
  {
    profile: "power",
    title: msg("Power (Arbitrary commands)"),
    description: msg(
      "External clients can read, patch files, and run arbitrary commands inside allowed projects.",
    ),
  },
];

export function ExternalCodeMcpSection(props: {
  readonly environmentId: EnvironmentId | null;
  readonly settings: ServerSettings | null;
  readonly disabled: boolean;
  readonly footer?: string | undefined;
  readonly onChange: (patch: ServerSettingsPatch) => void;
}) {
  const m = useMessages();
  const allProjects = useAtomValue(environmentProjects.projectsAtom);

  if (props.environmentId === null || props.settings === null) {
    return (
      <GroupedSection
        title={m(msg("External Code MCP"))}
        {...(props.footer === undefined ? {} : { footer: props.footer })}
      >
        <GroupedRow
          icon="server.rack"
          title={m(msg("External Code MCP"))}
          detail={m(msg("Select a single environment to configure External Code MCP."))}
        />
      </GroupedSection>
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
      <GroupedSection
        title={m(msg("External Code MCP"))}
        {...(props.footer === undefined ? {} : { footer: props.footer })}
      >
        {PROFILE_CHOICES.map((choice) => (
          <ChoiceRow
            key={choice.profile}
            title={m(choice.title)}
            description={m(choice.description)}
            selected={config.profile === choice.profile}
            disabled={props.disabled}
            onPress={() => updateExternalCode({ profile: choice.profile })}
          />
        ))}
        <ToggleRow
          title={config.pauseWrites ? m(msg("Pause writes (Paused)")) : m(msg("Pause writes"))}
          description={m(
            msg(
              "Immediately block all file patches and command execution from external MCP clients without revoking sessions.",
            ),
          )}
          value={config.pauseWrites}
          disabled={props.disabled}
          onChange={(checked) => updateExternalCode({ pauseWrites: checked })}
        />
        <ToggleRow
          title={m(msg("Local stdio MCP Hub"))}
          description={m(
            msg(
              "Expose selected local stdio MCP servers to external clients in catalog mode (search & call) without flooding the tool list.",
            ),
          )}
          value={config.mcpHubEnabled}
          disabled={props.disabled}
          onChange={(checked) => updateExternalCode({ mcpHubEnabled: checked })}
        />
      </GroupedSection>

      <GroupedSection
        title={m(msg("External Code MCP projects"))}
        footer={
          config.allowedProjectIds.length === 0
            ? m(
                msg(
                  "All registered projects in this environment are reachable. Enable specific projects above to restrict access.",
                ),
              )
            : m(
                msg`${{ count: config.allowedProjectIds.length }} project(s) explicitly allowed for external MCP clients.`,
              )
        }
      >
        {projects.length === 0 ? (
          <GroupedRow
            icon="folder"
            title={m(msg("No projects registered"))}
            detail={m(msg("No projects registered in this environment yet."))}
          />
        ) : (
          projects.map((project) => (
            <ToggleRow
              key={project.id}
              title={project.title}
              description={project.workspaceRoot}
              value={allowedProjectSet.has(project.id)}
              disabled={props.disabled}
              onChange={(checked) => toggleProject(project.id, checked)}
            />
          ))
        )}
      </GroupedSection>

      {config.mcpHubEnabled ? (
        <GroupedSection
          title={m(msg("Allowed local stdio MCP servers"))}
          footer={
            config.allowedMcpServers.length === 0
              ? m(
                  msg(
                    "No local stdio MCP servers are allowed yet. Enable servers above to expose them in catalog mode.",
                  ),
                )
              : m(
                  msg`${{ count: config.allowedMcpServers.length }} local stdio MCP server(s) exposed to external clients.`,
                )
          }
        >
          {stdioMcpServers.length === 0 ? (
            <GroupedRow
              icon="server.rack"
              title={m(msg("No stdio MCP servers"))}
              detail={m(msg("No enabled local stdio MCP servers configured on this environment."))}
            />
          ) : (
            stdioMcpServers.map((server) => (
              <ToggleRow
                key={server.name}
                title={server.name}
                description={server.command}
                value={allowedMcpSet.has(server.name)}
                disabled={props.disabled}
                onChange={(checked) => toggleMcpServer(server.name, checked)}
              />
            ))
          )}
        </GroupedSection>
      ) : null}
    </>
  );
}
