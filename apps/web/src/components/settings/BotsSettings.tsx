import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { CopyIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Textarea } from "../ui/textarea";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { useEnvironmentBots } from "../../state/bots";
import { useProjects } from "../../state/entities";
import { openDeleteBotDialog, openEditBotDialog, openNewBotDialog } from "../bots/BotDialogs";
import { BotAvatar } from "../bots/BotAvatar";
import {
  BOT_TEMPLATES,
  createCustomBotTemplateId,
  useCustomBotTemplates,
} from "../bots/botTemplates";
import { useBotActions } from "../bots/useBotActions";
import { SettingsPageContainer, SettingsSection } from "./settingsLayout";

interface TemplateDraft {
  readonly id: string | null;
  readonly name: string;
  readonly purpose: string;
  readonly watches: string;
  readonly does: string;
  readonly reports: string;
}

const EMPTY_TEMPLATE_DRAFT: TemplateDraft = {
  id: null,
  name: "",
  purpose: "",
  watches: "",
  does: "",
  reports: "",
};

export function BotsSettings() {
  const gt = useGT();
  const resolve = useMessages();
  const navigate = useNavigate();
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  const { bots, error } = useEnvironmentBots(primaryEnvironmentId);
  const actions = useBotActions(primaryEnvironmentId);
  const projects = useProjects();
  const [customTemplates, setCustomTemplates] = useCustomBotTemplates();
  const [draft, setDraft] = useState<TemplateDraft | null>(null);

  const saveDraft = () => {
    if (draft === null) return;
    const name = draft.name.trim();
    const purpose = draft.purpose.trim();
    if (!name || !purpose) return;
    const nextEntry = {
      id: draft.id ?? createCustomBotTemplateId(),
      name,
      purpose,
      watches: draft.watches.trim(),
      does: draft.does.trim(),
      reports: draft.reports.trim(),
    };
    setCustomTemplates((current) =>
      draft.id !== null && current.some((item) => item.id === draft.id)
        ? current.map((item) => (item.id === draft.id ? nextEntry : item))
        : [...current, nextEntry],
    );
    setDraft(null);
  };

  return (
    <SettingsPageContainer>
      <SettingsSection
        id="bots"
        title={gt`Bots`}
        description={
          <T>
            A bot is a thread with its own purpose, memory and automations. Open one to talk to it.
          </T>
        }
        headerAction={
          <div className="flex items-center gap-1">
            <Button size="xs" variant="ghost" onClick={() => void navigate({ to: "/bots" })}>
              <T>Manage bots</T>
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={!actions.canOperate}
              onClick={openNewBotDialog}
            >
              <PlusIcon className="size-3.5" />
              <T>New bot</T>
            </Button>
          </div>
        }
      >
        {error !== null ? (
          <p className="px-3 py-3 text-sm text-destructive sm:px-4">{error}</p>
        ) : bots.length === 0 ? (
          <p className="px-3 py-3 text-sm text-muted-foreground sm:px-4">
            <T>No bots yet.</T>
          </p>
        ) : (
          bots.map((bot) => {
            const project = projects.find(
              (candidate) =>
                candidate.environmentId === primaryEnvironmentId && candidate.id === bot.projectId,
            );
            const subtitle = [project?.title, bot.purpose].filter(Boolean).join(" · ");
            return (
              <div key={bot.id} className="flex items-center gap-3 px-3 py-3 sm:px-4">
                {primaryEnvironmentId === null ? null : (
                  <BotAvatar
                    environmentId={primaryEnvironmentId}
                    bot={bot}
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                )}
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="truncate text-sm font-medium text-foreground">{bot.name}</p>
                  {subtitle ? (
                    <p className="truncate text-xs text-muted-foreground">{subtitle}</p>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => actions.openThread(bot.homeThreadId)}
                  >
                    <T>Open</T>
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt`Edit ${{ name: bot.name }}`}
                    disabled={!actions.canOperate}
                    onClick={() => {
                      if (primaryEnvironmentId !== null)
                        openEditBotDialog(primaryEnvironmentId, bot.id);
                    }}
                  >
                    <PencilIcon className="size-3.5" />
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt`Delete ${{ name: bot.name }}`}
                    disabled={!actions.canOperate}
                    onClick={() => {
                      if (primaryEnvironmentId !== null)
                        openDeleteBotDialog(primaryEnvironmentId, bot.id);
                    }}
                  >
                    <Trash2Icon className="size-3.5" />
                  </Button>
                </div>
              </div>
            );
          })
        )}
      </SettingsSection>

      <SettingsSection
        id="bot-templates"
        title={gt`Bot templates`}
        description={
          <T>
            Create, edit, or delete your own bot templates. Saved templates appear when creating a
            new bot.
          </T>
        }
        headerAction={
          draft === null ? (
            <Button size="xs" variant="outline" onClick={() => setDraft(EMPTY_TEMPLATE_DRAFT)}>
              <PlusIcon className="size-3.5" />
              <T>New template</T>
            </Button>
          ) : undefined
        }
      >
        {customTemplates.length > 0 ? (
          customTemplates.map((template) => (
            <div key={template.id} className="flex items-center gap-3 px-3 py-3 sm:px-4">
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="truncate text-sm font-medium text-foreground">{template.name}</p>
                <p className="truncate text-xs text-muted-foreground">{template.purpose}</p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Edit ${{ name: template.name }}`}
                  onClick={() => setDraft({ ...template })}
                >
                  <PencilIcon className="size-3.5" />
                </Button>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Delete ${{ name: template.name }}`}
                  onClick={() => {
                    setCustomTemplates((current) =>
                      current.filter((item) => item.id !== template.id),
                    );
                    if (draft?.id === template.id) setDraft(null);
                  }}
                >
                  <Trash2Icon className="size-3.5" />
                </Button>
              </div>
            </div>
          ))
        ) : (
          <p className="px-3 py-3 text-sm text-muted-foreground sm:px-4">
            <T>No custom templates yet.</T>
          </p>
        )}

        {draft !== null ? (
          <div className="px-3 py-3 sm:px-4">
            <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-3">
              <div className="space-y-1">
                <Label htmlFor="bot-template-name">
                  <T>Template name</T>
                </Label>
                <Input
                  id="bot-template-name"
                  value={draft.name}
                  placeholder={gt`e.g. Support helper`}
                  onChange={(event) =>
                    setDraft((current) =>
                      current ? { ...current, name: event.currentTarget.value } : null,
                    )
                  }
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="bot-template-purpose">
                  <T>What it is for</T>
                </Label>
                <Input
                  id="bot-template-purpose"
                  value={draft.purpose}
                  placeholder={gt`One sentence describing this bot's role`}
                  onChange={(event) =>
                    setDraft((current) =>
                      current ? { ...current, purpose: event.currentTarget.value } : null,
                    )
                  }
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="bot-template-watches">
                  <T>What I watch</T>
                </Label>
                <Textarea
                  id="bot-template-watches"
                  rows={2}
                  value={draft.watches}
                  onChange={(event) =>
                    setDraft((current) =>
                      current ? { ...current, watches: event.currentTarget.value } : null,
                    )
                  }
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="bot-template-does">
                  <T>What I do</T>
                </Label>
                <Textarea
                  id="bot-template-does"
                  rows={2}
                  value={draft.does}
                  onChange={(event) =>
                    setDraft((current) =>
                      current ? { ...current, does: event.currentTarget.value } : null,
                    )
                  }
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="bot-template-reports">
                  <T>How I report</T>
                </Label>
                <Textarea
                  id="bot-template-reports"
                  rows={2}
                  value={draft.reports}
                  onChange={(event) =>
                    setDraft((current) =>
                      current ? { ...current, reports: event.currentTarget.value } : null,
                    )
                  }
                />
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="xs"
                  disabled={!draft.name.trim() || !draft.purpose.trim()}
                  onClick={saveDraft}
                >
                  <T>Save template</T>
                </Button>
                <Button size="xs" variant="ghost" onClick={() => setDraft(null)}>
                  <T>Cancel</T>
                </Button>
              </div>
            </div>
          </div>
        ) : null}

        <div className="space-y-2 px-3 py-3 sm:px-4">
          <p className="text-xs font-medium text-muted-foreground">
            <T>Built-in templates</T>
          </p>
          <div className="divide-y divide-border/50 rounded-lg border border-border/60">
            {BOT_TEMPLATES.map((template) => {
              const label = resolve(template.name);
              const purpose = resolve(template.purpose);
              return (
                <div key={template.id} className="flex items-center gap-3 px-3 py-2.5">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="truncate text-sm font-medium text-foreground">{label}</p>
                    <p className="truncate text-xs text-muted-foreground">{purpose}</p>
                  </div>
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() =>
                      setDraft({
                        id: null,
                        name: label,
                        purpose,
                        watches: resolve(template.watches),
                        does: resolve(template.does),
                        reports: resolve(template.reports),
                      })
                    }
                  >
                    <CopyIcon className="size-3.5" />
                    <T>Customize</T>
                  </Button>
                </div>
              );
            })}
          </div>
        </div>
      </SettingsSection>
    </SettingsPageContainer>
  );
}
