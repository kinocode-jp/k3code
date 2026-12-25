import { EXTERNAL_BOTS, type ExternalBot } from "@t3tools/client-runtime/external-bots";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { EllipsisIcon, ExternalLinkIcon, GlobeIcon } from "lucide-react";
import type { MouseEvent } from "react";

import chatgptLogo from "../mcp/logos/chatgpt.png";
import claudeLogo from "../mcp/logos/claude.png";
import grokBotLogo from "../mcp/logos/grokbot.png";
import museLogo from "../mcp/logos/muse.png";
import { contextMenuSourceOf } from "../../contextMenuSource";
import { readLocalApi } from "../../localApi";
import { menuWithSettings } from "../../settingTargets";
import { Button } from "../ui/button";
import { Menu, MenuGroup, MenuGroupLabel, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { useSidebar } from "../ui/sidebar";
import { useExternalBotDrag } from "./useExternalBotDrag";
import { useExternalBotList } from "./useExternalBotList";
import { useOpenExternalBot } from "./useOpenExternalBot";

const LOGOS: Record<ExternalBot["id"], string> = {
  dots: chatgptLogo,
  duet: claudeLogo,
  muse: museLogo,
  "grok-bot": grokBotLogo,
};

export function ExternalBotLogo({ bot }: { readonly bot: ExternalBot }) {
  return (
    <img src={LOGOS[bot.id]} alt="" draggable={false} className="size-4 shrink-0 rounded-sm" />
  );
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

/** 一覧に追加した他社ボットのメニュー。右クリックと「…」で同じ項目を出す。 */
function useExternalBotMenu() {
  const gt = useGT();
  const { remove } = useExternalBotList();
  const { canOpenInPane, openExternalBot, openExternalBotInSystemBrowser } = useOpenExternalBot();
  const { isMobile } = useSidebar();
  return (bot: ExternalBot, event: MouseEvent) => {
    event.preventDefault();
    const position = { x: event.clientX, y: event.clientY };
    const source = contextMenuSourceOf(event);
    void (async () => {
      const api = readLocalApi();
      if (!api) return;
      const clicked = await settlePromise(() =>
        menuWithSettings(api.contextMenu, ["bots"])(
          [
            { id: "open" as const, label: gt({ context: "verb, opens the bot" })`Open` },
            // 狭い画面にはペインがない。
            ...(!isMobile && canOpenInPane(bot)
              ? [
                  { id: "split-right" as const, label: gt`Open in split right` },
                  { id: "split-down" as const, label: gt`Open in split down` },
                ]
              : []),
            {
              id: "browser" as const,
              label:
                bot.appUrl === undefined
                  ? gt`Open ${{ name: bot.name }} in your browser`
                  : gt`Get ${{ app: bot.name }}`,
            },
            {
              id: "remove" as const,
              label: gt`Remove from bot list`,
              destructive: true,
              separatorBefore: true,
            },
          ],
          position,
          source,
        ),
      );
      if (clicked._tag === "Failure" || clicked.value === null) return;
      if (clicked.value === "open") openExternalBot(bot);
      else if (clicked.value === "split-right") openExternalBot(bot, { position: "right" });
      else if (clicked.value === "split-down") openExternalBot(bot, { position: "bottom" });
      else if (clicked.value === "browser") openExternalBotInSystemBrowser(bot);
      else if (clicked.value === "remove") void remove(bot);
    })();
  };
}

/** サイドバーのボット一覧に、追加した他社ボットを並べる行。 */
export function ExternalBotRows({ onOpen }: { readonly onOpen: () => void }) {
  const gt = useGT();
  const { added } = useExternalBotList();
  const { openExternalBot } = useOpenExternalBot();
  const openMenu = useExternalBotMenu();
  const startDrag = useExternalBotDrag();
  if (added.length === 0) return null;
  return (
    <ul className="flex flex-col">
      {added.map((bot) => (
        <li
          key={bot.id}
          className="group/external-bot flex items-center rounded-md hover:bg-sidebar-row-hover"
          onContextMenu={(event) => openMenu(bot, event)}
        >
          <button
            type="button"
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 px-2 py-1.5 text-left text-xs text-sidebar-foreground"
            onPointerDown={(event) => startDrag(bot, event)}
            onClick={() => {
              onOpen();
              openExternalBot(bot);
            }}
          >
            <ExternalBotLogo bot={bot} />
            <span className="truncate">{bot.name}</span>
            <ExternalLinkIcon
              className="size-3 shrink-0 text-sidebar-muted-foreground"
              aria-hidden
            />
          </button>
          <span className="opacity-0 focus-within:opacity-100 group-hover/external-bot:opacity-100 pointer-coarse:opacity-100">
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Options for ${{ name: bot.name }}`}
              onClick={(event) => openMenu(bot, event)}
            >
              <EllipsisIcon className="size-3.5" aria-hidden />
            </Button>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** ボットのバーに、追加した他社ボットを並べる。 */
export function ExternalBotChips({ onOpen }: { readonly onOpen: () => void }) {
  const { added } = useExternalBotList();
  const { openExternalBot } = useOpenExternalBot();
  const openMenu = useExternalBotMenu();
  const startDrag = useExternalBotDrag();
  return added.map((bot) => (
    <button
      key={bot.id}
      type="button"
      className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-xs text-sidebar-foreground hover:bg-sidebar-row-hover"
      onContextMenu={(event) => openMenu(bot, event)}
      onPointerDown={(event) => startDrag(bot, event)}
      onClick={() => {
        onOpen();
        openExternalBot(bot);
      }}
    >
      <ExternalBotLogo bot={bot} />
      {bot.name}
    </button>
  ));
}

/** 新しいボットの画面で、他社ボットを選んで一覧に追加する。 */
export function ExternalBotChoices({
  environmentId,
  onAdded,
}: {
  readonly environmentId: EnvironmentId;
  readonly onAdded: () => void;
}) {
  const gt = useGT();
  const { add } = useExternalBotList();
  const { openExternalBot } = useOpenExternalBot();
  return (
    <div role="group" aria-label={gt`Add an external bot`} className="flex flex-col gap-1.5">
      <p className="text-sm font-medium">
        <T>Add an external bot</T>
      </p>
      <div className="flex flex-wrap gap-2">
        {EXTERNAL_BOTS.map((bot) => (
          <Button
            key={bot.id}
            type="button"
            size="sm"
            variant="outline"
            onClick={async () => {
              if (!(await add(bot, environmentId))) return;
              onAdded();
              openExternalBot(bot);
            }}
          >
            <ExternalBotLogo bot={bot} />
            {bot.name}
          </Button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        <T>It joins your bot list and opens in its own service.</T>
      </p>
    </div>
  );
}

export function ExternalBotsSection() {
  const gt = useGT();
  const { openExternalBot, openExternalBotInSystemBrowser } = useOpenExternalBot();
  const { added, add, remove } = useExternalBotList();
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
              {added.includes(bot) ? (
                <Button size="xs" variant="outline" onClick={() => void remove(bot)}>
                  <T>Remove from list</T>
                </Button>
              ) : (
                <Button size="xs" variant="outline" onClick={() => void add(bot)}>
                  <T>Add to list</T>
                </Button>
              )}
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
