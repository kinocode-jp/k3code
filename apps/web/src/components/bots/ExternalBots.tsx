import { EXTERNAL_BOTS, type ExternalBot } from "@t3tools/client-runtime/external-bots";
import { T, useGT } from "gt-react";
import { ExternalLinkIcon, GlobeIcon } from "lucide-react";

import chatgptLogo from "../mcp/logos/chatgpt.png";
import claudeLogo from "../mcp/logos/claude.png";
import grokBotLogo from "../mcp/logos/grokbot.png";
import museLogo from "../mcp/logos/muse.png";
import { Button } from "../ui/button";
import { Menu, MenuGroup, MenuGroupLabel, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { useOpenExternalBot } from "./useOpenExternalBot";

const LOGOS: Record<ExternalBot["id"], string> = {
  dots: chatgptLogo,
  duet: claudeLogo,
  muse: museLogo,
  "grok-bot": grokBotLogo,
};

export function ExternalBotLogo({ bot }: { readonly bot: ExternalBot }) {
  return <img src={LOGOS[bot.id]} alt="" className="size-4 shrink-0 rounded-sm" />;
}

function ExternalBotItems({ onOpen }: { readonly onOpen: (() => void) | undefined }) {
  const { openExternalBot } = useOpenExternalBot();
  return EXTERNAL_BOTS.map((bot) => (
    <MenuItem
      key={bot.id}
      onClick={() => {
        onOpen?.();
        openExternalBot(bot);
      }}
    >
      <ExternalBotLogo bot={bot} />
      {bot.name}
    </MenuItem>
  ));
}

export function ExternalBotsMenu({
  side = "bottom",
  onOpen,
}: {
  readonly side?: "top" | "bottom";
  readonly onOpen?: () => void;
}) {
  const gt = useGT();
  return (
    <Menu>
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={
                <Button size="icon-xs" variant="ghost-muted" aria-label={gt`External bots`}>
                  <GlobeIcon className="size-3.5" aria-hidden />
                </Button>
              }
            />
          }
        />
        <TooltipPopup side={side}>
          <T>External bots</T>
        </TooltipPopup>
      </Tooltip>
      <MenuPopup side={side} align="end">
        <MenuGroup>
          <MenuGroupLabel>
            <T>External bots</T>
          </MenuGroupLabel>
          <ExternalBotItems onOpen={onOpen} />
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}

export function ExternalBotsSection() {
  const gt = useGT();
  const { openExternalBot, openExternalBotInSystemBrowser } = useOpenExternalBot();
  return (
    <section className="flex flex-col gap-3">
      <div className="space-y-0.5">
        <h2 className="text-sm font-medium">
          <T>External bots</T>
        </h2>
        <p className="text-xs text-muted-foreground">
          <T>
            Open another company's bot here and sign in with your own account. Its conversations
            stay in that service.
          </T>
        </p>
      </div>
      <div className="divide-y rounded-lg border bg-card">
        {EXTERNAL_BOTS.map((bot) => {
          const pageLabel =
            bot.appUrl === undefined
              ? gt`Open ${{ name: bot.name }} in your browser`
              : gt`Get ${{ app: bot.name }}`;
          return (
            <div key={bot.id} className="flex items-center gap-3 px-3 py-2">
              <ExternalBotLogo bot={bot} />
              <p className="min-w-0 flex-1 truncate text-sm">
                {bot.name} <span className="text-xs text-muted-foreground">{bot.maker}</span>
              </p>
              <Button
                size="xs"
                variant="ghost"
                aria-label={gt`Open ${{ name: bot.name }}`}
                onClick={() => openExternalBot(bot)}
              >
                <T context="verb, opens the bot">Open</T>
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={pageLabel}
                title={pageLabel}
                onClick={() => openExternalBotInSystemBrowser(bot)}
              >
                <ExternalLinkIcon className="size-3.5" />
              </Button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
