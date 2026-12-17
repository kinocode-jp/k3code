import {
  isOrchestrationV2WorkActive,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import { NOTIFY_TEXT_MAX_CHARS, NOTIFY_TITLE_MAX_CHARS } from "@t3tools/shared/notify";
import { isPullRequestWatchTask } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";

import type { AgentAwarenessThread } from "../orchestration-v2/ProjectionStore.ts";

export type ThreadNotificationAlertKind = "approval" | "input" | "completed" | "failed";

export interface ExtractedNotificationContent {
  readonly title?: string | undefined;
  readonly text?: string | undefined;
  readonly requestId?: string | undefined;
  readonly questionId?: string | undefined;
}

export function replyableInputId(thread: Pick<AgentAwarenessThread, "pendingRuntimeRequest">) {
  const request = thread.pendingRuntimeRequest;
  return request?.kind === "user_input" && !request.userOnly ? request.id : undefined;
}

const ACTIVE_RUN_STATUSES = new Set(["queued", "preparing", "starting", "running", "waiting"]);

function truncateChars(value: string, maxChars: number): string | undefined {
  const normalized = value.replace(/\s+/gu, " ").trim();
  if (normalized.length === 0) return undefined;
  const chars = [...normalized];
  if (chars.length <= maxChars) return normalized;
  return `${chars
    .slice(0, Math.max(1, maxChars - 1))
    .join("")
    .trimEnd()}…`;
}

/** Lightly strips markdown formatting so notification previews read cleanly on a lock screen. */
function summarizeMarkdown(raw: string, maxChars: number): string | undefined {
  const cleaned = raw
    .replace(/```[\s\S]*?```/gu, " ")
    .replace(/`([^`]+)`/gu, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/gu, "$1")
    .replace(/^#{1,6}\s+/gmu, "")
    .replace(/^[-*+]\s+/gmu, "")
    .replace(/[*_~>]+/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
  return truncateChars(cleaned, maxChars);
}

function isPersistentDynamicTool(item: OrchestrationV2TurnItem): boolean {
  return (
    item.type === "dynamic_tool" &&
    typeof item.input === "object" &&
    item.input !== null &&
    !Array.isArray(item.input) &&
    Reflect.get(item.input, "persistent") === true
  );
}

/**
 * Returns true while the thread still has live or queued work, streaming output, or an active
 * monitor / subagent / background task, so completion alerts wait until the thread truly finishes.
 */
export function isThreadStillWorkingForNotification(
  thread: Pick<AgentAwarenessThread, "pendingBackgroundTasks" | "pendingRuntimeRequest">,
  projection: OrchestrationV2ThreadProjection | null,
): boolean {
  if (thread.pendingRuntimeRequest !== null) return true;
  for (const task of thread.pendingBackgroundTasks ?? []) {
    if (task.awaited === true) return true;
    if (task.kind === "subagent" || task.kind === "background_task") return true;
    // Non-PR monitors (log watchers, build monitors, etc.) wake the agent with more work later.
    if (task.kind === "monitor" && !isPullRequestWatchTask(task)) return true;
  }
  if (projection === null) return false;
  if (projection.runs.some((run) => ACTIVE_RUN_STATUSES.has(run.status))) {
    return true;
  }
  if (projection.messages.some((message) => message.role === "assistant" && message.streaming)) {
    return true;
  }
  for (const item of projection.turnItems) {
    if (!isOrchestrationV2WorkActive(item.status)) continue;
    if (item.type === "subagent") return true;
    if (item.type === "dynamic_tool" && !isPersistentDynamicTool(item)) return true;
    if (item.type === "command_execution" && item.monitor === true) return true;
  }
  return false;
}

function formatQuestionSummary(
  item: Extract<OrchestrationV2TurnItem, { readonly type: "user_input_request" }>,
): { readonly text?: string | undefined; readonly questionId?: string | undefined } {
  const first = item.questions[0];
  if (!first) return {};
  const parts: Array<string> = [];
  if (first.header.trim().length > 0 && first.header.trim() !== first.question.trim()) {
    parts.push(`[${first.header.trim()}]`);
  }
  parts.push(first.question.trim());
  if (first.options.length > 0) {
    const labels = first.options
      .slice(0, 3)
      .map((option) => option.label.trim())
      .filter((label) => label.length > 0);
    if (labels.length > 0) {
      parts.push(`(${labels.join(" / ")})`);
    }
  }
  if (item.questions.length > 1) {
    parts.push(`+${item.questions.length - 1}`);
  }
  return {
    text: truncateChars(parts.join(" "), NOTIFY_TEXT_MAX_CHARS),
    questionId: first.id,
  };
}

/**
 * Extracts a concise E2E-safe notification title, body summary/question, and reply metadata from
 * the thread snapshot and projection.
 */
export function extractNotificationContent(
  kind: ThreadNotificationAlertKind,
  thread: Pick<AgentAwarenessThread, "title" | "pendingRuntimeRequest">,
  projection: OrchestrationV2ThreadProjection | null,
): ExtractedNotificationContent {
  const title = truncateChars(thread.title, NOTIFY_TITLE_MAX_CHARS);
  const pendingId = thread.pendingRuntimeRequest?.id;

  if (kind === "input") {
    const inputId = replyableInputId(thread);
    if (!inputId) return { title };
    const requestItem = projection?.turnItems.findLast(
      (item): item is Extract<OrchestrationV2TurnItem, { readonly type: "user_input_request" }> =>
        item.type === "user_input_request" && item.requestId === inputId,
    );
    if (requestItem !== undefined) {
      const formatted = formatQuestionSummary(requestItem);
      return {
        title,
        text: formatted.text,
        requestId: requestItem.requestId,
        questionId: formatted.questionId,
      };
    }
    return { title, requestId: inputId };
  }

  if (kind === "approval") {
    const approvalItem = projection?.turnItems.findLast(
      (item): item is Extract<OrchestrationV2TurnItem, { readonly type: "approval_request" }> =>
        item.type === "approval_request" &&
        (pendingId === undefined || item.requestId === pendingId),
    );
    const approvalText =
      approvalItem?.prompt ?? approvalItem?.reason ?? approvalItem?.appName ?? approvalItem?.title;
    return {
      title,
      text: approvalText ? truncateChars(approvalText, NOTIFY_TEXT_MAX_CHARS) : undefined,
      ...(pendingId === undefined ? {} : { requestId: pendingId }),
    };
  }

  if (kind === "failed") {
    const errorItem = projection?.turnItems.findLast(
      (item): item is Extract<OrchestrationV2TurnItem, { readonly type: "error" }> =>
        item.type === "error",
    );
    const errorText = errorItem?.failure.message ?? errorItem?.title;
    return {
      title,
      text: errorText ? truncateChars(errorText, NOTIFY_TEXT_MAX_CHARS) : undefined,
    };
  }

  // kind === "completed": summarize the latest completed assistant message.
  const latestAssistant = projection?.messages.findLast(
    (message) =>
      message.role === "assistant" && !message.streaming && message.text.trim().length > 0,
  );
  return {
    title,
    text: latestAssistant
      ? summarizeMarkdown(latestAssistant.text, NOTIFY_TEXT_MAX_CHARS)
      : undefined,
  };
}
