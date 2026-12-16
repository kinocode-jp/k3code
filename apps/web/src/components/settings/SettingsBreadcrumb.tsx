import { useSettingsPage } from "./useSettingsPage";
import { useNavigate } from "@tanstack/react-router";
import { msg, useGT, useMessages } from "gt-react";

import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "../WorkspaceBreadcrumb";
import { SETTINGS_SECTION_LABELS } from "./settingsSearch";

const SETTINGS_LABEL = msg("Settings");

const SETTINGS_BREADCRUMB_LABELS: Readonly<Record<string, string>> = {
  ...SETTINGS_SECTION_LABELS,
  "/settings/diagnostics": msg("Diagnostics"),
  "/settings/open-source-licenses": msg("Open source licenses"),
};

function settingsBreadcrumbLabel(pathname: string): string | null {
  const normalizedPathname = pathname.replace(/\/+$/, "") || "/";
  return SETTINGS_BREADCRUMB_LABELS[normalizedPathname] ?? null;
}

export function SettingsBreadcrumb({ pathname }: { pathname: string }) {
  const gt = useGT();
  const m = useMessages();
  const { category, changed, directory, topic } = useSettingsPage(pathname);
  const navigate = useNavigate();
  const sectionLabel = topic?.title ?? settingsBreadcrumbLabel(pathname);
  const label = changed ? gt`Changed settings` : m(category.title);

  return (
    <WorkspaceBreadcrumb ariaLabel={gt`Settings breadcrumb`}>
      {directory ? null : sectionLabel ? (
        <>
          <WorkspaceBreadcrumbItem>
            <button
              type="button"
              className="truncate hover:text-foreground"
              onClick={() =>
                void navigate({
                  to: "/settings/general",
                  hash: "browse-" + category.id,
                  replace: true,
                  hashScrollIntoView: false,
                })
              }
            >
              {label}
            </button>
          </WorkspaceBreadcrumbItem>
          <WorkspaceBreadcrumbSeparator />
        </>
      ) : null}
      <WorkspaceBreadcrumbItem current className="truncate">
        {directory ? label : m(sectionLabel ?? SETTINGS_LABEL)}
      </WorkspaceBreadcrumbItem>
    </WorkspaceBreadcrumb>
  );
}
