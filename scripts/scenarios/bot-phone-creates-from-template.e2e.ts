import { expect } from "e2e";

import { PHONE, test } from "./t3-mobile.ts";

// The phone app starts in K3's default language, Japanese, and a scenario cannot switch it.
const NEW_BOT = "新しいボット";
const START_FROM = "ひな形";
const PR_REVIEWER = "PR レビュー係";
const CREATE_BOT = "ボットを作る";

test(
  "A bot made on the phone from a template takes the template's name and opens its home thread",
  PHONE,
  async ({ t3, screen }) => {
    await t3.open("settings/bots");
    // The first load of the list, on a device that has just started the app, is slow.
    await expect(screen.getByText(NEW_BOT, { exact: true })).toBeVisible({ timeout: 120_000 });
    await screen.getByText(NEW_BOT, { exact: true }).tap();
    await screen.getByRole("button", START_FROM, { exact: false }).tap();
    await screen.getByText(PR_REVIEWER, { exact: true }).tap();
    await screen.getByRole("button", CREATE_BOT).tap();

    // The bot exists, so the list is no longer what is on screen: its home thread opened.
    await t3.go("settings/bots");
    await expect(screen.getByRole("button", `${PR_REVIEWER} を開く`)).toBeVisible();
  },
);
