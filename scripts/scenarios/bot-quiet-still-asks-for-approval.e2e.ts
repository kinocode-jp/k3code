import { createBot, sendToBot } from "./bots.ts";
import { test, WEB } from "./t3.ts";

// Toasts show for other threads only once this setting is on.
const NOTIFY = { inAppNotifications: true } as const;

test(
  "A bot told to work quietly still asks for the approval it cannot go on without",
  WEB,
  async ({ t3, app, screen }) => {
    const bot = await createBot(app.baseUrl ?? "", {
      name: "Quiet approver",
      model: "approval",
      runtimeMode: "approval-required",
    });
    const project = await t3.project("elsewhere");
    const elsewhere = await t3.thread({ project, title: "Elsewhere", messages: ["Start"] });
    try {
      await t3.open(bot.home, NOTIFY);
      await screen.getByRole("button", "More bot actions").tap();
      await screen.getByRole("menuitemcheckbox", "Tell me when it finishes").tap();

      await t3.open(elsewhere, NOTIFY);
      // A thread already waiting when the page loads is not announced, so let the page load first.
      await screen.getByRole("heading", "Elsewhere").waitFor();
      const toasts = await t3.recordToasts();
      await sendToBot(bot, "Write the probe file");

      await toasts.waitFor("Approval needed | Quiet approver");
      await app.screenshot("quiet-bot-asks");
    } finally {
      await bot.remove();
    }
  },
);
