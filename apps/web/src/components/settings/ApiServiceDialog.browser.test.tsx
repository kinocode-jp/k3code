import { EnvironmentId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { fakeTimers, render } from "../../../test/render";
import {
  useEnvironmentSettings,
  usePersistEnvironmentProviderInstanceMutation,
} from "../../hooks/useSettings";
import { readLocalApi } from "../../localApi";
import { readEnvironmentScope } from "../../state/session";
import { ApiServiceDialog } from "./ApiServiceDialog";

vi.mock("../../hooks/useSettings", { spy: true });
vi.mock("../../localApi", { spy: true });
vi.mock("../../state/session", { spy: true });

// Each test's stubbed globals and spy mocks outlive it otherwise; `using` scopes them to it.
function stubsAndMocks() {
  return {
    [Symbol.dispose]: () => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    },
  };
}

async function sha256Base64Url(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  let binary = "";
  for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

describe("API サービスの追加画面", () => {
  it("送り先を見せたうえで、キーを秘密の値として登録する", async () => {
    using _cleanup = stubsAndMocks();
    const persist = vi.fn().mockResolvedValue({ _tag: "Success" });
    vi.mocked(usePersistEnvironmentProviderInstanceMutation).mockReturnValue(persist);
    vi.mocked(useEnvironmentSettings).mockReturnValue({ providerInstances: {} } as never);
    vi.mocked(readEnvironmentScope).mockReturnValue(true);
    const onClose = vi.fn();
    await using screen = await render(
      <ApiServiceDialog
        environmentId={EnvironmentId.make("local")}
        environmentLabel="このパソコン"
        onClose={onClose}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Mistral", exact: true }));
    await expect
      .element(screen.getByLabelText("The key is sent to"))
      .toHaveValue("https://api.mistral.ai/v1");
    await userEvent.fill(screen.getByLabelText("API key"), "secret-key");
    // 見た目の定義がないテスト画面では背景の層がボタンに重なるので、Enter で送る。
    await userEvent.keyboard("{Enter}");

    await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(persist).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        operation: "create",
        instanceId: "api_mistral",
        instance: expect.objectContaining({
          driver: "opencode",
          environment: [{ name: "K3_API_SERVICE_KEY", value: "secret-key", sensitive: true }],
        }),
      }),
    );
  });

  it("キノコードではブラウザログインから PKCE 検証付きで自動取得して登録する", async () => {
    using _cleanup = stubsAndMocks();
    const persist = vi.fn().mockResolvedValue({ _tag: "Success" });
    const openExternal = vi.fn().mockResolvedValue(undefined);
    vi.mocked(usePersistEnvironmentProviderInstanceMutation).mockReturnValue(persist);
    vi.mocked(useEnvironmentSettings).mockReturnValue({ providerInstances: {} } as never);
    vi.mocked(readEnvironmentScope).mockReturnValue(true);
    vi.mocked(readLocalApi).mockReturnValue({
      shell: { openExternal },
    } as never);

    let capturedChallenge = "";
    let capturedVerifier = "";
    let pollCount = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, string>;
      if (url.endsWith("/k3-auth/start")) {
        capturedChallenge = body.code_challenge ?? "";
        return new Response(
          JSON.stringify({
            session_id: "sess-123",
            verification_url: "https://kinocode.jp/k3-auth?session=sess-123",
            expires_in: 600,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/k3-auth/poll")) {
        capturedVerifier = body.code_verifier ?? "";
        pollCount += 1;
        return new Response(
          JSON.stringify(
            pollCount === 1
              ? { status: "pending" }
              : { status: "approved", api_key: "kino_browser_key_123" },
          ),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const onClose = vi.fn();
    await using screen = await render(
      <ApiServiceDialog
        environmentId={EnvironmentId.make("local")}
        environmentLabel="このパソコン"
        onClose={onClose}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "キノコード", exact: true }));
    await userEvent.click(screen.getByRole("button", { name: "Sign in with browser" }));

    await vi.waitFor(() =>
      expect(openExternal).toHaveBeenCalledWith("https://kinocode.jp/k3-auth?session=sess-123"),
    );
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce(), { timeout: 6000 });
    expect(capturedChallenge).not.toBe("");
    expect(await sha256Base64Url(capturedVerifier)).toBe(capturedChallenge);
    expect(persist).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        operation: "create",
        instanceId: "api_kinocode",
        instance: expect.objectContaining({
          driver: "opencode",
          environment: [
            { name: "K3_API_SERVICE_KEY", value: "kino_browser_key_123", sensitive: true },
          ],
        }),
      }),
    );
  });

  it("保存失敗時は待機状態に残らずエラー表示へ戻る", async () => {
    using _cleanup = stubsAndMocks();
    const persist = vi
      .fn()
      .mockResolvedValue({ _tag: "Failure", cause: Cause.fail(new Error("save failed")) });
    const openExternal = vi.fn().mockResolvedValue(undefined);
    vi.mocked(usePersistEnvironmentProviderInstanceMutation).mockReturnValue(persist);
    vi.mocked(useEnvironmentSettings).mockReturnValue({ providerInstances: {} } as never);
    vi.mocked(readEnvironmentScope).mockReturnValue(true);
    vi.mocked(readLocalApi).mockReturnValue({
      shell: { openExternal },
    } as never);

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/k3-auth/start")) {
          return new Response(
            JSON.stringify({
              session_id: "sess-fail",
              verification_url: "https://kinocode.jp/k3-auth?session=sess-fail",
              expires_in: 600,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ status: "approved", api_key: "kino_key_fail_save" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );

    const onClose = vi.fn();
    await using screen = await render(
      <ApiServiceDialog
        environmentId={EnvironmentId.make("local")}
        environmentLabel="このパソコン"
        onClose={onClose}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "キノコード", exact: true }));
    await userEvent.click(screen.getByRole("button", { name: "Sign in with browser" }));

    await expect.element(screen.getByText("Could not save the API service.")).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("不正な verification_url は開かずにエラーにする", async () => {
    using _cleanup = stubsAndMocks();
    const persist = vi.fn().mockResolvedValue({ _tag: "Success" });
    const openExternal = vi.fn().mockResolvedValue(undefined);
    vi.mocked(usePersistEnvironmentProviderInstanceMutation).mockReturnValue(persist);
    vi.mocked(useEnvironmentSettings).mockReturnValue({ providerInstances: {} } as never);
    vi.mocked(readEnvironmentScope).mockReturnValue(true);
    vi.mocked(readLocalApi).mockReturnValue({
      shell: { openExternal },
    } as never);

    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              session_id: "sess-bad",
              verification_url: "javascript:alert(1)",
              expires_in: 600,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
      ),
    );

    await using screen = await render(
      <ApiServiceDialog
        environmentId={EnvironmentId.make("local")}
        environmentLabel="このパソコン"
        onClose={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "キノコード", exact: true }));
    await userEvent.click(screen.getByRole("button", { name: "Sign in with browser" }));

    await expect
      .element(screen.getByText("Browser sign-in returned an invalid response."))
      .toBeVisible();
    expect(openExternal).not.toHaveBeenCalled();
  });

  it("別オリジンの verification_url は開かずにエラーにする", async () => {
    using _cleanup = stubsAndMocks();
    const openExternal = vi.fn().mockResolvedValue(undefined);
    vi.mocked(usePersistEnvironmentProviderInstanceMutation).mockReturnValue(vi.fn());
    vi.mocked(useEnvironmentSettings).mockReturnValue({ providerInstances: {} } as never);
    vi.mocked(readEnvironmentScope).mockReturnValue(true);
    vi.mocked(readLocalApi).mockReturnValue({
      shell: { openExternal },
    } as never);

    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              session_id: "sess-evil",
              verification_url: "https://evil.example/k3-auth?session=sess-evil",
              expires_in: 600,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
      ),
    );

    await using screen = await render(
      <ApiServiceDialog
        environmentId={EnvironmentId.make("local")}
        environmentLabel="このパソコン"
        onClose={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "キノコード", exact: true }));
    await userEvent.click(screen.getByRole("button", { name: "Sign in with browser" }));

    await expect
      .element(screen.getByText("Browser sign-in returned an invalid response."))
      .toBeVisible();
    expect(openExternal).not.toHaveBeenCalled();
  });

  it("Cancel sign-in 押下後は待機を中止し、遅延応答でも保存しない", async () => {
    using _cleanup = stubsAndMocks();
    const persist = vi.fn().mockResolvedValue({ _tag: "Success" });
    const openExternal = vi.fn().mockResolvedValue(undefined);
    vi.mocked(usePersistEnvironmentProviderInstanceMutation).mockReturnValue(persist);
    vi.mocked(useEnvironmentSettings).mockReturnValue({ providerInstances: {} } as never);
    vi.mocked(readEnvironmentScope).mockReturnValue(true);
    vi.mocked(readLocalApi).mockReturnValue({
      shell: { openExternal },
    } as never);

    let resolvePoll: ((res: Response) => void) | undefined;
    const pollStarted = new Promise<void>((resolve) => {
      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL) => {
          if (String(input).endsWith("/k3-auth/start")) {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  session_id: "sess-cancel",
                  verification_url: "https://kinocode.jp/k3-auth?session=sess-cancel",
                  expires_in: 600,
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
              ),
            );
          }
          resolve();
          return new Promise<Response>((res) => {
            resolvePoll = res;
          });
        }),
      );
    });

    const onClose = vi.fn();
    await using screen = await render(
      <ApiServiceDialog
        environmentId={EnvironmentId.make("local")}
        environmentLabel="このパソコン"
        onClose={onClose}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "キノコード", exact: true }));
    await userEvent.click(screen.getByRole("button", { name: "Sign in with browser" }));
    await pollStarted;

    await userEvent.click(screen.getByRole("button", { name: "Cancel sign-in" }));
    await expect
      .element(screen.getByRole("button", { name: "Sign in with browser" }))
      .toBeVisible();

    using _timers = fakeTimers();
    resolvePoll?.(
      new Response(JSON.stringify({ status: "approved", api_key: "kino_late_after_cancel" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    // Drains the cancelled poll's response handling; no component timer to advance past.
    await vi.advanceTimersByTimeAsync(20);
    expect(persist).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("userinfo を含む verification_url は開かずにエラーにする", async () => {
    using _cleanup = stubsAndMocks();
    const openExternal = vi.fn().mockResolvedValue(undefined);
    vi.mocked(usePersistEnvironmentProviderInstanceMutation).mockReturnValue(vi.fn());
    vi.mocked(useEnvironmentSettings).mockReturnValue({ providerInstances: {} } as never);
    vi.mocked(readEnvironmentScope).mockReturnValue(true);
    vi.mocked(readLocalApi).mockReturnValue({
      shell: { openExternal },
    } as never);

    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              session_id: "sess-userinfo",
              verification_url: "https://user@kinocode.jp/k3-auth?session=sess-userinfo",
              expires_in: 600,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
      ),
    );

    await using screen = await render(
      <ApiServiceDialog
        environmentId={EnvironmentId.make("local")}
        environmentLabel="このパソコン"
        onClose={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "キノコード", exact: true }));
    await userEvent.click(screen.getByRole("button", { name: "Sign in with browser" }));

    await expect
      .element(screen.getByText("Browser sign-in returned an invalid response."))
      .toBeVisible();
    expect(openExternal).not.toHaveBeenCalled();
  });

  it("セッション期限切れ(404)時はエラー表示へ遷移する", async () => {
    using _cleanup = stubsAndMocks();
    vi.mocked(usePersistEnvironmentProviderInstanceMutation).mockReturnValue(vi.fn());
    vi.mocked(useEnvironmentSettings).mockReturnValue({ providerInstances: {} } as never);
    vi.mocked(readEnvironmentScope).mockReturnValue(true);
    vi.mocked(readLocalApi).mockReturnValue({
      shell: { openExternal: vi.fn().mockResolvedValue(undefined) },
    } as never);

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).endsWith("/k3-auth/start")) {
          return new Response(
            JSON.stringify({
              session_id: "sess-expired",
              verification_url: "https://kinocode.jp/k3-auth?session=sess-expired",
              expires_in: 600,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ status: "expired" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );

    await using screen = await render(
      <ApiServiceDialog
        environmentId={EnvironmentId.make("local")}
        environmentLabel="このパソコン"
        onClose={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "キノコード", exact: true }));
    await userEvent.click(screen.getByRole("button", { name: "Sign in with browser" }));

    await expect
      .element(screen.getByText("The sign-in session expired. Please try again."))
      .toBeVisible();
  });
});
