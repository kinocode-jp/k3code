import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react";
import { Columns2Icon, EqualIcon, Rows2Icon, XIcon } from "lucide-react";
import { memo } from "react";

import { shortcutLabelForCommand } from "../keybindings";
import { primaryServerKeybindingsAtom } from "../state/server";
import { Button } from "../components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
} from "../components/ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { usePaneViewContext } from "./paneContext";

export const PaneSplitControls = memo(function PaneSplitControls() {
  const gt = useGT();
  const pane = usePaneViewContext();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  if (!pane) return null;

  const splitHorizontalShortcut = shortcutLabelForCommand(keybindings, "pane.splitHorizontal");
  const splitVerticalShortcut = shortcutLabelForCommand(keybindings, "pane.splitVertical");
  const closePaneShortcut = shortcutLabelForCommand(keybindings, "pane.close");

  return (
    <div
      className="flex h-full shrink-0 items-center gap-0.5 [-webkit-app-region:no-drag]"
      data-pane-controls
    >
      <Menu>
        <Tooltip>
          <TooltipTrigger
            render={
              <MenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={gt("Split pane")}
                    data-pane-split-trigger
                  >
                    <Columns2Icon className="size-4" />
                  </Button>
                }
              />
            }
          />
          <TooltipPopup side="bottom">
            {splitHorizontalShortcut
              ? gt("Split pane ({shortcut})", { shortcut: splitHorizontalShortcut })
              : gt("Split pane")}
          </TooltipPopup>
        </Tooltip>
        <MenuPopup align="end">
          <MenuItem disabled={!pane.canSplitMore} onClick={() => pane.onSplitPane("horizontal")}>
            <Columns2Icon className="size-4" />
            <span>{gt("Split right")}</span>
            {splitHorizontalShortcut ? (
              <MenuShortcut>{splitHorizontalShortcut}</MenuShortcut>
            ) : null}
          </MenuItem>
          <MenuItem disabled={!pane.canSplitMore} onClick={() => pane.onSplitPane("vertical")}>
            <Rows2Icon className="size-4" />
            <span>{gt("Split down")}</span>
            {splitVerticalShortcut ? <MenuShortcut>{splitVerticalShortcut}</MenuShortcut> : null}
          </MenuItem>
          {pane.isMultiPane ? (
            <>
              <MenuSeparator />
              <MenuItem onClick={pane.onEqualizePanes}>
                <EqualIcon className="size-4" />
                <span>{gt("Equalize split sizes")}</span>
              </MenuItem>
              <MenuItem onClick={pane.onCloseOtherPanes}>
                <XIcon className="size-4" />
                <span>{gt("Close other panes")}</span>
              </MenuItem>
              <MenuItem onClick={pane.onClosePane}>
                <XIcon className="size-4" />
                <span>{gt("Close pane")}</span>
                {closePaneShortcut ? <MenuShortcut>{closePaneShortcut}</MenuShortcut> : null}
              </MenuItem>
            </>
          ) : null}
        </MenuPopup>
      </Menu>
      {pane.isMultiPane ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={gt("Close pane")}
                data-pane-close-button
                onClick={pane.onClosePane}
              >
                <XIcon className="size-4" />
              </Button>
            }
          />
          <TooltipPopup side="bottom">
            {closePaneShortcut
              ? gt("Close pane ({shortcut})", { shortcut: closePaneShortcut })
              : gt("Close pane")}
          </TooltipPopup>
        </Tooltip>
      ) : null}
    </div>
  );
});
