import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { type HomeProjectScope } from "../home/homeThreadList";
import {
  filterProjectScopes,
  getProjectScopeSelectionTarget,
  isSameRepository,
  newTaskDestination,
  newTaskListEnvironmentId,
  resolveDraftProjectSelection,
  resolveEnvironmentProjectMatch,
  resolveNewTaskScratchOption,
} from "./new-task-project-selection";

function makeProject(
  id: string,
  environmentId = "environment",
  options: {
    readonly title?: string;
    readonly workspaceRoot?: string;
    readonly repositoryKey?: string;
  } = {},
): EnvironmentProject {
  return {
    environmentId: EnvironmentId.make(environmentId),
    id: ProjectId.make(id),
    title: options.title ?? id,
    workspaceRoot: options.workspaceRoot ?? `/work/${id}`,
    repositoryIdentity: options.repositoryKey
      ? {
          canonicalKey: options.repositoryKey,
          locator: {
            source: "git-remote",
            remoteName: "origin",
            remoteUrl: `https://${options.repositoryKey}.git`,
          },
        }
      : null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-07-01T00:00:00.000Z",
    updatedAt: "2026-07-01T00:00:00.000Z",
  };
}

function makeScope(projects: ReadonlyArray<EnvironmentProject>): HomeProjectScope {
  return {
    key: "github.com/t3tools/t3code",
    title: "K3 Code",
    representative: projects[0]!,
    projects,
    projectRefs: projects.map((project) => ({
      environmentId: project.environmentId,
      projectId: project.id,
    })),
    pinned: false,
    archived: false,
  };
}

describe("getProjectScopeSelectionTarget", () => {
  it("prefers a connected copy of a project that spans environments", () => {
    const mac = makeProject("t3code", "mac");
    const server = makeProject("t3code", "server");
    const target = (connected: ReadonlyArray<string>, preferred: string | null = null) =>
      getProjectScopeSelectionTarget(
        makeScope([mac, server]),
        preferred === null ? null : EnvironmentId.make(preferred),
        new Set(connected.map((id) => EnvironmentId.make(id))),
      );
    expect(target(["server"])).toBe(server);
    expect(target(["server"], "mac")).toBe(server);
    expect(target(["mac", "server"], "server")).toBe(server);
    expect(target(["mac", "server"])).toBe(mac);
    // With nothing connected, the usual order still applies.
    expect(target([], "server")).toBe(server);
    expect(target([])).toBe(mac);
  });
});

describe("filterProjectScopes", () => {
  it("finds a project typed without its accents", () => {
    const composed = makeScope([makeProject("cv", "environment", { title: "Résumé" })]);
    const decomposed = makeScope([
      makeProject("cv", "environment", { title: "Re\u0301sume\u0301" }),
    ]);
    expect(filterProjectScopes([composed], "resume")).toEqual([composed]);
    expect(filterProjectScopes([decomposed], "résumé")).toEqual([decomposed]);
  });
});

describe("newTaskListEnvironmentId", () => {
  it("reads a disabled or removed host's filter as all environments, like the thread list", () => {
    const disabled = EnvironmentId.make("disabled");
    const enabled = EnvironmentId.make("enabled");
    const environments = [
      { environmentId: disabled, isEnabled: false },
      { environmentId: enabled, isEnabled: true },
    ];

    expect(newTaskListEnvironmentId(disabled, environments)).toBeNull();
    expect(newTaskListEnvironmentId(EnvironmentId.make("removed"), environments)).toBeNull();
    expect(newTaskListEnvironmentId(enabled, environments)).toBe(enabled);
  });
});

describe("resolveEnvironmentProjectMatch", () => {
  it("follows the same repository onto the target machine", () => {
    const selected = makeProject("t3code", "mac", { repositoryKey: "github.com/t3tools/t3code" });
    const target = [
      makeProject("other", "server", { repositoryKey: "github.com/t3tools/other" }),
      makeProject("k3code-clone", "server", { repositoryKey: "github.com/t3tools/t3code" }),
    ];
    expect(resolveEnvironmentProjectMatch(target, selected)).toBe(target[1]);
    expect(isSameRepository(target[1]!, selected)).toBe(true);
  });
});

describe("resolveDraftProjectSelection", () => {
  const projects = [makeProject("t3code"), makeProject("k3code-2")];
  const draft = { incomingShareId: undefined, pickerClosed: false };

  it("selects the only logical project for shared content", () => {
    expect(
      resolveDraftProjectSelection(null, projects, [makeScope(projects)], {
        ...draft,
        incomingShareId: "share",
      }),
    ).toEqual({ kind: "select", project: projects[0] });
  });

  it("dismisses the draft when the first picker closes without a choice", () => {
    expect(
      resolveDraftProjectSelection(null, projects, [makeScope(projects)], {
        ...draft,
        pickerClosed: true,
      }),
    ).toEqual({ kind: "dismiss" });
  });

  it("keeps the draft when the picker closes after a choice", () => {
    expect(
      resolveDraftProjectSelection("environment:k3code-2", projects, [makeScope(projects)], {
        ...draft,
        pickerClosed: true,
      }),
    ).toEqual({ kind: "preserve" });
  });
  it("starts a share draft on the connected default machine, ahead of the last project", () => {
    const projects = [makeProject("remembered", "other-environment"), makeProject("here")];
    const scopes = [makeScope([projects[0]!]), makeScope([projects[1]!])];
    const shareDraft = {
      incomingShareId: "share",
      pickerClosed: false,
      lastProject: { environmentId: "other-environment", projectId: "remembered" },
    };
    expect(
      resolveDraftProjectSelection(null, projects, scopes, {
        ...shareDraft,
        defaultEnvironmentId: EnvironmentId.make("environment"),
      }),
    ).toEqual({ kind: "select", project: projects[1] });
    expect(resolveDraftProjectSelection(null, projects, scopes, shareDraft)).toEqual({
      kind: "select",
      project: projects[0],
    });
  });
});

describe("newTaskDestination", () => {
  const picker = { draft: { requestId: "request" } };

  function destination(options: {
    readonly useLastProject: boolean | undefined;
    readonly projects: ReadonlyArray<EnvironmentProject>;
    readonly current?: EnvironmentProject;
    readonly filtered?: EnvironmentProject;
    readonly last?: { readonly environmentId: string; readonly projectId: string };
    readonly defaultEnvironmentId?: string;
    /** Defaults to the default machine alone being connected. */
    readonly connected?: ReadonlyArray<string>;
    readonly projectGroups?: Parameters<typeof newTaskDestination>[0]["projectGroups"];
  }) {
    return newTaskDestination({
      projects: options.projects,
      requestId: "request",
      useLastProject: options.useLastProject,
      currentProject: options.current && {
        environmentId: options.current.environmentId,
        projectId: options.current.id,
      },
      filteredProject: options.filtered && {
        environmentId: options.filtered.environmentId,
        projectId: options.filtered.id,
      },
      defaultEnvironmentId: options.defaultEnvironmentId
        ? EnvironmentId.make(options.defaultEnvironmentId)
        : null,
      connectedEnvironmentIds: new Set(
        (
          options.connected ?? (options.defaultEnvironmentId ? [options.defaultEnvironmentId] : [])
        ).map((id) => EnvironmentId.make(id)),
      ),
      projectGroups: options.projectGroups,
      lastProject: options.last,
    });
  }

  it("starts on the default machine without a thread-list filter", () => {
    const projects = [
      makeProject("elsewhere", "other-environment"),
      makeProject("first", "environment"),
      makeProject("second", "environment"),
    ];
    expect(
      destination({ useLastProject: true, projects, defaultEnvironmentId: "environment" }),
    ).toEqual({
      draft: { requestId: "request", environmentId: "environment", projectId: "first" },
    });
    expect(
      destination({
        useLastProject: true,
        projects,
        defaultEnvironmentId: "environment",
        last: { environmentId: "environment", projectId: "second" },
      }),
    ).toEqual({
      draft: { requestId: "request", environmentId: "environment", projectId: "second" },
    });
  });

  it("starts on the first project of the user's order on the default machine", () => {
    const projects = [
      makeProject("elsewhere", "other-environment"),
      makeProject("first-in-list", "environment"),
      makeProject("first-in-order", "environment"),
    ];
    const group = (projectId: string, environmentId: string) => ({
      memberProjectRefs: [
        {
          environmentId: EnvironmentId.make(environmentId),
          projectId: ProjectId.make(projectId),
        },
      ],
      pinned: false,
      archived: false,
    });
    expect(
      destination({
        useLastProject: true,
        projects,
        defaultEnvironmentId: "environment",
        projectGroups: [
          group("elsewhere", "other-environment"),
          group("first-in-order", "environment"),
          group("first-in-list", "environment"),
        ],
      }),
    ).toEqual({
      draft: { requestId: "request", environmentId: "environment", projectId: "first-in-order" },
    });
  });

  it("starts on the remembered project when every default machine project is in an archived group", () => {
    const projects = [makeProject("remembered", "other-environment"), makeProject("old")];
    const ref = (project: EnvironmentProject) => ({
      environmentId: project.environmentId,
      projectId: project.id,
    });
    expect(
      destination({
        useLastProject: true,
        projects,
        defaultEnvironmentId: "environment",
        last: { environmentId: "other-environment", projectId: "remembered" },
        projectGroups: [
          { memberProjectRefs: [ref(projects[1]!)], pinned: false, archived: true },
          { memberProjectRefs: [ref(projects[0]!)], pinned: false, archived: false },
        ],
      }),
    ).toEqual({
      draft: { requestId: "request", environmentId: "other-environment", projectId: "remembered" },
    });
  });

  it("does not start on the remembered project when it is in an archived group", () => {
    const projects = [makeProject("remembered", "other-environment"), makeProject("here")];
    const ref = (project: EnvironmentProject) => ({
      environmentId: project.environmentId,
      projectId: project.id,
    });
    expect(
      destination({
        useLastProject: true,
        projects: [projects[0]!],
        last: { environmentId: "other-environment", projectId: "remembered" },
        projectGroups: [{ memberProjectRefs: [ref(projects[0]!)], pinned: false, archived: true }],
      }),
    ).toEqual({ draft: { requestId: "request" } });
  });

  it("starts on the repository root, not a subfolder, within the first group", () => {
    const repositoryKey = "github.com/t3tools/t3code";
    const projects = [
      makeProject("subfolder", "environment", {
        workspaceRoot: "/work/repo/packages/app",
        repositoryKey,
      }),
      makeProject("root", "environment", { workspaceRoot: "/work/repo", repositoryKey }),
    ].map((project) => ({
      ...project,
      repositoryIdentity: { ...project.repositoryIdentity!, rootPath: "/work/repo" },
    }));
    expect(
      destination({
        useLastProject: true,
        projects,
        defaultEnvironmentId: "environment",
        projectGroups: [
          {
            memberProjectRefs: projects.map((project) => ({
              environmentId: project.environmentId,
              projectId: project.id,
            })),
            pinned: false,
            archived: false,
          },
        ],
      }),
    ).toEqual({ draft: { requestId: "request", environmentId: "environment", projectId: "root" } });
  });

  it("prefers the default machine over a remembered project on another machine", () => {
    const projects = [makeProject("remembered", "other-environment"), makeProject("here")];
    expect(
      destination({
        useLastProject: true,
        projects,
        defaultEnvironmentId: "environment",
        last: { environmentId: "other-environment", projectId: "remembered" },
      }),
    ).toEqual({ draft: { requestId: "request", environmentId: "environment", projectId: "here" } });
  });

  it("starts on the default machine when it is connected", () => {
    const projects = [makeProject("remembered", "other-environment"), makeProject("here")];
    expect(
      destination({
        useLastProject: true,
        projects,
        defaultEnvironmentId: "environment",
        connected: ["environment", "other-environment"],
        last: { environmentId: "other-environment", projectId: "remembered" },
      }),
    ).toEqual({ draft: { requestId: "request", environmentId: "environment", projectId: "here" } });
  });

  it("starts on the remembered project when the default machine is not connected", () => {
    const projects = [makeProject("remembered", "other-environment"), makeProject("here")];
    expect(
      destination({
        useLastProject: true,
        projects,
        defaultEnvironmentId: "environment",
        connected: ["other-environment"],
        last: { environmentId: "other-environment", projectId: "remembered" },
      }),
    ).toEqual({
      draft: { requestId: "request", environmentId: "other-environment", projectId: "remembered" },
    });
  });

  it("keeps the current project ahead of the default machine", () => {
    const projects = [makeProject("default"), makeProject("current", "other-environment")];
    expect(
      destination({
        useLastProject: true,
        projects,
        current: projects[1],
        defaultEnvironmentId: "environment",
      }),
    ).toEqual({
      draft: { requestId: "request", environmentId: "other-environment", projectId: "current" },
    });
  });

  it("falls back to the remembered project when the default machine has no open project", () => {
    const projects = [makeProject("remembered", "other-environment")];
    expect(
      destination({
        useLastProject: true,
        projects,
        defaultEnvironmentId: "environment",
        last: { environmentId: "other-environment", projectId: "remembered" },
      }),
    ).toEqual({
      draft: { requestId: "request", environmentId: "other-environment", projectId: "remembered" },
    });
  });

  it("starts in the current thread's project ahead of the filtered and remembered ones", () => {
    const projects = [makeProject("remembered"), makeProject("current", "other-environment")];
    expect(
      destination({
        useLastProject: true,
        projects,
        current: projects[1],
        filtered: projects[0],
        last: { environmentId: "environment", projectId: "remembered" },
      }),
    ).toEqual({
      draft: { requestId: "request", environmentId: "other-environment", projectId: "current" },
    });
  });

  it("starts in the remembered project of its own environment when there is no current one", () => {
    const projects = [makeProject("chosen"), makeProject("chosen", "other-environment")];
    expect(
      destination({
        useLastProject: true,
        projects,
        last: { environmentId: "other-environment", projectId: "chosen" },
      }),
    ).toEqual({
      draft: { requestId: "request", environmentId: "other-environment", projectId: "chosen" },
    });
  });

  it("always opens the picker when the preference is off", () => {
    const only = makeProject("only");
    expect(
      destination({
        useLastProject: false,
        projects: [only],
        current: only,
        filtered: only,
        last: { environmentId: "environment", projectId: "only" },
      }),
    ).toEqual(picker);
  });
});

describe("resolveNewTaskScratchOption", () => {
  const environmentId = EnvironmentId.make("environment");
  const otherId = EnvironmentId.make("other");

  it("keeps the selected environment when every offering environment is connected", () => {
    expect(
      resolveNewTaskScratchOption({
        environments: [
          { environmentId: otherId, connectionState: "connected" },
          { environmentId, connectionState: "connected" },
        ],
        serverConfigs: new Map([
          [environmentId, { scratchWorkspaceRoot: "/scratch" }],
          [otherId, { scratchWorkspaceRoot: "/other-scratch" }],
        ]),
        selectedEnvironmentId: environmentId,
      }),
    ).toEqual({ environmentId, ready: true });
  });
});
