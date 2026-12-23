import { useAtomValue } from "@effect/atom-react";
import { MailAccess, type EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";

import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { DraftInput } from "../ui/draft-input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { toastManager } from "../ui/toast";
import { SettingsRow, SettingsSection } from "./settingsLayout";

const GMAIL_URL = "https://mail.google.com/";
const isMailAccess = Schema.is(MailAccess);

export function MailAccessSection({
  environmentId,
  disabled,
  disabledReason,
}: {
  readonly environmentId: EnvironmentId;
  readonly disabled: boolean;
  readonly disabledReason: string | undefined;
}) {
  const gt = useGT();
  const mail = useAtomValue(serverEnvironment.settingsValueAtom(environmentId))?.mail;
  // 古いサーバーは mail の変更を黙って捨てるので、操作させない。
  const supported = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.mailAccess === true,
  );
  const reason = supported
    ? disabledReason
    : gt`Update the server on this environment to add mail.`;
  const locked = disabled || !supported;
  const update = useAtomCommand(serverEnvironment.updateSettings);
  const save = (next: MailAccess | null) =>
    void update({ environmentId, input: { patch: { mail: next } } });
  const browsers = { chrome: "Chrome", "built-in": gt`Built-in browser` };
  return (
    <SettingsSection
      id="mail"
      title={gt`Mail`}
      description={gt`Let agents read your mail through a browser where you are signed in. K3 Code stores no password.`}
      headerAction={
        mail ? null : (
          <Button
            size="sm"
            variant="outline"
            disabled={locked}
            onClick={() => save({ browser: "chrome", url: GMAIL_URL })}
          >{gt`Add mail`}</Button>
        )
      }
    >
      {reason ? <p className="px-4 py-2 text-xs text-muted-foreground">{reason}</p> : null}
      {mail ? (
        <>
          <SettingsRow
            title={gt`Browser to open mail in`}
            description={gt`A browser cannot be limited to reading. Agents are told to ask before sending or deleting anything.`}
            control={
              <Select
                value={mail.browser}
                disabled={locked}
                onValueChange={(browser) =>
                  browser && save({ ...mail, browser: browser as MailAccess["browser"] })
                }
              >
                <SelectTrigger size="sm" aria-label={gt`Browser to open mail in`}>
                  <SelectValue>{browsers[mail.browser]}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {Object.entries(browsers).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            }
          />
          <SettingsRow
            title={gt`Mail address (URL)`}
            description={gt`Change this for mail other than Gmail. It must start with https://.`}
            control={
              <DraftInput
                nativeInput
                size="sm"
                className="w-full sm:w-64"
                aria-label={gt`Mail address (URL)`}
                autoCapitalize="none"
                spellCheck={false}
                disabled={locked}
                value={mail.url}
                onCommit={(url) => {
                  const next = { ...mail, url: url.trim() };
                  if (isMailAccess(next)) save(next);
                  else
                    toastManager.add({
                      type: "error",
                      title: gt`Enter an address that starts with https://.`,
                    });
                }}
              />
            }
          />
          <SettingsRow
            title={gt`Browser permissions`}
            description={gt`After changing browser permissions, run “Restart agent session” from the command palette.`}
            control={
              <Button
                size="sm"
                variant="outline"
                render={<Link to="/settings/browser" search={{ machine: environmentId }} />}
              >{gt`Open browser settings`}</Button>
            }
          />
          <SettingsRow
            title={gt`Remove mail`}
            description={gt`Agents stop using it. You stay signed in inside the browser until you sign out there.`}
            control={
              <Button
                size="sm"
                variant="outline"
                disabled={locked}
                onClick={() => save(null)}
              >{gt`Remove`}</Button>
            }
          />
        </>
      ) : null}
    </SettingsSection>
  );
}
