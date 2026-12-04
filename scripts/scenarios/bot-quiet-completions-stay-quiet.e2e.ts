import { createBot, sendToBot } from "./bots.ts";
import { test, WEB } from "./t3.ts";

// Toasts show for other threads only once this setting is on.
const NOTIFY = { inAppNotifications: true } as const;
const FINISH = { model: "todo-list", runtimeMode: "full-access" } as const;

test(
  "A bot told to work quietly does not announce that it finished",
  WEB,
  async ({ t3, app, screen }) => {
    const origin = app.baseUrl ?? "";
    const quiet = await createBot(origin, { name: "Quiet one", ...FINISH });
    const loud = await createBot(origin, { name: "Loud one", ...FINISH });
    // A toast shows only for a thread that is not the one on screen.
    const project = await t3.project("elsewhere");
    const elsewhere = await t3.thread({ project, title: "Elsewhere", messages: ["Start"] });
    try {
      await t3.open(quiet.home, NOTIFY);
      await screen.getByRole("button", "More bot actions").tap();
      await screen.getByRole("menuitemcheckbox", "Tell me when it finishes").tap();

      await t3.open(elsewhere, NOTIFY);
      // A thread already waiting when the page loads is not announced, so let the page load first.
      await screen.getByRole("heading", "Elsewhere").waitFor();
      const toasts = await t3.recordToasts();
      await sendToBot(quiet, "Go");
      await sendToBot(loud, "Go");

      // The quiet bot finished first. Once the loud one has announced itself, a missing toast
      // for the quiet one is the answer, with no waiting for it.
      await toasts.waitFor("Thread completed | Loud one");
      await app.screenshot("loud-announces-quiet-does-not");
      const shown = await toasts.shown();
      if (shown.includes("Thread completed | Quiet one")) {
        throw new Error(`The quiet bot announced itself. Shown: ${JSON.stringify(shown)}`);
      }
    } finally {
      await quiet.remove();
      await loud.remove();
    }
  },
);
