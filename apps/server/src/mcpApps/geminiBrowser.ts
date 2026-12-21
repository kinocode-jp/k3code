import * as NodeModule from "node:module";
import * as Schema from "effect/Schema";
import type { BrowserContext } from "playwright-core";

const requirePlaywright = NodeModule.createRequire(import.meta.url);
const app = "https://gemini.google.com/app";

export class GeminiSignedOut extends Schema.TaggedError<GeminiSignedOut>()("GeminiSignedOut", {}) {}

export async function runGeminiBrowser(
  directory: string,
  prompt: string | null,
  signal: AbortSignal,
) {
  const { chromium } = requirePlaywright("playwright-core") as typeof import("playwright-core");
  let context: BrowserContext | undefined;
  for (const channel of ["chrome", "msedge", "chromium"]) {
    signal.throwIfAborted();
    context = await chromium
      .launchPersistentContext(directory, {
        channel,
        headless: prompt !== null,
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
    const timeout = prompt === null ? 180_000 : 30_000;
    await page.goto(
      prompt === null
        ? "https://accounts.google.com/ServiceLogin?continue=" + encodeURIComponent(app)
        : app,
      { waitUntil: "domcontentloaded" },
    );
    if (prompt !== null && new URL(page.url()).origin === "https://accounts.google.com") {
      throw new GeminiSignedOut();
    }
    await page.waitForURL("https://gemini.google.com/**", {
      timeout,
      waitUntil: "domcontentloaded",
    });
    const account = page
      .locator(
        'a[href*="accounts.google.com/SignOutOptions"], a[aria-label*="@"][href*="accounts.google.com"]',
      )
      .first();
    if (prompt !== null) {
      const login = page.locator('a[href*="accounts.google.com/ServiceLogin"]').first();
      await account.or(login).first().waitFor({ timeout });
      if (!(await account.isVisible()) && (await login.isVisible())) throw new GeminiSignedOut();
    }
    await account.waitFor({ timeout });
    const editor = page.locator('rich-textarea [contenteditable="true"]').first();
    await editor.waitFor({ timeout });
    if (prompt === null) return "";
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
