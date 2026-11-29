import { createFileRoute } from "@tanstack/react-router";
import { BrowserImportSourceId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { BrowserSettingsPanel } from "../components/settings/IntegrationsSettings";

const isBrowserImportSourceId = Schema.is(BrowserImportSourceId);

function SettingsBrowserRoute() {
  const { importFrom } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <BrowserSettingsPanel
      importRequest={
        importFrom === undefined
          ? undefined
          : {
              sourceId: importFrom,
              onHandled: () =>
                void navigate({
                  search: (previous) => {
                    const next = { ...previous };
                    delete next.importFrom;
                    return next;
                  },
                  replace: true,
                }),
            }
      }
    />
  );
}

export const Route = createFileRoute("/_chat/settings/browser")({
  // ほかの画面から、取り込み元を選んだ状態でブラウザの取り込みを開くためのリンク。
  validateSearch: (raw: Record<string, unknown>): { importFrom?: BrowserImportSourceId } =>
    isBrowserImportSourceId(raw.importFrom) ? { importFrom: raw.importFrom } : {},
  component: SettingsBrowserRoute,
});
