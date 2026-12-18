import { ProviderDriverKind } from "@t3tools/contracts";
import { defineProviderClient } from "@t3tools/provider-core/client";
import { OpenDesignSettings } from "./settings.ts";

export const openDesignClient = defineProviderClient({
  driverKind: ProviderDriverKind.make("opendesign"),
  label: "OpenDesign CLI",
  settingsSchema: OpenDesignSettings,
  icon: {
    viewBox: "0 0 24 24",
    fill: { light: "#6634CA", dark: "#B998FF" },
    paths: [
      {
        d: "M7 4a6 6 0 0 0-6 6v4a6 6 0 0 0 12 0v-4a6 6 0 0 0-6-6Zm0 3a3 3 0 0 1 3 3v4a3 3 0 0 1-6 0v-4a3 3 0 0 1 3-3Zm7-3h1a8 8 0 0 1 0 16h-1v-3h1a5 5 0 0 0 0-10h-1Z",
        fillRule: "evenodd",
      },
    ],
  },
});
