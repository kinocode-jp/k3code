import type {
  Bot,
  BotId,
  EnvironmentId,
  ModelSelection,
  ProjectIconOverride,
  ProjectId,
  RuntimeMode,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../../state/atom-registry";

export type BotCreateMode = "blank" | "template" | "inherit";

export type BotDraftIcon =
  | { readonly kind: "override"; readonly icon: ProjectIconOverride }
  | {
      readonly kind: "upload";
      readonly filename: string;
      readonly contentBase64: string;
      readonly previewUri?: string | undefined;
    };

/**
 * The bot form, kept in an atom so it survives while the model picker is open on top of it. A
 * model or mode left null follows the defaults of the project the bot works in.
 */
export type BotDraft = {
  readonly environmentId: EnvironmentId;
  /** Null while a new bot is being made. */
  readonly botId: BotId | null;
  readonly createMode: BotCreateMode;
  readonly templateId: string | null;
  readonly name: string;
  readonly purpose: string;
  /** A project whose folder the bot also works in; null for its own folder only. */
  readonly folderProjectId: ProjectId | null;
  readonly modelSelection: ModelSelection | null;
  /** Options changed without picking a model; they apply only while that model is shown. */
  readonly optionSelection: ModelSelection | null;
  readonly runtimeMode: RuntimeMode | null;
  readonly inheritFromBotId: BotId | null;
  readonly inheritSoul: boolean;
  readonly inheritMemory: boolean;
  readonly inheritSkills: boolean;
  readonly iconDraft: BotDraftIcon | null;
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
    initial.createMode !== current.createMode ||
    initial.templateId !== current.templateId ||
    initial.name !== current.name ||
    initial.purpose !== current.purpose ||
    initial.folderProjectId !== current.folderProjectId ||
    JSON.stringify(initial.modelSelection) !== JSON.stringify(current.modelSelection) ||
    JSON.stringify(initial.optionSelection) !== JSON.stringify(current.optionSelection) ||
    initial.runtimeMode !== current.runtimeMode ||
    initial.inheritFromBotId !== current.inheritFromBotId ||
    initial.inheritSoul !== current.inheritSoul ||
    initial.inheritMemory !== current.inheritMemory ||
    initial.inheritSkills !== current.inheritSkills ||
    JSON.stringify(initial.iconDraft) !== JSON.stringify(current.iconDraft)
  );
}

export function emptyBotDraft(environmentId: EnvironmentId): BotDraft {
  return {
    environmentId,
    botId: null,
    createMode: "blank",
    templateId: null,
    name: "",
    purpose: "",
    folderProjectId: null,
    modelSelection: null,
    optionSelection: null,
    runtimeMode: null,
    inheritFromBotId: null,
    inheritSoul: true,
    inheritMemory: true,
    inheritSkills: true,
    iconDraft: null,
  };
}

export function editBotDraft(environmentId: EnvironmentId, bot: Bot): BotDraft {
  return {
    environmentId,
    botId: bot.id,
    createMode: "blank",
    templateId: null,
    name: bot.name,
    purpose: bot.purpose ?? "",
    folderProjectId: null,
    modelSelection: null,
    optionSelection: null,
    runtimeMode: null,
    inheritFromBotId: null,
    inheritSoul: false,
    inheritMemory: false,
    inheritSkills: false,
    iconDraft: null,
  };
}

export type BotPageId = "home" | "history" | "automations" | "memory" | "settings";
