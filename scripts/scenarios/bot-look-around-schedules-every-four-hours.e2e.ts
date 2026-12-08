import { expect } from "e2e";

import { createBot } from "./bots.ts";
import { test, WEB } from "./t3.ts";

test(
  "Turning on a bot's look around schedules one task for every four hours",
  WEB,
  async ({ t3, app, screen }) => {
    const bot = await createBot(app.baseUrl ?? "", {
      name: "Watcher",
      model: "todo-list",
      runtimeMode: "full-access",
    });
    try {
      await t3.open(bot.home);
      const lookAround = screen.getByRole("switch", "Look around");
      await lookAround.tap();
      await expect(lookAround).toBeChecked();

      await t3.open("/settings/scheduled-tasks");
      await expect(screen.getByText("Every 240 min", { exact: false })).toBeVisible();
      await expect(screen.getByRole("link", "Watcher", { exact: true })).toBeVisible();
      await app.screenshot("look-around-task");

      // The switch finds its own task again, so it reads as on and a second tap turns it off.
      await t3.open(bot.home);
      await expect(screen.getByRole("switch", "Look around")).toBeChecked();
    } finally {
      await bot.remove();
    }
  },
);
