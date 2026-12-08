import { linkOriginIsFenced, OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as Project from "../../../project/ProjectService.ts";
import * as CodeReviewService from "../../../review/CodeReviewService.ts";
import { fencingLinkOrigin } from "../../linkOrigin.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { readThread, unavailable } from "../../threadAccess.ts";
import { ReviewToolkit } from "./tools.ts";

const handlers = {
  t3_code_review: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const callerScope = yield* McpInvocationContext.requireThreadScope(scope, "t3_code_review");
      const {
        projection: { thread: callerThread },
      } = yield* readThread(callerScope.thread.threadId);
      const {
        projection: { thread },
      } =
        input.threadId === undefined || input.threadId === callerScope.thread.threadId
          ? { projection: { thread: callerThread } }
          : yield* readThread(input.threadId);
      if (thread.id !== callerThread.id) {
        const fenced =
          callerThread.linkOrigin !== undefined && linkOriginIsFenced(callerThread.linkOrigin)
            ? callerThread.linkOrigin
            : fencingLinkOrigin({ scope, caller: undefined });
        if (fenced !== undefined && thread.linkOrigin?.sessionId !== fenced.sessionId) {
          return yield* new OrchestratorMcpFailure({
            code: "capability_denied",
            message: "Cannot run code review on a thread started outside the current link.",
          });
        }
        if (
          thread.projectId !== callerThread.projectId ||
          thread.lineage.rootThreadId !== callerThread.lineage.rootThreadId
        ) {
          return yield* new OrchestratorMcpFailure({
            code: "capability_denied",
            message: "Cannot run code review on a thread outside the current workspace lineage.",
          });
        }
      }
      const projects = yield* Project.ProjectService;
      const project = yield* projects.getById(thread.projectId).pipe(Effect.mapError(unavailable));
      if (Option.isNone(project)) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "The project was not found.",
        });
      }
      const cwd = thread.worktreePath ?? project.value.workspaceRoot;
      const service = yield* CodeReviewService.CodeReviewService;
      return yield* service.runCodeReview({
        cwd,
        projectId: thread.projectId,
        ...(input.mode !== undefined ? { mode: input.mode } : {}),
        ...(input.baseRef !== undefined ? { baseRef: input.baseRef } : {}),
        ...(input.headRef !== undefined ? { headRef: input.headRef } : {}),
        ...(input.verify !== undefined ? { verify: input.verify } : {}),
      });
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof ReviewToolkit.tools>;

export const layer = McpToolAccess.toLayer(ReviewToolkit, handlers);
