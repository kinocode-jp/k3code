import { deviceSection } from "../components/settings/settingsSearch";
import { createFileRoute, useLocation } from "@tanstack/react-router";

import { GeneralSettingsPanel } from "../components/settings/SettingsPanels";

function SettingsGeneralRoute() {
  const section = useLocation({ select: (location) => deviceSection(location.hash) });
  return <GeneralSettingsPanel section={section} />;
}

export const Route = createFileRoute("/_chat/settings/general")({
  component: SettingsGeneralRoute,
});
