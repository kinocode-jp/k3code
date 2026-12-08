import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { buildHomeProjectScopes } from "./homeThreadList";
import { makeThreadShellFixture } from "../../test-fixtures";
import { buildThreadListV2Items, getThreadListV2OrderedSection } from "../threads/threadListV2";

function makeProject(
  input: Partial<EnvironmentProject> & Pick<EnvironmentProject, "environmentId" | "id" | "title">,
): EnvironmentProject {
  return {
    workspaceRoot: `/workspaces/${input.id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
    ...input,
  };
}

function makeThread(
  input: Partial<EnvironmentThreadShell> &
    Pick<EnvironmentThreadShell, "environmentId" | "id" | "projectId" | "title">,
): EnvironmentThreadShell {
  return makeThreadShellFixture({
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
    archivedAt: null,
    latestUserMessageAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    ...input,
  });
}

describe("home project scopes", () => {
  it("filters threads across both scratch hosts while retaining the selected environment boundary", () => {
    const localEnvironmentId = EnvironmentId.make("local");
    const remoteEnvironmentId = EnvironmentId.make("remote");
    const projects = [
      makeProject({
        environmentId: localEnvironmentId,
        id: ProjectId.make("scratch-local"),
        title: "No project",
        workspaceRoot: "/local/scratch",
        isScratch: true,
      }),
      makeProject({
        environmentId: remoteEnvironmentId,
        id: ProjectId.make("scratch-remote"),
        title: "No project",
        workspaceRoot: "/remote/scratch",
        isScratch: true,
      }),
      makeProject({
        environmentId: remoteEnvironmentId,
        id: ProjectId.make("ordinary"),
        title: "No project",
      }),
    ];
    const threads = projects.map((project) =>
      makeThread({
        environmentId: project.environmentId,
        projectId: project.id,
        id: ThreadId.make(`thread-${project.id}`),
        title: project.id,
      }),
    );
    const scopes = buildHomeProjectScopes({
      projects,
      environmentId: null,
      projectGroupingMode: "separate",
    });
    expect(scopes).toHaveLength(2);
    const scratchScope = scopes.find((scope) => scope.representative.isScratch)!;
    const filtered = buildThreadListV2Items({
      threads,
      environmentId: null,
      projectRefs: scratchScope.projectRefs,
      searchQuery: "",
      now: "2026-06-01T00:00:00.000Z",
    });
    expect(filtered.items.map((item) => item.thread.id).sort()).toEqual(
      threads
        .slice(0, 2)
        .map((thread) => thread.id)
        .sort(),
    );
    const remoteScopes = buildHomeProjectScopes({
      projects,
      environmentId: remoteEnvironmentId,
      projectGroupingMode: "separate",
    });
    const remoteScratch = remoteScopes.find((scope) => scope.representative.isScratch)!;
    expect(remoteScratch.key).toBe(scratchScope.key);
    expect(remoteScratch.projectRefs).toEqual([
      { environmentId: remoteEnvironmentId, projectId: projects[1]!.id },
    ]);
    expect(
      buildThreadListV2Items({
        threads,
        environmentId: remoteEnvironmentId,
        projectRefs: remoteScratch.projectRefs,
        searchQuery: "",
        now: "2026-06-01T00:00:00.000Z",
      }).items.map((item) => item.thread.id),
    ).toEqual([threads[1]!.id]);
  });

  it("does not merge unrelated repositories that share a title", () => {
    const environmentId = EnvironmentId.make("environment-1");
    const projects = ["one", "two"].map((name) =>
      makeProject({
        environmentId,
        id: ProjectId.make(`project-${name}`),
        title: "app",
        repositoryIdentity: {
          canonicalKey: `github.com/example/${name}`,
          locator: {
            source: "git-remote" as const,
            remoteName: "origin",
            remoteUrl: `git@github.com:example/${name}.git`,
          },
        },
      }),
    );

    expect(
      buildHomeProjectScopes({
        projects,
        environmentId: null,
        projectGroupingMode: "repository",
      }),
    ).toHaveLength(2);
  });
  it("excludes bot projects from scopes and bot threads from non-search thread lists", () => {
    const environmentId = EnvironmentId.make("environment-local");
    const appProject = makeProject({
      environmentId,
      id: ProjectId.make("project-app"),
      title: "App",
    });
    const botProject = makeProject({
      environmentId,
      id: ProjectId.make("project-bot-home"),
      title: "Helper Bot",
    });
    const botProjectKeys = new Set([`${environmentId}:${botProject.id}`]);

    const scopes = buildHomeProjectScopes({
      projects: [appProject, botProject],
      environmentId,
      projectGroupingMode: "separate",
      excludedProjectKeys: botProjectKeys,
    });
    expect(scopes.map((scope) => scope.title)).toEqual(["App"]);

    const regularThread = makeThread({
      environmentId,
      projectId: appProject.id,
      id: ThreadId.make("thread-regular"),
      title: "Fix sidebar",
    });
    const botHomeThread = makeThread({
      environmentId,
      projectId: botProject.id,
      id: ThreadId.make("thread-bot-home"),
      title: "Helper Bot",
    });
    const botTaggedBase = makeThread({
      environmentId,
      projectId: appProject.id,
      id: ThreadId.make("thread-bot-tagged"),
      title: "Helper report",
    });
    const botTaggedThread: EnvironmentThreadShell = {
      ...botTaggedBase,
      source: { ...botTaggedBase.source, tags: ["bot:helper"] },
    };

    const regularList = buildThreadListV2Items({
      threads: [regularThread, botHomeThread, botTaggedThread],
      environmentId,
      projectRefs: null,
      searchQuery: "",
      now: "2026-06-01T00:00:00.000Z",
      botProjectKeys,
    });
    expect(regularList.items.map((item) => item.thread.id)).toEqual([regularThread.id]);

    const searchList = buildThreadListV2Items({
      threads: [regularThread, botHomeThread, botTaggedThread],
      environmentId,
      projectRefs: null,
      searchQuery: "Helper",
      now: "2026-06-01T00:00:00.000Z",
      botProjectKeys,
    });
    expect(searchList.items.map((item) => item.thread.id).sort()).toEqual(
      [botHomeThread.id, botTaggedThread.id].sort(),
    );

    const orderedActive = getThreadListV2OrderedSection({
      threads: [regularThread, botHomeThread, botTaggedThread],
      section: "active",
      now: "2026-06-01T00:00:00.000Z",
      botProjectKeys,
      botEnvironmentIds: new Set([environmentId]),
    });
    expect(orderedActive.map((thread) => thread.id)).toEqual([regularThread.id]);
  });
});
