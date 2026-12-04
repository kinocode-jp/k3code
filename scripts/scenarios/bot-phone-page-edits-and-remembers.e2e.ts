import { expect } from "e2e";

import { createBot, readBotFile } from "./bots.ts";
import { PHONE, test } from "./t3-mobile.ts";

// The phone app starts in K3's default language, Japanese, and a scenario cannot switch it.
const BOT_SETTINGS = "ボットの設定";
const EDIT_BOT = "ボットを編集";
const NAME = "名前";
const SAVE = "保存";
const FACTS_IT_KEEPS = "覚えた事実";
const LOOK_AROUND = "見回り";

test(
  "A bot's own page on the phone renames it, edits what it remembers and turns on look around",
  PHONE,
  async ({ t3, screen }) => {
    const bot = await createBot(
      t3.server.origin,
      { name: "Settings bot", model: "todo-list", runtimeMode: "full-access" },
      t3.server.home,
    );
    try {
      await t3.open("settings/bots");
      await screen.getByRole("button", "Settings bot の操作").tap();
      await screen.getByText(BOT_SETTINGS, { exact: true }).tap();

      // Rename.
      await screen.getByText(EDIT_BOT, { exact: true }).tap();
      await screen.getByRole("textbox", NAME).fill("Renamed bot");
      await screen.getByRole("button", SAVE).tap();
      await expect(screen.getByText("Renamed bot", { exact: true }).first()).toBeVisible();

      // What it remembers is written to the server.
      await screen.getByText(FACTS_IT_KEEPS, { exact: true }).tap();
      await screen.getByRole("textbox", "MEMORY.md").fill("- Likes blue");
      await screen.getByRole("button", SAVE).tap();
      await expect(screen.getByText("Renamed bot", { exact: true }).first()).toBeVisible();
      const memory = await readBotFile(bot, "MEMORY.md", t3.server.origin);
      if (!memory.includes("Likes blue")) throw new Error(`MEMORY.md holds: ${memory}`);

      // Look around is one scheduled task, and the page reads it back as on.
      const lookAround = screen.getByRole("switch", LOOK_AROUND);
      await lookAround.tap();
      await expect(lookAround).toBeChecked();
    } finally {
      await bot.remove().catch(() => {});
    }
  },
);
