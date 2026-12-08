import { expect } from "e2e";

import { createBot, sendToBot } from "./bots.ts";
import { test, WEB } from "./t3.ts";

test(
  "A bot's card points at its other conversations that wait on you",
  WEB,
  async ({ t3, app, screen }) => {
    const bot = await createBot(app.baseUrl ?? "", {
      name: "Approver",
      model: "approval",
      runtimeMode: "approval-required",
    });
    try {
      // The home thread stops on an approval, then a second conversation starts beside it.
      await sendToBot(bot, "Write the probe file");
      await t3.open(bot.home);
      await screen.getByRole("button", "New conversation").tap();

      await expect(screen.getByText("Needs you", { exact: true })).toBeVisible();
      await app.screenshot("needs-you");
      await screen.getByRole("button", "Approver Approval", { exact: true }).tap();
      await screen.getByRole("button", "Approve", { exact: true }).waitFor();
    } finally {
      await bot.remove();
    }
  },
);
