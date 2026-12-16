import { useNavigate } from "@tanstack/react-router";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { threadAttention } from "@t3tools/client-runtime/state/thread-list";
import { AuthTerminalOperateScope, type EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useProjects, useQuietThreadShells } from "~/state/entities";
import {
  useEnvironment,
  useConnectedEnvironmentIds,
  useEnvironmentIdentities,
} from "~/state/environments";
import { useEnvironmentScope, readEnvironmentScope } from "~/state/session";
import { useKnownTerminalSessions } from "~/state/terminalSessions";
import { terminalEnvironment } from "~/state/terminal";
import { useAtomCommand } from "~/state/use-atom-command";
import { requestConfirmDialog } from "~/confirmDialog";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { buildThreadRouteParams } from "~/threadRoutes";
import type { ToolPopout } from "~/threadPopoutStore";
import { useTerminalUiStateStore } from "~/terminalUiStateStore";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { Button } from "./ui/button";
import { UsageLimitsSection } from "./usage/UsageLimits";
import { DetachedPanel } from "./DetachedPanel";

function TerminalList({ environmentId, label }: { environmentId: EnvironmentId; label: string }) {
  const gt = useGT();
  const view = useOwnerWindow();
  const sessions = useKnownTerminalSessions({ environmentId, threadId: null });
  const operate = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const canClose =
    useEnvironment(environmentId)?.serverConfig?.environment.capabilities.exitedTerminalCleanup ===
      true && operate;
  const close = useAtomCommand(terminalEnvironment.close, "terminal close");
  const [pending, setPending] = useState(false);
  const finished = (sessions ?? []).filter((s) => s.state.summary?.status === "exited");
  async function cleanup() {
    if (!finished.length || pending || !canClose) return;
    setPending(true);
    const ok = await requestConfirmDialog(
      gt`Clear the history of these exited terminals? ${{ names: finished.map((s) => s.state.summary?.label || s.target.terminalId).join(", ") }}`,
      { variant: "destructive" },
      view,
    );
    if (ok)
      for (const { target, state } of finished) {
        if (!state.summary) continue;
        if (view.closed || !readEnvironmentScope(environmentId, AuthTerminalOperateScope)) break;
        const { threadId, terminalId } = target;
        const result = await close({
          environmentId,
          input: {
            threadId,
            terminalId,
            deleteHistory: true,
            expectedExitedAt: state.summary.updatedAt,
          },
        });
        if (result._tag !== "Success") continue;
        const ref = scopeThreadRef(environmentId, threadId);
        const panel = useRightPanelStore.getState();
        const surface = selectThreadRightPanelState(panel.byThreadKey, ref).surfaces.find(
          (s) => s.kind === "terminal" && s.terminalIds.includes(terminalId),
        );
        if (surface) panel.closeTerminal(ref, surface.id, terminalId);
        useTerminalUiStateStore.getState().closeTerminal(ref, terminalId);
      }
    setPending(false);
  }
  if (!sessions?.length) return null;
  return (
    <section className="space-y-1 border-t border-border py-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="truncate text-sm font-medium">{label}</h3>
        {canClose && finished.length > 0 ? (
          <Button size="xs" variant="outline" disabled={pending} onClick={() => void cleanup()}>
            {gt`Clear exited terminals`} ({finished.length})
          </Button>
        ) : null}
      </div>
      {sessions.map(({ state: { summary }, target }) => (
        <div
          key={JSON.stringify([target.threadId, target.terminalId])}
          className="flex gap-3 py-1 text-xs"
        >
          <span className="min-w-0 flex-1 truncate">
            {summary?.label || target.terminalId} · {summary?.cwd}
          </span>
          <span className="text-muted-foreground">
            {summary?.status === "exited"
              ? gt`Exited`
              : summary?.status === "error"
                ? gt`Error`
                : summary?.hasRunningSubprocess
                  ? gt`Running`
                  : gt`Open`}
          </span>
        </div>
      ))}
    </section>
  );
}

function Resources() {
  const gt = useGT();
  const navigate = useNavigate();
  const ids = useConnectedEnvironmentIds();
  const environments = useEnvironmentIdentities();
  const minute = useNowMinute();
  return (
    <div className="flex-1 space-y-5 overflow-auto p-4">
      <section className="space-y-3">
        <h2 className="text-sm font-semibold">{gt`Account usage`}</h2>
        <UsageLimitsSection
          selectedEnvironmentIds={new Set(ids)}
          hiddenProviders={new Set()}
          now={Date.parse(minute + ":00.000Z")}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => void navigate({ to: "/usage" })}
          >{gt`Usage details`}</Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void navigate({
                to: "/settings/providers",
                hash: "provider-fallback-on-error",
                hashScrollIntoView: false,
                state: { settingsTargetHighlight: true },
              })
            }
          >{gt`Automatic fallback`}</Button>
        </div>
      </section>
      <section className="space-y-3">
        <h2 className="text-sm font-semibold">{gt`Cleanup and background activity`}</h2>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void navigate({
                to: "/settings/worktrees",
                hash: "storage-worktrees",
                hashScrollIntoView: false,
                state: { settingsTargetHighlight: true },
              })
            }
          >{gt`Worktree cleanup`}</Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void navigate({
                to: "/settings/maintenance",
                hash: "background-activity",
                hashScrollIntoView: false,
                state: { settingsTargetHighlight: true },
              })
            }
          >{gt`Maintenance`}</Button>
        </div>
        {environments
          .filter((e) => ids.includes(e.environmentId))
          .map((e) => (
            <TerminalList key={e.environmentId} environmentId={e.environmentId} label={e.label} />
          ))}
      </section>
    </div>
  );
}

function Activity({ attention }: { attention: boolean }) {
  const gt = useGT();
  const navigate = useNavigate();
  const now = useNowMinute() + ":00.000Z";
  const projects = useProjects();
  const environments = useEnvironmentIdentities();
  const names = new Map(projects.map((p) => [p.environmentId + ":" + p.id, p.title]));
  const rows = useQuietThreadShells()
    .flatMap((t) => {
      if (t.archivedAt || t.deletedAt) return [];
      const reason = threadAttention(t, now);
      const active =
        threadRuntimeIsActive(t.runtime) || t.remoteWorking || t.pendingBackgroundTasks.length > 0;
      if (!reason && (attention || !active)) return [];
      const ref = scopeThreadRef(t.environmentId, t.id);
      return [
        {
          ref,
          reason,
          title: t.title,
          project: names.get(t.environmentId + ":" + t.projectId),
          provider: t.providerInstanceId,
        },
      ];
    })
    .sort((a, b) => Number(!!b.reason) - Number(!!a.reason));
  return (
    <div className="flex-1 overflow-y-auto p-2">
      {rows.length === 0 ? (
        <div className="grid h-full place-content-center p-4 text-sm text-muted-foreground">
          {attention ? gt`Nothing needs your attention` : gt`No agents running or waiting`}
        </div>
      ) : null}
      {rows.map(({ ref, reason, title, project, provider }) => (
        <button
          type="button"
          key={scopedThreadKey(ref)}
          className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-muted"
          onClick={() =>
            void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) })
          }
        >
          <span
            className={
              reason
                ? "size-2 shrink-0 rounded-full bg-warning"
                : "size-2 shrink-0 rounded-full bg-success"
            }
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{title || gt`Thread`}</span>
            <span className="block truncate text-xs text-muted-foreground">
              {environments.find((e) => e.environmentId === ref.environmentId)?.label} · {project} ·{" "}
              {provider}
            </span>
          </span>
          <span className="shrink-0 text-xs">
            {reason === "approval"
              ? gt`Approval`
              : reason === "question"
                ? gt`Question`
                : reason === "failed"
                  ? gt`Failed`
                  : gt`Running`}
          </span>
        </button>
      ))}
    </div>
  );
}

export default function PopoutTools({ popout }: { popout: ToolPopout }) {
  const { destination } = popout;
  if (destination.kind === "panel") return <DetachedPanel name={popout.name} {...destination} />;
  if (destination.kind === "resources") return <Resources />;
  return <Activity attention={destination.kind === "attention"} />;
}
