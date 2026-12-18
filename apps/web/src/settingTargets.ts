import type { MouseEvent as ReactMouseEvent } from "react";
import type {
  ContextMenuItem,
  ContextMenuSource,
  EnvironmentId,
  LocalApi,
} from "@t3tools/contracts";
import { msg } from "gt-react";
import { m } from "./i18n/messages";
import { contextMenuSourceOf, openContextMenuFromKeyboard } from "./contextMenuSource";
import type { AppRouter } from "./router";
import { readLocalApi } from "./localApi";
import type { SettingsSearchItemId } from "./components/settings/settingsSearch";

type Target = SettingsSearchItemId;
const OPEN = "k3:open-setting";
class OpenSetting extends Event {
  constructor(
    readonly id: Target,
    readonly environmentId?: EnvironmentId | null,
    readonly projectId?: string,
  ) {
    super(OPEN);
  }
}
export function openSetting(id: Target, environmentId?: EnvironmentId | null, projectId?: string) {
  window.dispatchEvent(new OpenSetting(id, environmentId, projectId));
}
export function listenForSettings(router: AppRouter) {
  const open = (event: Event) => {
    if (!(event instanceof OpenSetting)) return;
    void import("./components/settings/settingsSearch").then(async ({ settingsItem }) => {
      const item = settingsItem(event.id);
      if (!item) return;
      const hash = item.targetId ?? item.id;
      let search: import("./components/settings/settingsScope").SettingsScopeSearch | undefined =
        event.environmentId ? { machine: event.environmentId } : undefined;
      if (event.id === "project-actions" && event.projectId) {
        if (!event.environmentId) return;
        const { projectActionScope } = await import("./components/settings/projectActionScope");
        search = projectActionScope(event.environmentId, event.projectId);
        if (!search) return;
      }
      void window.desktopBridge?.revealWindow();
      return router.navigate({
        to: item.to,
        hash,
        hashScrollIntoView: false,
        state: { settingsTargetHighlight: true },
        ...(search ? { search } : {}),
      });
    });
  };
  window.addEventListener(OPEN, open);
  const stop = listenForSettingTargets(window);
  return () => {
    window.removeEventListener(OPEN, open);
    stop();
  };
}

export const threadSettings = [
  "thread-notifications",
  "snooze-options",
  "auto-settle-inactive-threads",
  "thread-details-items",
  "archive-confirmation",
  "delete-confirmation",
  "thread-popout-windows",
] as const satisfies readonly Target[];
export const terminalSettings = [
  "terminal-font",
  "terminal-close-confirmation",
  "keybindings",
  "thread-popout-windows",
] as const satisfies readonly Target[];
export function settingTarget(...ids: Target[]) {
  return { "data-setting-links": ids.join(" ") };
}

const usageHostTargets = [
  "usage-providers",
  "spend-limits",
  "snooze-limited-threads",
  "auto-resume-limited-threads",
] as const satisfies readonly Target[];

export function usageSettingsForHosts(
  hosts: readonly { readonly environmentId: EnvironmentId; readonly label: string }[],
) {
  const device = "usage-limits-show-used";
  if (!hosts.length) return settingTarget(device);
  if (hosts.length === 1)
    return {
      ...settingTarget(device, ...usageHostTargets),
      "data-settings-environment": hosts[0]!.environmentId,
    };
  return {
    "data-setting-menu": "",
    onKeyDown: openContextMenuFromKeyboard,
    onContextMenu: (event: ReactMouseEvent) => {
      const api = readLocalApi();
      if (
        !api ||
        event.defaultPrevented ||
        !event.currentTarget.ownerDocument.getSelection()?.isCollapsed
      )
        return;
      event.preventDefault();
      const position = { x: event.clientX, y: event.clientY };
      const source = contextMenuSourceOf(event);
      void import("./components/settings/settingsSearch").then(
        async ({ settingsItem, settingsForThisPlatform }) => {
          const available = new Set(
            settingsForThisPlatform(usageHostTargets.map(settingsItem)).map((item) => item.id),
          );
          const targets = usageHostTargets
            .filter((target) => available.has(target))
            .map((target) => ({ target, label: m(settingsItem(target).title) }));
          const actions = new Map<string, () => void>();
          const items: ContextMenuItem[] = [
            { id: device, label: m(settingsItem(device).title), icon: "settings" },
          ];
          actions.set(device, () => openSetting(device));
          for (const [index, host] of hosts.entries()) {
            const children = targets.map(({ target, label }) => {
              const id = index + ":" + target;
              actions.set(id, () => openSetting(target, host.environmentId));
              return { id, label, icon: "settings" };
            });
            if (children.length) items.push({ id: "host:" + index, label: host.label, children });
          }
          const choice = await api.contextMenu.show(items, position, source);
          if (choice !== null) actions.get(choice)?.();
        },
      );
    },
  };
}

export function menuWithSettings(
  menu: LocalApi["contextMenu"],
  ids: readonly Target[],
  environmentId?: EnvironmentId | null,
  projectId?: string,
) {
  return async <T extends string>(
    items: readonly ContextMenuItem<T>[],
    position?: { x: number; y: number },
    source?: ContextMenuSource,
    threadRowsAfter?: T | null,
  ): Promise<T | null> => {
    const { settingsItem, settingsForThisPlatform } =
      await import("./components/settings/settingsSearch");
    const available = settingsForThisPlatform(ids.map(settingsItem).filter(Boolean));
    const choices = available.map((item) => ({
      id: "setting:" + item.id,
      label: m(item.title),
      icon: "settings",
    }));
    const insertAt =
      threadRowsAfter === undefined
        ? items.length
        : items.findIndex((item) => item.id === threadRowsAfter) + 1;
    const entries: readonly ContextMenuItem[] =
      items.length && choices.length
        ? [
            ...items.slice(0, insertAt),
            {
              id: "settings-menu",
              label: threadRowsAfter === undefined ? m(msg("Settings")) : m(msg("Thread rows")),
              separatorBefore: insertAt === items.length,
              icon: "settings",
              children: choices,
            },
            ...items.slice(insertAt),
          ]
        : [...items, ...choices];
    if (!entries.length) return null;
    const picked = await menu.show(entries, position, source);
    const selected = ids.find((id) => "setting:" + id === picked);
    if (selected) {
      openSetting(selected, environmentId, projectId);
      return null;
    }
    return picked as T | null;
  };
}

const selector = "[data-setting-links],[data-setting-menu]";
export function listenForSettingTargets(view: Window) {
  const doc = view.document;
  const realm = doc.defaultView ?? window;
  function findTarget(event: Event) {
    const el = event.target;
    if (
      !(el instanceof realm.Element) ||
      el.closest(
        "[data-settings-page-scroll],input,textarea,select,[contenteditable=true],[role=menu],[data-context-menu=true],a[href]",
      )
    )
      return null;
    return el.closest<HTMLElement>(selector);
  }

  const controller = new realm.AbortController();
  const options = { signal: controller.signal, capture: true };
  let press:
    | { target: HTMLElement; pointer: number; x: number; y: number; timer: number }
    | undefined;
  let held: HTMLElement | undefined;
  const cancel = () => {
    if (press) view.clearTimeout(press.timer);
    press = undefined;
  };
  const interrupt = () => {
    if (press?.target.dataset.settingMenu === "hold") held = press.target;
    cancel();
  };
  doc.addEventListener(
    "pointerdown",
    (event) => {
      cancel();
      held = undefined;
      if (event.button !== 0 || !event.isPrimary) return;
      const target = findTarget(event);
      if (!target) return;
      if (event.pointerType === "mouse" && target.dataset.settingMenu !== "hold") return;
      const x = event.clientX,
        y = event.clientY;
      const timer = view.setTimeout(() => {
        cancel();
        if (!target.isConnected) return;
        held = target;
        target.dispatchEvent(
          new realm.MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            clientX: x,
            clientY: y,
            button: 2,
          }),
        );
      }, 550);
      press = { pointer: event.pointerId, target, x, y, timer };
    },
    options,
  );
  doc.addEventListener(
    "pointermove",
    (event) => {
      if (
        press &&
        event.pointerId === press.pointer &&
        Math.hypot(event.clientX - press.x, event.clientY - press.y) > 9
      )
        interrupt();
    },
    options,
  );
  doc.addEventListener("pointerup", cancel, options);
  for (const type of ["pointercancel", "scroll", "wheel"] as const)
    doc.addEventListener(type, interrupt, options);
  // フォーカスが別のボタンから移る際、前のボタンの blur で新しい長押しを止めない。
  view.addEventListener("blur", interrupt, { signal: controller.signal });
  doc.addEventListener(
    "pointerout",
    (event) => {
      if (
        press?.pointer === event.pointerId &&
        press.target.dataset.settingMenu === "hold" &&
        (!(event.relatedTarget instanceof realm.Node) ||
          !press.target.contains(event.relatedTarget))
      ) {
        interrupt();
      }
    },
    options,
  );
  doc.addEventListener(
    "click",
    (event) => {
      if (
        held &&
        event.target instanceof realm.Node &&
        held.contains(event.target) &&
        event.detail !== 0
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
      held = undefined;
    },
    options,
  );
  doc.addEventListener(
    "keydown",
    (event) => {
      if (event.defaultPrevented || event.isComposing) return;
      const target = findTarget(event);
      if (target?.hasAttribute("data-setting-links"))
        openContextMenuFromKeyboard({
          key: event.key,
          shiftKey: event.shiftKey,
          currentTarget: target,
          preventDefault: () => event.preventDefault(),
        });
    },
    { signal: controller.signal },
  );
  doc.addEventListener(
    "contextmenu",
    (event) => {
      const target = findTarget(event);
      if (!target || event.defaultPrevented) return;
      if (held === target && event.isTrusted) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (press?.target === target) {
        held = target;
        cancel();
      }
    },
    options,
  );
  doc.addEventListener(
    "contextmenu",
    (event) => {
      const target = findTarget(event);
      const links = target?.dataset.settingLinks;
      if (!links || event.defaultPrevented || !view.getSelection()?.isCollapsed) return;
      const api = readLocalApi();
      if (!api) return;
      event.preventDefault();
      const ids = links.split(" ") as Target[];
      const host = target?.closest<HTMLElement>("[data-settings-environment]")?.dataset
        .settingsEnvironment as EnvironmentId | undefined;
      void menuWithSettings(
        api.contextMenu,
        ids,
        host,
        target?.dataset.settingsProjectId,
      )(
        [],
        { x: event.clientX, y: event.clientY },
        contextMenuSourceOf({
          type: event.type,
          button: event.button,
          detail: event.detail,
          nativeEvent: event,
        }),
      );
    },
    { signal: controller.signal },
  );
  return () => {
    cancel();
    controller.abort();
  };
}
