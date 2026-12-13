import { createFileRoute } from "@tanstack/react-router";

import { QuickPromptsSettingsPage } from "../components/settings/QuickPrompts";

export const Route = createFileRoute("/_chat/settings/quick-prompts")({
  component: QuickPromptsSettingsPage,
});
