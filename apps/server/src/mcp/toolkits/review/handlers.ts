import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as Project from "../../../project/ProjectService.ts";
import * as CodeReviewService from "../../../review/CodeReviewService.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { readThread, unavailable } from "../../threadAccess.ts";
import { ReviewToolkit } from "./tools.ts";

const handlers = {
  t3_code_review: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const {
        projection: { thread },
      } = yield* readThread(input.threadId);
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
