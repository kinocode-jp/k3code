import { type Bot, type EnvironmentId, resolveEnvironmentMachineKind } from "@t3tools/contracts";
import { DEFAULT_UNIFIED_SETTINGS, SidebarBotsLayout } from "@t3tools/contracts/settings";
import { useNavigate } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { useEnvironmentBots } from "../../state/bots";
import { useProjects } from "../../state/entities";
import type { EnvironmentPresentation } from "../../state/environments";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import {
  openBotIconDialog,
  openDeleteBotDialog,
  openEditBotDialog,
  openNewBotDialog,
  openNewBotFromBotDialog,
} from "../bots/BotDialogs";
import { BotAvatar } from "../bots/BotAvatar";
import {
  BOT_TEMPLATES,
  createCustomBotTemplateId,
  useCustomBotTemplates,
} from "../bots/botTemplates";
import { ExternalBotsSection } from "../bots/ExternalBots";
import { useBotActions } from "../bots/useBotActions";
import { useBotContextMenu } from "../bots/useBotContextMenu";
import {
  HelpTooltip,
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";

const BOT_DISPLAY_LAYOUT_LABELS: Record<SidebarBotsLayout, string> = {
  inline: msg("Sidebar section"),
  switcher: msg("Sidebar switcher"),
  "bar-top": msg("Top bookmark bar"),
  "bar-bottom": msg("Bottom bookmark bar"),
};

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

function EnvironmentBots({ environment }: { readonly environment: EnvironmentPresentation }) {
  const { environmentId, label } = environment;
  const gt = useGT();
  const connected = environment.connection.phase === "connected";
  const { bots, loaded, error } = useEnvironmentBots(connected ? environmentId : null);
  const actions = useBotActions(environmentId);
  return (
    <SettingsSection
      title={label}
      icon={
        <EnvironmentMachineIcon
          kind={resolveEnvironmentMachineKind(environment.serverConfig)}
          className="size-3.5"
        />
      }
      headerAction={
        <Button
          size="xs"
          variant="outline"
          className="whitespace-nowrap"
          disabled={!connected || !actions.canOperate}
          onClick={() => openNewBotDialog(environmentId)}
        >
          <PlusIcon className="size-3.5" />
          <T>New bot</T>
        </Button>
      }
    >
      {!connected ? (
        <SettingsRow
          title={gt`Environment disconnected`}
          description={gt`Reconnect ${{ label }} to see its bots.`}
        />
      ) : error !== null ? (
        <p className="px-3 py-3 text-sm text-destructive sm:px-4">{error}</p>
      ) : !loaded ? (
        <p className="px-3 py-3 text-sm text-muted-foreground sm:px-4">
          <T>Loading bots…</T>
        </p>
      ) : bots.length === 0 ? (
        <p className="px-3 py-3 text-sm text-muted-foreground sm:px-4">
          <T>No bots yet.</T>
        </p>
      ) : (
        bots.map((bot) => <BotRow key={bot.id} environmentId={environmentId} bot={bot} />)
      )}
    </SettingsSection>
  );
}

function BotRow({
  environmentId,
  bot,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
}) {
  const gt = useGT();
  const actions = useBotActions(environmentId);
  const openMenu = useBotContextMenu(environmentId);
  const project = useProjects().find(
    (candidate) => candidate.environmentId === environmentId && candidate.id === bot.projectId,
  );
  const subtitle = [project?.title, bot.purpose].filter(Boolean).join(" · ");
  return (
    <div
      className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-3 sm:px-4"
      onContextMenu={(event) => openMenu(bot, event)}
    >
      <div className="flex min-w-[min(100%,10rem)] flex-1 items-center gap-3">
        <button
          type="button"
          aria-label={gt`Change icon for ${{ name: bot.name }}`}
          disabled={!actions.canOperate}
          onClick={() => openBotIconDialog(environmentId, bot.id)}
          className="flex size-7 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-muted disabled:pointer-events-none"
        >
          <BotAvatar
            environmentId={environmentId}
            bot={bot}
            className="size-4 text-muted-foreground"
          />
        </button>
        <button
          type="button"
          onClick={() => actions.openSettings(bot.id)}
          className="group/bot flex min-w-0 flex-1 items-center gap-2 rounded-md text-start"
        >
          <span className="min-w-0 flex-1 space-y-0.5">
            <span className="block truncate text-sm font-medium text-foreground group-hover/bot:underline">
              {bot.name}
            </span>
            {subtitle ? (
              <span className="block truncate text-xs text-muted-foreground">{subtitle}</span>
            ) : null}
          </span>
          <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </button>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Button
          size="xs"
          variant="ghost"
          className="whitespace-nowrap"
          onClick={() => actions.openThread(bot.homeThreadId)}
        >
          <T>Open</T>
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt`Create bot from ${{ name: bot.name }}`}
          disabled={!actions.canOperate}
          onClick={() => openNewBotFromBotDialog(environmentId, bot.id)}
        >
          <CopyIcon className="size-3.5" />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt`Edit ${{ name: bot.name }}`}
          disabled={!actions.canOperate}
          onClick={() => openEditBotDialog(environmentId, bot.id)}
        >
          <PencilIcon className="size-3.5" />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt`Delete ${{ name: bot.name }}`}
          disabled={!actions.canOperate}
          onClick={() => openDeleteBotDialog(environmentId, bot.id)}
        >
          <Trash2Icon className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}

export function BotsSettings() {
  const gt = useGT();
  const resolve = useMessages();
  const navigate = useNavigate();
  const { environments } = useSettingsScope();
  const sidebarBotsLayout = useClientSettings((settings) => settings.sidebarBotsLayout);
  const [customTemplates, setCustomTemplates] = useCustomBotTemplates();
  const [draft, setDraft] = useState<TemplateDraft | null>(null);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [builtInTemplatesOpen, setBuiltInTemplatesOpen] = useState(false);
  const totalTemplateCount = customTemplates.length + BOT_TEMPLATES.length;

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
      <SettingsSection id="bot-display-layout" title={gt`Bot display`}>
        <SettingsRow
          id="bots-display-layout"
          title={gt`Layout`}
          tooltip={gt`Pick the layout that matches how many bots you juggle:
• Bookmark bar (top/bottom): best if you switch between several bots all day with one click.
• Sidebar switcher: best if you want a clean thread list and open bots in a dedicated tab.
• Sidebar section: best when you only have 1–3 bots and want them alongside regular threads.`}
          resetAction={
            sidebarBotsLayout !== DEFAULT_UNIFIED_SETTINGS.sidebarBotsLayout ? (
              <SettingResetButton
                ariaLabel={gt`Reset bot display to default`}
                onClick={() =>
                  updateClientSettings({
                    sidebarBotsLayout: DEFAULT_UNIFIED_SETTINGS.sidebarBotsLayout,
                  })
                }
              />
            ) : null
          }
          control={
            <div className="w-full sm:w-56">
              <Select
                value={sidebarBotsLayout}
                onValueChange={(value) => {
                  if (
                    value === "inline" ||
                    value === "switcher" ||
                    value === "bar-top" ||
                    value === "bar-bottom"
                  ) {
                    updateClientSettings({ sidebarBotsLayout: value });
                  }
                }}
              >
                <SelectTrigger size="sm" className="w-full min-w-0" aria-label={gt`Bot display`}>
                  <SelectValue>{resolve(BOT_DISPLAY_LAYOUT_LABELS[sidebarBotsLayout])}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  {SidebarBotsLayout.literals.map((layout) => (
                    <SelectItem hideIndicator key={layout} value={layout}>
                      {layout === DEFAULT_UNIFIED_SETTINGS.sidebarBotsLayout
                        ? gt`Sidebar section (default)`
                        : resolve(BOT_DISPLAY_LAYOUT_LABELS[layout])}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          }
        />
      </SettingsSection>
      <ExternalBotsSection />

      <SettingsSection
        id="bots"
        title={gt`Bots`}
        variant="plain"
        headerAction={
          <Button
            size="xs"
            variant="ghost"
            className="whitespace-nowrap"
            onClick={() => void navigate({ to: "/bots" })}
          >
            <T>Manage bots</T>
          </Button>
        }
      >
        {environments.length === 0 ? (
          <p className="px-3 py-3 text-sm text-muted-foreground sm:px-4">
            <T>Connect an environment to see its bots.</T>
          </p>
        ) : (
          <div className="space-y-6">
            {environments.map((environment) => (
              <EnvironmentBots key={environment.environmentId} environment={environment} />
            ))}
          </div>
        )}
      </SettingsSection>

      <SettingsSection
        id="bot-templates"
        title={gt`Bot templates`}
        titleAction={
          <HelpTooltip label={gt`About bot templates`}>
            {gt`Save reusable role instructions (SOUL.md blueprints) you want to spin up repeatedly.
Example: create a "Release Checker" or "Customer Support" template once so every new project can spawn the same style of bot in seconds.`}
          </HelpTooltip>
        }
        headerAction={
          draft === null ? (
            <Button
              size="xs"
              variant="outline"
              className="whitespace-nowrap"
              onClick={() => {
                setTemplatesOpen(true);
                setDraft(EMPTY_TEMPLATE_DRAFT);
              }}
            >
              <PlusIcon className="size-3.5" />
              <T>New template</T>
            </Button>
          ) : undefined
        }
      >
        <button
          type="button"
          aria-expanded={templatesOpen || draft !== null}
          onClick={() => setTemplatesOpen((current) => !current)}
          className="flex w-full items-center justify-between gap-3 px-3 py-3 text-left transition-colors hover:bg-muted/40 sm:px-4"
        >
          <span className="min-w-0 flex-1 text-sm text-foreground">
            {gt`${{ count: totalTemplateCount }} templates`}
          </span>
          {templatesOpen || draft !== null ? (
            <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
          )}
        </button>

        {templatesOpen || draft !== null ? (
          <>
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
              <p className="px-3 py-2.5 text-xs text-muted-foreground sm:px-4">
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

            <div className="px-3 py-2.5 sm:px-4">
              <button
                type="button"
                aria-expanded={builtInTemplatesOpen}
                onClick={() => setBuiltInTemplatesOpen((current) => !current)}
                className="flex w-full items-center justify-between gap-2 py-1 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                <span>
                  <T>Built-in templates</T> ({BOT_TEMPLATES.length})
                </span>
                {builtInTemplatesOpen ? (
                  <ChevronDownIcon className="size-3.5 shrink-0" />
                ) : (
                  <ChevronRightIcon className="size-3.5 shrink-0" />
                )}
              </button>
              {builtInTemplatesOpen ? (
                <div className="mt-2 divide-y divide-border/50 rounded-lg border border-border/60">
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
              ) : null}
            </div>
          </>
        ) : null}
      </SettingsSection>
    </SettingsPageContainer>
  );
}
