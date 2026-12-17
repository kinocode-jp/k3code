import { act } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi, beforeEach, afterEach } from "vite-plus/test";
import { useHtmlRenderSource } from "./useHtmlRenderSource";

const local = "file:///cache/k3relay-assets/preview.html";
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(() => vi.unstubAllGlobals());

function preview(read: (uri: string) => Promise<string>) {
  const container = document.createElement("div");
  const root = createRoot(container);
  const errors: string[] = [];
  function Page({ uri, platform }: { uri: string; platform: string }) {
    const { source } = useHtmlRenderSource(platform, uri, "#theme", read, () => errors.push(uri));
    return source ? <output>{JSON.stringify(source)}</output> : null;
  }
  return {
    errors,
    show: (uri: string, platform = "android") =>
      act(async () => root.render(<Page uri={uri} platform={platform} />)),
    source: () => (container.textContent ? JSON.parse(container.textContent) : null),
    [Symbol.asyncDispose]: async () => {
      await act(async () => root.unmount());
    },
  };
}

it("Androidのリレーでは書き込み済みページの本文を読み終えるまでWebViewにファイルURLを渡さない", async () => {
  const pending = Promise.withResolvers<string>();
  await using page = preview(() => pending.promise);
  await page.show(local);
  expect(page.source()).toBeNull();
  const html = "<main>チャート</main>";
  await act(async () => pending.resolve(html));
  expect(page.source()).toEqual({ html, baseUrl: "about:blank" });
  expect(page.errors).toEqual([]);
});

it("別の返信に移った後で前の読み込みが完了しても表示中のページを上書きしない", async () => {
  const pending = Promise.withResolvers<string>();
  await using page = preview(async (uri) => (uri === local ? pending.promise : "new"));
  await page.show(local);
  await page.show(local + "2");
  await act(async () => pending.resolve("old"));
  expect(page.source()).toEqual({ html: "new", baseUrl: "about:blank" });
});

it("空のキャッシュと読み込み失敗は再試行の対象にし、壊れたページを渡さない", async () => {
  await using page = preview(async (uri) => {
    if (uri === local) return "";
    throw new Error("read failed");
  });
  await page.show(local);
  await page.show(local + "2");
  expect(page.errors).toEqual([local, local + "2"]);
  expect(page.source()).toBeNull();
});

it("Androidの直接接続とiOSでは元のURLとテーマを保つ", async () => {
  const remote = "https://pc.example/api/assets/signed/preview.html";
  await using page = preview(async () => {
    throw new Error("unexpected file read");
  });
  await page.show(remote);
  expect(page.source()).toEqual({ uri: remote + "#theme" });
  await page.show(local, "ios");
  expect(page.source()).toEqual({ uri: local + "#theme" });
  expect(page.errors).toEqual([]);
});
