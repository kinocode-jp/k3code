import { createFileRoute } from "@tanstack/react-router";
import { KinocodeAccountSettings } from "../components/settings/KinocodeAccountSettings";

function SettingsKinocodeRoute() {
  return <KinocodeAccountSettings />;
}

export const Route = createFileRoute("/_chat/settings/kinocode")({
  component: SettingsKinocodeRoute,
});
