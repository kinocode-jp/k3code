import { useRef, useState } from "react";
import { Switch } from "../ui/switch";
import { ZapIcon } from "lucide-react";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

function useQuickPromptsEnabled() {
  return useLocalStorage("k3code:quick-prompts-enabled:v1", true, Schema.Boolean);
}
function useQuickPrompts() {
  return useLocalStorage("k3code:quick-prompts:v1", "", Schema.String);
}

export function QuickPromptSettings() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const [enabled, setEnabled] = useQuickPromptsEnabled();
  const [text, setText] = useQuickPrompts();
  return (
    <SettingsSection hideTitle id="prompt-presets" title={gt`Quick prompts`}>
      <SettingsRow
        {...setting("quick-prompts")}
        devicePreference
        control={
          <Switch
            aria-label={gt`Show quick prompts`}
            checked={enabled}
            onCheckedChange={setEnabled}
          />
        }
        description={gt`Enter one prompt per line. Select a prompt in a new chat to edit it before sending.`}
      >
        <Textarea
          aria-label={gt`Quick prompts`}
          rows={4}
          value={text}
          onChange={(event) => setText(event.currentTarget.value)}
        />
      </SettingsRow>
    </SettingsSection>
  );
}

export function QuickPromptChips({ onInsert }: { readonly onInsert: (text: string) => void }) {
  const [text] = useQuickPrompts();
  const [enabled, setEnabled] = useQuickPromptsEnabled();
  const [options, setOptions] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const held = useRef(false);
  const cancel = () => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
  };
  const gt = useGT();
  const [collapsed, setCollapsed] = useLocalStorage(
    "k3code:quick-prompts-collapsed:v1",
    true,
    Schema.Boolean,
  );
  const prompts = [
    ...new Set(
      text
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
    ),
  ];
  if (!enabled || !prompts.length) return null;
  return (
    <div className="flex w-fit max-w-full items-center gap-2 pb-1">
      <Button
        variant="outline"
        size="icon-sm-pill"
        title={gt`Quick prompts`}
        aria-label={gt`Quick prompts`}
        aria-expanded={!collapsed}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          held.current = false;
          cancel();
          timer.current = window.setTimeout(() => {
            held.current = true;
            setOptions(true);
          }, 500);
        }}
        onPointerUp={cancel}
        onPointerCancel={cancel}
        onPointerLeave={cancel}
        onContextMenu={(event) => {
          event.preventDefault();
          cancel();
          setOptions(true);
        }}
        onClick={(event) => {
          if (held.current && event.detail !== 0) return;
          if (options) setOptions(false);
          else setCollapsed(!collapsed);
        }}
      >
        <ZapIcon />
      </Button>
      {options ? (
        <label className="flex items-center gap-2 text-sm">
          {gt`Show quick prompts`}
          <Switch
            checked={enabled}
            onCheckedChange={(next) => {
              setOptions(false);
              setEnabled(next);
            }}
          />
        </label>
      ) : (
        !collapsed && (
          <div className="flex min-w-0 gap-2 overflow-x-auto">
            {prompts.map((prompt) => (
              <Button
                key={prompt}
                variant="outline"
                size="sm"
                title={prompt}
                onClick={() => onInsert(prompt)}
              >
                <span className="max-w-52 truncate">{prompt}</span>
              </Button>
            ))}
          </div>
        )
      )}
    </div>
  );
}
