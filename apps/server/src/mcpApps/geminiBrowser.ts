import * as NodeModule from "node:module";
import * as Schema from "effect/Schema";
import type { BrowserContext, Page } from "playwright-core";

import { openSignInBrowser } from "./signInBrowser.ts";

const requirePlaywright = NodeModule.createRequire(import.meta.url);
const app = "https://gemini.google.com/app";

export class GeminiSignedOut extends Schema.TaggedError<GeminiSignedOut>()("GeminiSignedOut", {}) {}

// Gemini の画面は同じ要素の非表示の控えを先頭に持つので、表示中のものから選ぶ。
const shown = (page: Page, selector: string) =>
  page.locator(selector).filter({ visible: true }).first();

const accountLink = (page: Page) =>
  shown(
    page,
    'a[href*="accounts.google.com/SignOutOptions"], a[aria-label*="@"][href*="accounts.google.com"]',
  );

async function signedInEditor(page: Page, timeout: number) {
  await accountLink(page).waitFor({ timeout });
  const editor = shown(page, 'rich-textarea [contenteditable="true"]');
  await editor.waitFor({ timeout });
  return editor;
}

export async function runGeminiBrowser(
  directory: string,
  prompt: string | null,
  signal: AbortSignal,
) {
  if (prompt === null) {
    const browser = await openSignInBrowser(
      directory,
      "https://accounts.google.com/ServiceLogin?continue=" + encodeURIComponent(app),
      (url) => url.hostname === "gemini.google.com",
      signal,
    );
    try {
      // 初回は利用規約などの画面が挟まるので、入力欄が出るまで長めに待つ。
      await signedInEditor(browser.page, 180_000);
      return "";
    } finally {
      await browser.close();
    }
  }
  const { chromium } = requirePlaywright("playwright-core") as typeof import("playwright-core");
  let context: BrowserContext | undefined;
  for (const channel of ["chrome", "msedge", "chromium"]) {
    signal.throwIfAborted();
    context = await chromium
      .launchPersistentContext(directory, {
        channel,
        headless: true,
        chromiumSandbox: true,
        acceptDownloads: false,
        args: ["--disk-cache-size=10485760"],
      })
      .catch(() => undefined);
    if (context) break;
  }
  if (!context) throw new Error("Chrome または Edge が必要です。");
  const close = () => void context.close().catch(() => {});
  signal.addEventListener("abort", close, { once: true });
  try {
    signal.throwIfAborted();
    const page = context.pages()[0] ?? (await context.newPage());
    const timeout = 30_000;
    await page.goto(app, { waitUntil: "domcontentloaded" });
    if (new URL(page.url()).origin === "https://accounts.google.com") {
      throw new GeminiSignedOut();
    }
    await page.waitForURL("https://gemini.google.com/**", {
      timeout,
      waitUntil: "domcontentloaded",
    });
    const login = shown(page, 'a[href*="accounts.google.com/ServiceLogin"]');
    const account = accountLink(page);
    await account.or(login).first().waitFor({ timeout });
    if (!(await account.isVisible()) && (await login.isVisible())) throw new GeminiSignedOut();
    const editor = await signedInEditor(page, timeout);
    const responses = page.locator("model-response");
    const index = await responses.count();
    if (new URL(page.url()).origin !== new URL(app).origin) throw new Error("Gemini Web");
    await editor.fill(prompt);
    await editor.press("Enter");
    const response = responses.nth(index);
    const body = response.locator("message-content").last();
    await body.waitFor({ timeout: 120_000 });
    await response
      .locator('button[data-test-id="copy-button"], button.copy-button, copy-button')
      .first()
      .waitFor({ timeout: 120_000 });
    const text = (await body.innerText()).trim();
    if (!text) throw new Error("Gemini Web");
    return text;
  } finally {
    signal.removeEventListener("abort", close);
    await context.close().catch(() => {});
  }
}
