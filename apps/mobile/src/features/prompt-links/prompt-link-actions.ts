import { type M } from "gt-react-native";
import { getMessages } from "gt-react-native";
import * as Dialog from "../../components/ui/Dialog";
import { buildNewThreadLink, type LinkedPrompt } from "@t3tools/shared/promptLinks";
import Constants from "expo-constants";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import { configuredHostedAppUrl } from "../../lib/hostedApp";

import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import {
  getComposerDraftSnapshot,
  replaceComposerDraftAttachments,
  setComposerDraftText,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import { linkedThreadDraftAction, promptLinkNotice } from "./prompt-link-model";

export function showPromptLinkNotice(m: M, notice: string): void {
  Dialog.alert(m(msg("Prompt from a link")), notice);
}

function replaceDraftWithPrompt(draftKey: string, text: string): void {
  replaceComposerDraftAttachments(draftKey, []);
  setComposerDraftText(draftKey, text);
}

export async function applyLinkedPromptToThreadDraft(
  draftKey: string,
  prompt: LinkedPrompt,
): Promise<void> {
  const m = await getMessages();
  try {
    await waitForComposerDraftsLoaded();
  } catch {
    Dialog.alert(
      m(msg("Could not open link")),
      m(msg("Drafts could not be loaded, so the prompt was not added.")),
    );
    return;
  }
  const notice = promptLinkNotice({ hiddenCharacters: prompt.hiddenCharacters }, m);
  const draft = getComposerDraftSnapshot(draftKey);
  const action = linkedThreadDraftAction(draft.text, prompt.text, draft.attachments.length > 0);
  if (action !== "ask") {
    if (action === "fill") replaceDraftWithPrompt(draftKey, prompt.text);
    showPromptLinkNotice(m, notice);
    return;
  }
  Dialog.alert(m(msg("Linked prompt ready. Replace draft?")), notice, [
    { text: m(msg("Keep mine")), style: "cancel" },
    {
      text: m(msg({ context: "verb, replaces the draft" })`Replace`),
      onPress: () => replaceDraftWithPrompt(draftKey, prompt.text),
    },
  ]);
}

export async function copyPromptLink(prompt: string): Promise<void> {
  // Without a hosted app the link is this app's own scheme link, such as k3code://new.
  // The app's own scheme comes first; `k3relay` after it is only for pairing links.
  const configured = Constants.expoConfig?.scheme;
  const scheme = Array.isArray(configured) ? configured[0] : configured;
  const link = buildNewThreadLink({
    prompt,
    origin: configuredHostedAppUrl(),
    ...(scheme === undefined ? {} : { scheme }),
  });
  if (!(await tryCopyTextWithHaptic(link, { target: "prompt link" }))) {
    Dialog.alert(m(msg("Could not copy")), m(msg("Try again.")));
  }
}
