import { expect } from "e2e";

import { createBot } from "./bots.ts";
import { PHONE, test } from "./t3-mobile.ts";

// The phone app starts in K3's default language, Japanese, and a scenario cannot switch it. These
// are its labels for "Open {name}", "Actions for {name}", "New conversation", "Delete" and "Cancel".
const OPEN = "Phone bot を開く";
const ACTIONS = "Phone bot の操作";
const NEW_CONVERSATION = "新しい会話";
const DELETE = "削除";
const CANCEL = "キャンセル";

test(
  "A bot's menu on the phone starts a conversation and deletes the bot after a confirmation",
  PHONE,
  async ({ t3, screen }) => {
    const bot = await createBot(
      t3.server.origin,
      { name: "Phone bot", model: "todo-list", runtimeMode: "full-access" },
      t3.server.home,
    );
    const row = screen.getByRole("button", OPEN);
    const actions = screen.getByRole("button", ACTIONS);
    try {
      await t3.open("settings/bots");
      await expect(row).toBeVisible({ timeout: 60_000 });

      // New conversation opens a thread, so the list is no longer on screen.
      await actions.tap();
      await screen.getByText(NEW_CONVERSATION, { exact: true }).tap();
      await expect(row).not.toBeVisible();

      // A cancelled delete keeps the bot; a confirmed one removes it.
      await t3.go("settings/bots");
      await actions.tap();
      await screen.getByText(DELETE, { exact: true }).tap();
      await screen.getByText(CANCEL, { exact: true }).tap();
      await expect(row).toBeVisible();
      await actions.tap();
      await screen.getByText(DELETE, { exact: true }).tap();
      await screen.getByText(DELETE, { exact: true }).tap();
      await expect(row).not.toBeVisible();
    } finally {
      await bot.remove().catch(() => {});
    }
  },
);
