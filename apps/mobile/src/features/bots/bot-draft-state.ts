import type {
  BotId,
  EnvironmentId,
  ModelSelection,
  ProjectId,
  RuntimeMode,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../../state/atom-registry";

/**
 * The bot form, kept in an atom so it survives while the model picker is open on top of it. A
 * model or mode left null follows the defaults of the project the bot works in.
 */
export type BotDraft = {
  readonly environmentId: EnvironmentId;
  /** Null while a new bot is being made. */
  readonly botId: BotId | null;
  readonly templateId: string | null;
  readonly name: string;
  readonly purpose: string;
  /** A project whose folder the bot also works in; null for its own folder only. */
  readonly folderProjectId: ProjectId | null;
  readonly modelSelection: ModelSelection | null;
  readonly runtimeMode: RuntimeMode | null;
};

type BotDraftSession = {
  readonly initial: BotDraft;
  readonly current: BotDraft;
};

export const botDraftSessionAtom = Atom.make<BotDraftSession | null>(null).pipe(Atom.keepAlive);

export function startBotDraft(draft: BotDraft): void {
  appAtomRegistry.set(botDraftSessionAtom, { initial: draft, current: draft });
}

export function updateBotDraft(update: (draft: BotDraft) => BotDraft): void {
  const session = appAtomRegistry.get(botDraftSessionAtom);
  if (session === null) return;
  appAtomRegistry.set(botDraftSessionAtom, { ...session, current: update(session.current) });
}

export function clearBotDraft(): void {
  appAtomRegistry.set(botDraftSessionAtom, null);
}

export function botDraftHasChanges(session: BotDraftSession | null): boolean {
  if (session === null) return false;
  const { initial, current } = session;
  return (
    initial.templateId !== current.templateId ||
    initial.name !== current.name ||
    initial.purpose !== current.purpose ||
    initial.folderProjectId !== current.folderProjectId ||
    JSON.stringify(initial.modelSelection) !== JSON.stringify(current.modelSelection) ||
    initial.runtimeMode !== current.runtimeMode
  );
}

export function emptyBotDraft(environmentId: EnvironmentId): BotDraft {
  return {
    environmentId,
    botId: null,
    templateId: null,
    name: "",
    purpose: "",
    folderProjectId: null,
    modelSelection: null,
    runtimeMode: null,
  };
}
