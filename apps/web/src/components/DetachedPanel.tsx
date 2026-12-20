import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { type ScopedThreadRef } from "@t3tools/contracts";
import { lazy, Suspense, useEffect, useState } from "react";
import { useQuietThreadShell, useHiddenThreadKeys, useProject } from "~/state/entities";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { useEnvironmentShellStatus } from "~/state/shell";
import { isThreadRouteSnapshotAuthoritative } from "~/threadRoutes";
import { primaryServerKeybindingsAtom, serverEnvironment } from "~/state/server";
import {
  selectThreadRightPanelState,
  useRightPanelStore,
  type RightPanelSurface,
} from "~/rightPanelStore";
import { closePopout } from "~/threadPopoutStore";
import { useComposerDraftStore } from "~/composerDraftStore";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "~/terminalUiStateStore";
import { randomUUID } from "~/lib/utils";
import { MAX_TERMINALS_PER_GROUP } from "~/types";
import { useThreadTerminalActions } from "./terminal/useThreadTerminalActions";
import type { TerminalContextSelection } from "~/lib/terminalContext";
import {
  PersistentThreadTerminalDrawer,
  PersistentThreadTerminalPanel,
} from "./PersistentThreadTerminals";

const DiffPanel = lazy(() => import("./DiffPanel"));
const FilePreviewPanel = lazy(() => import("./files/FilePreviewPanel"));

function appendSelection(threadRef: ScopedThreadRef, selection: TerminalContextSelection) {
  useComposerDraftStore.getState().addTerminalContexts(threadRef, [
    {
      ...selection,
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      threadId: threadRef.threadId,
    },
  ]);
}

function Terminal({
  threadRef,
  surface,
}: {
  threadRef: ScopedThreadRef;
  surface: Extract<RightPanelSurface, { kind: "terminal" }>;
}) {
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const actions = useThreadTerminalActions(threadRef);
  const split = (direction: "horizontal" | "vertical") => {
    if (surface.terminalIds.length >= MAX_TERMINALS_PER_GROUP) return;
    actions.launchTerminal({
      place: (id) =>
        useRightPanelStore.getState().splitTerminal(threadRef, surface.id, id, direction),
    });
  };
  const close = (id: string) => {
    if (!actions.canWrite()) return;
    actions.closeTerminalSession(id);
    useTerminalUiStateStore.getState().closeTerminal(threadRef, id);
    useRightPanelStore.getState().closeTerminal(threadRef, surface.id, id);
  };
  return (
    <PersistentThreadTerminalPanel
      visible
      threadRef={threadRef}
      surface={surface}
      launchContext={null}
      keybindings={keybindings}
      onAddTerminalContext={(selection) => appendSelection(threadRef, selection)}
      onSplitTerminal={() => split("horizontal")}
      onSplitTerminalVertical={() => split("vertical")}
      onNewTerminal={() =>
        actions.launchTerminal({
          place: (id) => useRightPanelStore.getState().openTerminal(threadRef, id),
        })
      }
      onActiveTerminalChange={(id) =>
        useRightPanelStore.getState().activateTerminal(threadRef, surface.id, id)
      }
      onCloseTerminal={close}
    />
  );
}

export function DetachedPanel({
  threadRef,
  surfaceId,
  name,
}: {
  threadRef: ScopedThreadRef;
  surfaceId: string;
  name: string;
}) {
  const shell = useQuietThreadShell(threadRef);
  const project = useProject(shell ? scopeProjectRef(shell.environmentId, shell.projectId) : null);
  const surface = useRightPanelStore((s) =>
    selectThreadRightPanelState(s.byThreadKey, threadRef).surfaces.find(
      (item) => item.id === surfaceId,
    ),
  );
  const status = useEnvironmentShellStatus(threadRef.environmentId);
  const hidden = useHiddenThreadKeys().has(threadKey(threadRef));
  const drawer = surfaceId === "drawer";
  const drawerOpen = useTerminalUiStateStore(
    (s) =>
      drawer && selectThreadTerminalUiState(s.terminalUiStateByThreadKey, threadRef).terminalOpen,
  );
  const gone =
    (drawer ? !drawerOpen : !surface) ||
    hidden ||
    !!shell?.deletedAt ||
    !!shell?.archivedAt ||
    (!shell && isThreadRouteSnapshotAuthoritative(status));
  const config = useAtomValue(serverEnvironment.configValueAtom(threadRef.environmentId));
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const [pending, setPending] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 元のタブが閉じられたら OS の窓も解放する
  useEffect(() => {
    if (gone) closePopout(name);
  }, [gone, name]);
  if (gone || !shell || !project) return null;
  if (drawer)
    return (
      <PersistentThreadTerminalDrawer
        active
        detached
        threadRef={threadRef}
        threadId={threadRef.threadId}
        composerHeight={0}
        launchContext={null}
        keybindings={keybindings}
        onTerminalOpenChange={(open) => {
          if (!open) window.close();
        }}
        toggleShortcutLabel={undefined}
        splitShortcutLabel={undefined}
        splitVerticalShortcutLabel={undefined}
        newShortcutLabel={undefined}
        closeShortcutLabel={undefined}
        onAddTerminalContext={(selection) => appendSelection(threadRef, selection)}
      />
    );
  if (!surface) return null;
  if (surface.kind === "terminal") return <Terminal threadRef={threadRef} surface={surface} />;
  if (surface.kind === "diff")
    return (
      <Suspense fallback={null}>
        <DiffPanel
          visible
          mode="embedded"
          threadRef={threadRef}
          composerDraftTarget={threadRef}
          workspaceMutationId={shell.updatedAt}
        />
      </Suspense>
    );
  if (surface.kind !== "file") return null;
  return (
    <Suspense fallback={null}>
      <FilePreviewPanel
        environmentId={threadRef.environmentId}
        cwd={shell.worktreePath ?? project.workspaceRoot}
        projectName={project.title}
        projectId={project.id}
        threadRef={threadRef}
        composerDraftTarget={threadRef}
        keybindings={keybindings}
        availableEditors={config?.availableEditors ?? []}
        openInShortcutEnabled
        relativePath={surface.relativePath}
        revealLine={surface.revealLine}
        revealRequestId={surface.revealRequestId}
        onOpenFile={(path, mode) =>
          useRightPanelStore.getState().openFile(threadRef, path, undefined, mode)
        }
        onNavigateFolder={(path, trail, keep) =>
          useRightPanelStore.getState().navigateFolder(threadRef, surface.id, path, trail, keep)
        }
        folderTrail={surface.folderTrail}
        onPendingChange={(_path, value) => setPending(value)}
        selectedFilePending={pending}
        workspaceMutationId={shell.updatedAt}
      />
    </Suspense>
  );
}
