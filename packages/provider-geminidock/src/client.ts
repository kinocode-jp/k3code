import { defineProviderClient } from "@t3tools/provider-core/client";
import { GeminiDockSettings, kind } from "./settings.ts";

export const geminiDockClient = defineProviderClient({
  driverKind: kind,
  label: "Gemini Web",
  featured: false,
  settingsSchema: GeminiDockSettings,
  icon: {
    viewBox: "0 0 24 24",
    fill: { light: "#3459C7", dark: "#91ABFF" },
    paths: [{ d: "M12 1Q13 11 23 12Q13 13 12 23Q11 13 1 12Q11 11 12 1Z" }],
  },
});
