import { SettingsDirectory } from "../components/settings/SettingsDirectory";
import { useSettingsPage } from "../components/settings/useSettingsPage";
import { createFileRoute } from "@tanstack/react-router";

import { GeneralSettingsPanel } from "../components/settings/SettingsPanels";

function SettingsGeneralRoute() {
  const page = useSettingsPage("/settings/general");
  return page.directory ? (
    <SettingsDirectory key={page.anchor} category={page.category} changed={page.changed} />
  ) : (
    <GeneralSettingsPanel anchor={page.anchor} />
  );
}

export const Route = createFileRoute("/_chat/settings/general")({
  component: SettingsGeneralRoute,
});
