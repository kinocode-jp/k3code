import { expect, it } from "@effect/vitest";
import { GoogleUsageRequest } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { geminiUsage } from "./GoogleUsage.ts";
import { creditRows } from "./googleCredits.ts";

it("付与時の金額を残高と取り違えず、ゼロと取得不能を区別する", () => {
  expect(
    creditRows([
      ["Credit name", "Original value", "End date"],
      ["Promo", "$50", "Dec"],
    ]),
  ).toEqual([]);
  expect(
    creditRows([
      ["Credit name", "Original value", "End date", "Remaining value", "Scope"],
      ["Promo", "$50", "Dec", "$0", "AI"],
    ]),
  ).toEqual([{ label: "Promo", remaining: "$0", scope: "AI", until: "Dec", status: "" }]);
});

it("Gemini の使用率と残量を区別し、リセット日時がない枠も残す", () => {
  expect(
    geminiUsage(
      "Gemini Subscription: AI Pro\n• Weekly: 38% remaining (62% used) (resets: Friday)\n• Daily: N/A",
    ),
  ).toMatchObject({
    kind: "balances",
    account: "AI Pro",
    rows: [
      { remaining: "38%", until: "Friday" },
      { remaining: "N/A", until: "" },
    ],
  });
  expect(geminiUsage("Unknown response")).toEqual({ kind: "error", reason: "unavailable" });
});

it("API 変更のプロジェクトとサービスを単一の識別子に制限する", () => {
  const valid = Schema.is(GoogleUsageRequest);
  const request = {
    action: "disable",
    project: "sample-project",
    service: "compute.googleapis.com",
  };
  expect(valid(request)).toBe(true);
  expect(valid({ ...request, project: "--quiet" })).toBe(false);
  expect(valid({ ...request, service: "compute.googleapis.com --force" })).toBe(false);
});
