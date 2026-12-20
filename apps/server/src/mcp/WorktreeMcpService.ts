import { type RunId } from "@t3tools/contracts";
import {
  CommandId,
  type GitCommandError,
  linkOriginIsFenced,
  type TaskFolderError,
  MessageId,
  type ProjectId,
  type ThreadId,
  WorktreeMcpFailure,
  type WorktreeMcpCleanupEmptyInput,
  type WorktreeMcpCleanupEmptyResult,
  type WorktreeMcpContinuationStatus,
  type WorktreeMcpHandoffInput,
  type WorktreeMcpHandoffResult,
  type WorktreeMcpMergeBackInput,
  type WorktreeMcpMergeBackResult,
  type WorktreeMcpSetupScriptStatus,
  type WorktreeMcpStatusResult,
  type VcsListRefsInput,
  type VcsListRefsResult,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";

import * as GitWorkflowService from "../git/GitWorkflowService.ts";
import { assertCheckoutIdle } from "../git/sharedCheckoutGuard.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProjectSetupScriptRunner from "../project/ProjectSetupScriptRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsStatusBroadcaster from "../vcs/VcsStatusBroadcaster.ts";
import * as TaskFolders from "../workspace/TaskFolders.ts";
import { fencingLinkOrigin } from "./linkOrigin.ts";
import type { McpInvocationScope, McpThreadInvocationScope } from "./McpInvocationContext.ts";
import { dispatchFailure, unavailable } from "./threadAccess.ts";

export class WorktreeMcpService extends Context.Service<
  WorktreeMcpService,
  {
    readonly handoff: (
      scope: McpInvocationScope,
      input: WorktreeMcpHandoffInput,
      activeRunId: RunId | null,
    ) => Effect.Effect<WorktreeMcpHandoffResult, WorktreeMcpFailure>;
    readonly status: (
      scope: McpInvocationScope,
    ) => Effect.Effect<WorktreeMcpStatusResult, WorktreeMcpFailure>;
    readonly listRefs: (
      input: Omit<VcsListRefsInput, "cwd"> & {
        readonly worktreePath: string | null;
        readonly workspaceRoot: string;
      },
    ) => Effect.Effect<VcsListRefsResult, GitCommandError | PlatformError.PlatformError>;
    readonly mergeBack: (
      scope: McpInvocationScope,
      input: WorktreeMcpMergeBackInput,
    ) => Effect.Effect<WorktreeMcpMergeBackResult, WorktreeMcpFailure>;
    readonly mergeBackForThread: (
      input: WorktreeMcpMergeBackInput,
    ) => Effect.Effect<WorktreeMcpMergeBackResult, WorktreeMcpFailure>;
    readonly cleanupEmpty: (
      scope: McpInvocationScope,
      input: WorktreeMcpCleanupEmptyInput,
    ) => Effect.Effect<WorktreeMcpCleanupEmptyResult, WorktreeMcpFailure>;
    readonly cleanupEmptyForThread: (
      input: WorktreeMcpCleanupEmptyInput,
    ) => Effect.Effect<WorktreeMcpCleanupEmptyResult, WorktreeMcpFailure>;
  }
>()("t3/mcp/WorktreeMcpService") {}

function failure(code: WorktreeMcpFailure["code"], message: string): WorktreeMcpFailure {
  return new WorktreeMcpFailure({ code, message });
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && "message" in error) {
    return String((error as { message: unknown }).message);
  }
  return String(error);
}

const asOperationFailed = (prefix: string) =>
  Effect.mapError((error: unknown) =>
    failure("operation_failed", `${prefix}: ${errorMessage(error)}`),
  );

const make = Effect.gen(function* () {
  const random = yield* SecureRandom.SecureRandom;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const threadManagement = yield* ThreadManagementService.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const gitWorkflow = yield* GitWorkflowService.GitWorkflowService;
  const setupScriptRunner = yield* ProjectSetupScriptRunner.ProjectSetupScriptRunner;
  const vcsStatusBroadcaster = yield* VcsStatusBroadcaster.VcsStatusBroadcaster;
  const taskFolders = yield* TaskFolders.TaskFolders;
  // The administrator's limit, fixed for the server's life as it is where turns start.
  const maxRuntimeMode = serverSettings.managedPolicy?.limits?.maxRuntimeMode;

  // Serialize handoffs per thread to avoid creating two worktrees and orphaning one.
  const handoffThreadsInFlight = new Set<string>();

  const requireThreadScope = (scope: McpInvocationScope) =>
    scope.thread === undefined
      ? Effect.fail(
          failure(
            "thread_credential_required",
            "Worktree handoff and status act as the calling K3 thread, so they need an agent running inside K3 Code.",
          ),
        )
      : Effect.succeed(scope as McpThreadInvocationScope);

  const requireCapability = (scope: McpInvocationScope) =>
    scope.capabilities.has("worktree")
      ? Effect.void
      : Effect.fail(
          failure("capability_denied", "This MCP credential does not grant worktree capabilities."),
        );

  const loadThreadById = (threadId: ThreadId) =>
    threadManagement.getThreadRecords(threadId, []).pipe(
      Effect.mapError((error) =>
        error._tag === "OrchestratorProjectionError"
          ? failure("thread_not_found", `Thread '${threadId}' was not found.`)
          : failure(
              "operation_failed",
              `Unable to read thread ${threadId}: ${errorMessage(error)}`,
            ),
      ),
      Effect.filterOrFail(
        (projection) => projection.thread.deletedAt === null,
        () => failure("thread_not_found", `Thread '${threadId}' was not found.`),
      ),
    );

  const loadThread = (scope: McpThreadInvocationScope) => loadThreadById(scope.thread.threadId);

  const loadProjectById = (threadId: ThreadId, projectId: ProjectId) =>
    projects.getById(projectId).pipe(
      asOperationFailed(`Unable to read project ${projectId}`),
      Effect.flatMap(
        Option.match({
          onNone: () =>
            Effect.fail(
              failure(
                "project_not_found",
                `Project '${projectId}' was not found for thread '${threadId}'.`,
              ),
            ),
          onSome: Effect.succeed,
        }),
      ),
    );

  const loadProject = (scope: McpThreadInvocationScope, projectId: ProjectId) =>
    loadProjectById(scope.thread.threadId, projectId);

  const readDefaultStartFromOrigin = (projectId: ProjectId) =>
    serverSettings.getSettings.pipe(
      Effect.map(
        (settings) =>
          resolveProjectSettings(settings, projectId).settings.newWorktreesStartFromOrigin,
      ),
      asOperationFailed("Unable to read server settings"),
    );

  const handoffIds = (scope: McpThreadInvocationScope) =>
    random.uuidV4().pipe(
      Effect.map((uuid) => {
        const part = (kind: string, operation: string) =>
          [kind, "mcp", encodeURIComponent(scope.thread.providerSessionId), operation, uuid].join(
            ":",
          );
        return {
          commandId: CommandId.make(part("command", "worktree-handoff")),
          continuationMessageId: MessageId.make(part("message", "worktree-continuation")),
        };
      }),
      Effect.orDie,
    );

  const performHandoff = Effect.fn("WorktreeMcpService.performHandoff")(function* (
    scope: McpThreadInvocationScope,
    input: WorktreeMcpHandoffInput,
    resumeRunId: RunId | null,
  ) {
    const alreadyInWorktree = (worktreePath: string) =>
      failure(
        "already_in_worktree",
        `Thread '${scope.thread.threadId}' is already attached to worktree '${worktreePath}'.`,
      );

    const projection = yield* loadThread(scope);
    if (projection.thread.worktreePath !== null) {
      return yield* alreadyInWorktree(projection.thread.worktreePath);
    }
    if (projection.thread.archivedAt !== null) {
      return yield* failure(
        "invalid_request",
        `Thread '${scope.thread.threadId}' is archived and cannot be handed off to a worktree.`,
      );
    }

    const project = yield* loadProject(scope, projection.thread.projectId);
    const projectCwd = project.workspaceRoot;
    // The agent asks, so its thread's modes decide what of the project's own code runs for it:
    // as they are when each piece is about to run, since the fetch in between can take a while.
    const projectCommandsNow = loadThread(scope).pipe(
      Effect.map(({ thread }) =>
        TaskFolders.projectCommandsForAgent(thread.linkOrigin, thread, maxRuntimeMode),
      ),
      // A thread that cannot be read might be below Full access.
      Effect.orElseSucceed((): TaskFolders.ProjectCommands => "agent-below-full-access"),
    );
    // The repository's hooks are its own code: below Full access, Git starts none of them.
    const withRepositoryHooksNow = Effect.provideServiceEffect(
      GitVcsDriver.RepositoryHooks,
      projectCommandsNow.pipe(
        Effect.map((policy): GitVcsDriver.RepositoryHooksPolicy =>
          policy === "permitted" ? { _tag: "all" } : { _tag: "none" },
        ),
      ),
    );

    // A project that tracks repositories moves into a task folder: its own folder, which need
    // not be a repository, and a worktree of each tracked one. The agent cannot pick repositories.
    const taskPlan = yield* taskFolders
      .plan({ projectId: project.id, uncapped: true })
      .pipe(asOperationFailed("Unable to read the project's repositories"));
    yield* TaskFolders.requireSomeRepository(taskPlan).pipe(
      Effect.mapError((error) => failure("invalid_request", error.detail)),
    );
    const projectIsRepository = taskPlan === null || taskPlan.projectIsRepository;
    const localStatus = yield* gitWorkflow
      .localStatus({ cwd: projectCwd })
      .pipe(asOperationFailed("Unable to read git status"));
    if (projectIsRepository && !localStatus.isRepo) {
      return yield* failure(
        "invalid_request",
        `Project workspace '${projectCwd}' is not a git repository.`,
      );
    }

    const localBranchNames = projectIsRepository
      ? yield* gitWorkflow
          .listLocalBranchNames(projectCwd)
          .pipe(asOperationFailed("Unable to list branches"))
      : [];
    if (localBranchNames.includes(input.branch)) {
      const existingRef = yield* gitWorkflow
        .listRefs({ cwd: projectCwd, query: input.branch, refKind: "local" })
        .pipe(
          Effect.map((result) =>
            result.refs.find((ref) => ref.name === input.branch && ref.isRemote !== true),
          ),
          Effect.orElseSucceed(() => undefined),
        );
      const checkoutPath = existingRef?.worktreePath ?? null;
      return yield* failure(
        "invalid_request",
        `Branch '${input.branch}' already exists${
          checkoutPath === null ? "" : ` and is checked out at '${checkoutPath}'`
        }. Choose a different branch name, or delete the existing branch${
          checkoutPath === null ? "" : " and its worktree"
        } first.`,
      );
    }

    let baseRef = input.baseRef;
    if (baseRef === undefined && !projectIsRepository) {
      // Each repository starts from its own default branch.
      baseRef = "HEAD";
    } else if (baseRef === undefined) {
      if (localStatus.refName === null) {
        return yield* failure(
          "invalid_request",
          "Could not determine the current branch of the project workspace (detached HEAD?). Pass baseRef explicitly.",
        );
      }
      baseRef = localStatus.refName;
    }

    const startFromOrigin =
      input.startFromOrigin ?? (yield* readDefaultStartFromOrigin(project.id));

    let worktreeBaseRef = baseRef;
    let baseRefName = baseRef;
    let startedFromOrigin = false;
    // Set when a repository the project only contains could not get its worktree.
    let leftOutDetail: string | undefined;
    if (startFromOrigin && projectIsRepository) {
      const resolvedRemoteBase = yield* gitWorkflow
        .fetchWorktreeBaseCommit({ cwd: projectCwd, refName: baseRef })
        .pipe(
          withRepositoryHooksNow,
          asOperationFailed(`Unable to fetch the remote base of '${baseRef}'`),
        );
      if (resolvedRemoteBase !== null) {
        worktreeBaseRef = resolvedRemoteBase.commitSha;
        baseRefName = `refs/remotes/${resolvedRemoteBase.remoteRefName}`;
        startedFromOrigin = true;
      }
    }

    const ids = yield* handoffIds(scope);

    // Mask interruption after worktree creation through setup; binding can detach and interrupt the caller.
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const worktree = yield* restore(
          Effect.suspend(
            (): Effect.Effect<
              {
                readonly path: string;
                readonly refName: string;
                readonly taskFolder: string | null;
              },
              GitCommandError | TaskFolderError
            > =>
              taskPlan === null
                ? gitWorkflow
                    .createWorktree({
                      cwd: projectCwd,
                      refName: worktreeBaseRef,
                      newRefName: input.branch,
                      baseRefName,
                      path: null,
                    })
                    .pipe(Effect.map((created) => ({ ...created.worktree, taskFolder: null })))
                : taskFolders
                    .create({
                      plan: taskPlan,
                      branch: input.branch,
                      projectStart: { refName: worktreeBaseRef, baseRefName },
                      baseBranch: input.baseRef,
                      startFromOrigin,
                      projectCommands: projectCommandsNow,
                    })
                    .pipe(
                      Effect.map((created) => {
                        // A layout command is handed the branch name, not the fetched commit.
                        startedFromOrigin =
                          !created.laidOutByProject &&
                          (startedFromOrigin || created.repositoriesStartedFromOrigin);
                        leftOutDetail = TaskFolders.leftOutRepositoriesDetail(
                          created.skippedRepositories,
                        );
                        return {
                          path: created.taskFolder.projectPath,
                          refName: created.branch,
                          taskFolder: created.taskFolder.root,
                        };
                      }),
                    ),
          ).pipe(withRepositoryHooksNow, asOperationFailed("Unable to create the worktree")),
        );
        const worktreePath = worktree.path;

        const reportFailed = (logMessage: string) =>
          Effect.catchCause((cause: Cause.Cause<unknown>) => {
            const detail = errorMessage(Cause.squash(cause));
            return Effect.logWarning(logMessage, {
              threadId: scope.thread.threadId,
              worktreePath,
              detail,
            }).pipe(Effect.as({ status: "failed", detail } as const));
          });

        const createdTaskFolder = worktree.taskFolder;
        const removeCreatedWorktree = Effect.suspend(
          (): Effect.Effect<unknown, GitCommandError | TaskFolderError> =>
            createdTaskFolder === null
              ? gitWorkflow
                  .removeWorktree({ cwd: projectCwd, path: worktreePath, force: true })
                  .pipe(
                    Effect.andThen(
                      Effect.suspend(() =>
                        gitWorkflow.deleteLocalBranch({
                          cwd: projectCwd,
                          refName: worktree.refName,
                          force: true,
                        }),
                      ),
                    ),
                  )
              : taskFolders.remove({
                  root: createdTaskFolder,
                  force: true,
                  forget: true,
                  projectCommands: projectCommandsNow,
                  deleteBranch: worktree.refName,
                }),
        ).pipe(withRepositoryHooksNow, Effect.ignoreCause({ log: true }));

        const recheckAndBind = Effect.gen(function* () {
          // A concurrent UI binding may have landed during git work; do not orphan a second worktree.
          const recheck = yield* loadThread(scope);
          if (recheck.thread.worktreePath !== null) {
            return yield* alreadyInWorktree(recheck.thread.worktreePath);
          }
          if (recheck.thread.archivedAt !== null) {
            return yield* failure(
              "invalid_request",
              `Thread '${scope.thread.threadId}' was archived while the worktree was being created; the handoff was rolled back.`,
            );
          }
          return yield* threadManagement
            .dispatch({
              type: "thread.metadata.update",
              commandId: ids.commandId,
              threadId: scope.thread.threadId,
              branch: worktree.refName,
              worktreePath,
              expectedWorktreePath: null,
              // Binding detaches the session and ends the caller; a later send could lose the race.
              ...(input.continuationPrompt !== undefined
                ? {
                    continuation: {
                      messageId: ids.continuationMessageId,
                      text: input.continuationPrompt,
                    },
                  }
                : resumeRunId === null
                  ? {}
                  : { continuation: { messageId: ids.continuationMessageId, resumeRunId } }),
            })
            .pipe(
              Effect.catchCause((cause) => {
                if (Cause.hasInterruptsOnly(cause)) {
                  return Effect.failCause(cause as Cause.Cause<never>);
                }
                const error = Cause.findErrorOption(cause);
                const reason = Option.isSome(error)
                  ? dispatchFailure(error.value).message
                  : unavailable().message;
                return Effect.fail(
                  failure(
                    "operation_failed",
                    `Unable to re-point the thread at the worktree: ${reason}`,
                  ),
                );
              }),
            );
        }).pipe(
          // Do not remove on interruption alone; the thread binding may already have committed.
          Effect.onError((cause) =>
            Cause.hasInterruptsOnly(cause) ? Effect.void : removeCreatedWorktree,
          ),
        );

        const bound = yield* recheckAndBind;
        const continuationRun = bound.storedEvents.find(
          ({ event }) =>
            event.type === "run.created" &&
            event.payload.userMessageId === ids.continuationMessageId,
        )?.event;
        const continuation: WorktreeMcpContinuationStatus =
          continuationRun?.type === "run.created"
            ? {
                status: "scheduled",
                delivery: continuationRun.payload.status === "queued" ? "queued" : "started",
              }
            : { status: "skipped" };

        yield* vcsStatusBroadcaster
          .refreshStatus(worktreePath)
          .pipe(Effect.ignoreCause({ log: true }), Effect.forkDetach);

        let setupScript: WorktreeMcpSetupScriptStatus = { status: "skipped" };
        const setupPermission = input.runSetupScript === false ? null : yield* projectCommandsNow;
        if (setupPermission === "permitted") {
          setupScript = yield* setupScriptRunner
            .runForThread({
              threadId: scope.thread.threadId,
              projectId: projection.thread.projectId,
              projectCwd,
              worktreePath,
              canWriteCommand: projectCommandsNow.pipe(
                Effect.map((policy) => policy === "permitted"),
              ),
              project: {
                id: project.id,
                workspaceRoot: project.workspaceRoot,
                scripts: project.scripts,
              },
            })
            .pipe(
              Effect.map((result): WorktreeMcpSetupScriptStatus =>
                result.status === "started"
                  ? {
                      status: "started",
                      scriptName: result.scriptName,
                      terminalId: result.terminalId,
                    }
                  : result.status === "skipped-for-link"
                    ? { status: "skipped" }
                    : { status: "no-script" },
              ),
              reportFailed("worktree handoff setup script failed"),
            );
        }

        const result: WorktreeMcpHandoffResult = {
          worktreePath,
          branch: worktree.refName,
          baseRef,
          startedFromOrigin,
          setupScript,
          continuation,
          note: `${
            continuation.status === "scheduled"
              ? "Handoff recorded. Changing the workspace ends this provider turn. The follow-up runs in the worktree and picks up the conversation. The worktree stays after the thread is deleted."
              : "Handoff recorded. The next message runs in the worktree. The worktree stays after the thread is deleted."
          }${
            setupPermission === "agent-below-full-access"
              ? " Project setup scripts do not run for a handoff from a thread below Full access."
              : ""
          }${leftOutDetail === undefined ? "" : ` ${leftOutDetail}`}`,
        };
        return result;
      }),
    );
  });

  const handoff: WorktreeMcpService["Service"]["handoff"] = Effect.fn("WorktreeMcpService.handoff")(
    function* (callerScope, input, activeRunId) {
      yield* requireCapability(callerScope);
      const scope = yield* requireThreadScope(callerScope);
      // Acquire and register cleanup atomically so cancellation cannot strand the guard until restart.
      return yield* Effect.uninterruptibleMask((restore) =>
        Effect.suspend(() => {
          if (handoffThreadsInFlight.has(scope.thread.threadId)) {
            return Effect.fail(
              failure(
                "handoff_in_progress",
                `A worktree handoff is already in progress for thread '${scope.thread.threadId}'.`,
              ),
            );
          }
          handoffThreadsInFlight.add(scope.thread.threadId);
          return restore(performHandoff(scope, input, activeRunId)).pipe(
            Effect.ensuring(
              Effect.sync(() => handoffThreadsInFlight.delete(scope.thread.threadId)),
            ),
          );
        }),
      );
    },
  );

  const status: WorktreeMcpService["Service"]["status"] = Effect.fn("WorktreeMcpService.status")(
    function* (callerScope) {
      yield* requireCapability(callerScope);
      const scope = yield* requireThreadScope(callerScope);
      const projection = yield* loadThread(scope);
      const project = yield* loadProject(scope, projection.thread.projectId);

      const defaultStartFromOrigin = yield* readDefaultStartFromOrigin(project.id);
      const { worktreePath, branch: recordedBranch } = projection.thread;
      // The record follows HEAD only while a client watches it or at turn end; ask Git instead.
      const checkedOutBranch =
        worktreePath === null
          ? null
          : yield* gitWorkflow.currentBranch(worktreePath).pipe(Effect.orElseSucceed(() => null));
      if (
        worktreePath !== null &&
        checkedOutBranch !== null &&
        checkedOutBranch !== recordedBranch
      ) {
        // Publishing the branch lets WorktreeBranchSync update every thread on this worktree.
        yield* vcsStatusBroadcaster.refreshAfterCheckout(worktreePath);
      }

      const result: WorktreeMcpStatusResult = {
        attached: worktreePath !== null,
        worktreePath,
        branch: checkedOutBranch ?? recordedBranch,
        projectWorkspaceRoot: project.workspaceRoot,
        defaultStartFromOrigin,
      };
      return result;
    },
  );

  const listRefs: WorktreeMcpService["Service"]["listRefs"] = Effect.fn(
    "WorktreeMcpService.listRefs",
  )(function* ({ worktreePath, workspaceRoot, ...refs }) {
    // Storage cleanup removes a worktree but keeps its path on the thread.
    const cwd =
      worktreePath !== null && (yield* fileSystem.exists(worktreePath))
        ? worktreePath
        : workspaceRoot;
    return yield* gitWorkflow.listRefs({ ...refs, cwd });
  });

  const mergeBackForThread: WorktreeMcpService["Service"]["mergeBackForThread"] = Effect.fn(
    "WorktreeMcpService.mergeBackForThread",
  )(function* (input) {
    if (input.threadId === undefined) {
      return yield* failure("invalid_request", "threadId is required to merge a worktree back.");
    }
    const projection = yield* loadThreadById(input.threadId);
    if (projection.thread.archivedAt !== null) {
      return yield* failure(
        "invalid_request",
        `Thread '${input.threadId}' is archived and cannot merge its worktree back.`,
      );
    }
    const project = yield* loadProjectById(input.threadId, projection.thread.projectId);
    const worktreePath = projection.thread.worktreePath;
    const sourceBranch = projection.thread.branch;
    if (worktreePath === null || sourceBranch === null) {
      return yield* failure(
        "invalid_request",
        `Thread '${input.threadId}' is not attached to a worktree branch.`,
      );
    }
    if (worktreePath === project.workspaceRoot) {
      return yield* failure(
        "invalid_request",
        "Cannot merge the main project checkout into itself.",
      );
    }
    if (!(yield* fileSystem.exists(worktreePath).pipe(Effect.orElseSucceed(() => false)))) {
      return yield* failure(
        "invalid_request",
        `Worktree path '${worktreePath}' does not exist on disk.`,
      );
    }

    let targetBranch = input.targetBranch;
    if (targetBranch === undefined && projection.thread.lineage.parentThreadId !== null) {
      const parentBranch = yield* loadThreadById(projection.thread.lineage.parentThreadId).pipe(
        Effect.map((parent) => parent.thread.branch),
        Effect.orElseSucceed(() => null),
      );
      if (parentBranch !== null && parentBranch !== sourceBranch) {
        targetBranch = parentBranch;
      }
    }
    if (targetBranch === undefined) {
      const mainStatus = yield* gitWorkflow
        .localStatus({ cwd: project.workspaceRoot })
        .pipe(asOperationFailed("Unable to inspect target repository branch"));
      if (mainStatus.refName === null) {
        return yield* failure(
          "invalid_request",
          "Could not determine target branch from main checkout; pass `targetBranch` explicitly.",
        );
      }
      targetBranch = mainStatus.refName;
    }
    if (targetBranch === sourceBranch) {
      return yield* failure(
        "invalid_request",
        `Target branch '${targetBranch}' is the same as the worktree branch.`,
      );
    }

    const checkIdle = (cwd: string) =>
      assertCheckoutIdle("WorktreeMcpService.mergeBack", cwd).pipe(
        Effect.provideService(GitWorkflowService.GitWorkflowService, gitWorkflow),
        Effect.provideService(ProjectService.ProjectService, projects),
        Effect.provideService(ThreadManagementService.ThreadManagementService, threadManagement),
        Effect.provideService(TaskFolders.TaskFolders, taskFolders),
        Effect.provideService(FileSystem.FileSystem, fileSystem),
        Effect.provideService(Path.Path, path),
        Effect.mapError((error) => failure("invalid_request", errorMessage(error))),
      );
    yield* checkIdle(project.workspaceRoot);
    yield* checkIdle(worktreePath);

    const merged = yield* gitWorkflow
      .mergeWorktreeBranch({
        targetCwd: project.workspaceRoot,
        childCwd: worktreePath,
        targetBranch,
        sourceBranch,
        ...(input.squash === undefined ? {} : { squash: input.squash }),
        ...(input.removeWorktree === undefined ? {} : { removeWorktree: input.removeWorktree }),
      })
      .pipe(Effect.mapError((error) => failure("invalid_request", errorMessage(error))));

    yield* Effect.all(
      [
        vcsStatusBroadcaster.refreshStatus(project.workspaceRoot),
        vcsStatusBroadcaster.refreshStatus(worktreePath),
      ],
      { discard: true },
    ).pipe(Effect.ignoreCause({ log: true }));

    const message =
      merged.status === "conflict"
        ? `Merge from '${sourceBranch}' into '${targetBranch}' hit conflicts in ${merged.conflictedFiles.length} file(s); merge was aborted cleanly so you can resolve them in '${worktreePath}'.`
        : merged.status === "nothing_to_merge"
          ? `No new commits on '${sourceBranch}' ahead of '${targetBranch}'.`
          : `Merged '${sourceBranch}' into '${targetBranch}' (${merged.mergedCommitSha ?? "ok"})${
              merged.removedWorktree ? " and removed temporary worktree." : "."
            }`;

    return {
      status: merged.status,
      targetBranch,
      sourceBranch,
      mergedCommitSha: merged.mergedCommitSha,
      conflictedFiles: merged.conflictedFiles,
      removedWorktree: merged.removedWorktree,
      message,
    } satisfies WorktreeMcpMergeBackResult;
  });

  const authorizeThreadMutation = Effect.fnUntraced(function* (
    callerScope: McpInvocationScope,
    targetThreadId: ThreadId,
  ) {
    const threadScope = yield* requireThreadScope(callerScope);
    const caller = yield* loadThreadById(threadScope.thread.threadId);
    if (caller.thread.interactionMode !== "default") {
      return yield* failure(
        "capability_denied",
        "Plan-mode threads cannot merge worktrees or remove worktrees from disk.",
      );
    }
    const fenced =
      (caller.thread.linkOrigin !== undefined && linkOriginIsFenced(caller.thread.linkOrigin)
        ? caller.thread.linkOrigin
        : undefined) ?? fencingLinkOrigin({ scope: callerScope, caller: undefined });
    if (fenced !== undefined) {
      return yield* failure(
        "capability_denied",
        "Fenced peer-link threads cannot modify the host main checkout or run workspace-wide worktree cleanup.",
      );
    }
    if (targetThreadId !== caller.thread.id) {
      const target = yield* loadThreadById(targetThreadId);
      if (
        target.thread.lineage.rootThreadId !== caller.thread.lineage.rootThreadId ||
        target.thread.projectId !== caller.thread.projectId
      ) {
        return yield* failure(
          "capability_denied",
          "Threads can only merge or clean up worktrees within their own thread lineage and project.",
        );
      }
    }
    const hooksPermitted =
      TaskFolders.projectCommandsForAgent(
        caller.thread.linkOrigin,
        caller.thread,
        maxRuntimeMode,
      ) === "permitted";
    return (
      hooksPermitted ? { _tag: "all" } : { _tag: "none" }
    ) as GitVcsDriver.RepositoryHooksPolicy;
  });

  const mergeBack: WorktreeMcpService["Service"]["mergeBack"] = Effect.fn(
    "WorktreeMcpService.mergeBack",
  )(function* (callerScope, input) {
    yield* requireCapability(callerScope);
    const threadId = input.threadId ?? callerScope.thread?.threadId;
    if (threadId === undefined) {
      return yield* failure(
        "thread_credential_required",
        "Pass `threadId` when calling `t3_worktree_merge_back` from outside a thread.",
      );
    }
    const hooksPolicy = yield* authorizeThreadMutation(callerScope, threadId);
    return yield* mergeBackForThread({ ...input, threadId }).pipe(
      Effect.provideService(GitVcsDriver.RepositoryHooks, hooksPolicy),
    );
  });

  const cleanupEmptyForThread: WorktreeMcpService["Service"]["cleanupEmptyForThread"] = Effect.fn(
    "WorktreeMcpService.cleanupEmptyForThread",
  )(function* (input) {
    if (input.threadId === undefined) {
      return yield* failure(
        "invalid_request",
        "threadId is required to locate the workspace for worktree cleanup.",
      );
    }
    const projection = yield* loadThreadById(input.threadId);
    const project = yield* loadProjectById(input.threadId, projection.thread.projectId);
    const snapshot = yield* threadManagement
      .getShellSnapshot({ projectId: project.id })
      .pipe(asOperationFailed("Unable to inspect active project threads"));
    const activeWorktreePaths = new Set<string>(
      [
        ...snapshot.threads.filter((thread) => thread.worktreePath !== null),
        ...snapshot.archivedThreads.filter(
          (thread) =>
            ((thread.activityRunStatus ?? null) !== null || thread.activeRunId !== null) &&
            thread.worktreePath !== null,
        ),
      ].map((thread) => thread.worktreePath!),
    );
    const result = yield* gitWorkflow
      .cleanupEmptyWorktrees({
        cwd: project.workspaceRoot,
        activeWorktreePaths,
        ...(input.dryRun === undefined ? {} : { dryRun: input.dryRun }),
      })
      .pipe(asOperationFailed("Unable to clean up empty worktrees"));

    return result satisfies WorktreeMcpCleanupEmptyResult;
  });

  const cleanupEmpty: WorktreeMcpService["Service"]["cleanupEmpty"] = Effect.fn(
    "WorktreeMcpService.cleanupEmpty",
  )(function* (callerScope, input) {
    yield* requireCapability(callerScope);
    const threadId = input.threadId ?? callerScope.thread?.threadId;
    if (threadId === undefined) {
      return yield* failure(
        "thread_credential_required",
        "Pass `threadId` when calling `t3_worktree_cleanup_empty` from outside a thread.",
      );
    }
    const hooksPolicy = yield* authorizeThreadMutation(callerScope, threadId);
    return yield* cleanupEmptyForThread({ ...input, threadId }).pipe(
      Effect.provideService(GitVcsDriver.RepositoryHooks, hooksPolicy),
    );
  });

  return WorktreeMcpService.of({
    handoff,
    status,
    listRefs,
    mergeBack,
    mergeBackForThread,
    cleanupEmpty,
    cleanupEmptyForThread,
  });
});

export const layer: Layer.Layer<
  WorktreeMcpService,
  never,
  | SecureRandom.SecureRandom
  | FileSystem.FileSystem
  | Path.Path
  | ThreadManagementService.ThreadManagementService
  | ProjectService.ProjectService
  | ServerSettings.ServerSettingsService
  | GitWorkflowService.GitWorkflowService
  | ProjectSetupScriptRunner.ProjectSetupScriptRunner
  | VcsStatusBroadcaster.VcsStatusBroadcaster
  | TaskFolders.TaskFolders
> = Layer.effect(WorktreeMcpService, make);
