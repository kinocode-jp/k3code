import { createFileRoute } from "@tanstack/react-router";

import { BotDetailSettings } from "../components/settings/BotDetailSettings";
import { BotsSettings } from "../components/settings/BotsSettings";
import { validateBotSettingsSearch } from "../components/settings/botSettingsSearch";
import { useEnvironments } from "../state/environments";

function SettingsBotsRoute() {
  const { botHost, botId, page } = Route.useSearch();
  const { environments } = useEnvironments();
  const environment = environments.find((candidate) => candidate.environmentId === botHost);
  if (botId === undefined || environment === undefined) {
    return <BotsSettings />;
  }
  return (
    <BotDetailSettings
      key={`${environment.environmentId}:${botId}`}
      environment={environment}
      botId={botId}
      page={page ?? "settings"}
    />
  );
}

export const Route = createFileRoute("/_chat/settings/bots")({
  validateSearch: validateBotSettingsSearch,
  component: SettingsBotsRoute,
});
