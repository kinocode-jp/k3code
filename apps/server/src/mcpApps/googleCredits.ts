import * as NodeModule from "node:module";
import type { GoogleUsageResult } from "@t3tools/contracts";
import type { BrowserContext, Page } from "playwright-core";

import { NO_SIGN_IN_BROWSER, openSignInBrowser } from "./signInBrowser.ts";

const requirePlaywright = NodeModule.createRequire(import.meta.url);
type Balances = Extract<GoogleUsageResult, { kind: "balances" }>;

export function creditRows(table: readonly (readonly string[])[]): Balances["rows"] {
  const header = table[0]?.map((cell) => cell.trim().toLowerCase().replace(/\s+/g, " ")) ?? [];
  const find = (pattern: RegExp) => header.findIndex((name) => pattern.test(name));
  const label = find(/^(credit name|name|クレジット名|名前)/);
  const remaining = find(/^(remaining (value|amount|balance)|balance|残額|残高|残りの金額)/);
  const until = find(/^(end date|expiration date|expires|終了日|有効期限)/);
  const scope = find(/^(scope|適用範囲|スコープ)/);
  const status = find(/^(status|ステータス|状態)/);
  if (label < 0 || remaining < 0 || until < 0) return [];
  return table.slice(1).flatMap((row) => {
    const cell = (i: number) => row[i]?.trim().slice(0, 240) ?? "";
    return cell(label) && cell(remaining)
      ? [
          {
            label: cell(label),
            remaining: cell(remaining),
            until: cell(until),
            scope: cell(scope),
            status: cell(status),
          },
        ]
      : [];
  });
}

export async function readCredits(
  directory: string,
  account: string,
  connect: boolean,
  signal: AbortSignal,
): Promise<GoogleUsageResult> {
  let page: Page;
  let shut: () => Promise<unknown>;
  if (connect) {
    const signIn = await openSignInBrowser(
      directory,
      "https://accounts.google.com/ServiceLogin?continue=" +
        encodeURIComponent(
          "https://console.cloud.google.com/billing/" + account + "/credits?hl=en",
        ),
      (url) => url.hostname === "console.cloud.google.com",
      signal,
    ).catch((error: unknown) => {
      if (signal.aborted) throw signal.reason;
      return error instanceof Error && error.message === NO_SIGN_IN_BROWSER
        ? ("browser" as const)
        : ("auth" as const);
    });
    if (typeof signIn === "string") return { kind: "error", reason: signIn };
    page = signIn.page;
    shut = signIn.close;
  } else {
    const { chromium } = requirePlaywright("playwright-core") as typeof import("playwright-core");
    let context: BrowserContext | undefined;
    for (const channel of ["chrome", "msedge", "chromium"]) {
      if (signal.aborted) throw signal.reason;
      context = await chromium
        .launchPersistentContext(directory, {
          channel,
          headless: true,
          locale: "en-US",
          args: ["--disk-cache-size=10485760", "--disable-background-networking"],
          acceptDownloads: false,
          chromiumSandbox: true,
          timeout: 12000,
          viewport: { width: 1320, height: 880 },
        })
        .catch(() => undefined);
      if (context) break;
    }
    if (!context) return { kind: "error", reason: "browser" };
    const browser = context;
    page =
      browser.pages()[0] ??
      (await browser.newPage().catch(async (error: unknown) => {
        await browser.close().catch(() => undefined);
        throw error;
      }));
    shut = () => browser.close().catch(() => undefined);
  }
  let closing: Promise<unknown> | undefined;
  const close = () => {
    closing ??= shut();
  };
  signal.addEventListener("abort", close, { once: true });
  try {
    if (signal.aborted) throw signal.reason;
    if (connect) await page.setViewportSize({ width: 1320, height: 880 });
    const path = "/billing/" + account + "/credits";
    await page.goto("https://console.cloud.google.com" + path + "?hl=en", {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });
    if (!connect && new URL(page.url()).hostname === "accounts.google.com")
      return { kind: "error", reason: "auth" };
    const target = (url: URL) =>
      url.origin === "https://console.cloud.google.com" && url.pathname.replace(/\/$/, "") === path;
    await page.waitForURL(target, {
      waitUntil: "domcontentloaded",
      timeout: connect ? 120000 : 15000,
    });
    const grid = page
      .locator('table, [role="table"], [role="grid"]')
      .filter({ hasText: /remaining (value|amount|balance)|残額|残高|残りの金額/i })
      .first();
    await grid
      .locator('td, [role="cell"], [role="gridcell"]')
      .first()
      .waitFor({ timeout: connect ? 90000 : 20000 });
    const rows: Balances["rows"][number][] = [];
    for (let i = 0; i < 20; i++) {
      if (!target(new URL(page.url()))) return { kind: "error", reason: "auth" };
      const data = await Promise.all(
        (await grid.locator('tr, [role="row"]').all()).map((row) =>
          row
            .locator('th,td,[role="columnheader"],[role="cell"],[role="gridcell"]')
            .allTextContents(),
        ),
      );
      const pageRows = creditRows(data);
      if (!pageRows.length || !target(new URL(page.url())))
        return { kind: "error", reason: "unavailable" };
      rows.push(...pageRows);
      const next = page.getByRole("button", { name: /^next page$|^次のページ$/i }).first();
      if (!(await next.isVisible()) || !(await next.isEnabled()))
        return { kind: "balances", account, rows };
      const previous = await grid.textContent();
      if (!previous) return { kind: "error", reason: "unavailable" };
      await next.click({ timeout: 3000 });
      await grid.filter({ hasNotText: previous }).waitFor({ timeout: 8000 });
      if ((await grid.textContent()) === previous) return { kind: "error", reason: "unavailable" };
    }
    return { kind: "error", reason: "unavailable" };
  } finally {
    signal.removeEventListener("abort", close);
    close();
    await closing;
  }
}
