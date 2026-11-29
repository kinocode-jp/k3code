import { describe, expect, it, vi } from "vite-plus/test";

import { makeGuestRelayTransport } from "./guestTransport";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe("makeGuestRelayTransport", () => {
  it("sends the guest session in a header once redeem returns it, never before", async () => {
    const seen: Array<string | null> = [];
    const onSession = vi.fn();
    const transport = makeGuestRelayTransport({
      tunnel: {
        fetch: async (_request, init) => {
          seen.push(new Headers(init?.headers).get("authorization"));
          return Response.json({ token: "token-1" });
        },
      },
      session: null,
      onSession,
    });
    await transport.acceptRedeem(await transport.fetch("/api/guest/redeem", { method: "POST" }));
    await transport.fetch("/api/guest/session?share=a");
    expect(seen).toEqual([null, "K3Guest token-1"]);
    expect(onSession).toHaveBeenCalledWith("token-1");
  });

  it("refuses a redeem answer without a session", async () => {
    const transport = makeGuestRelayTransport({
      tunnel: { fetch: async () => new Response(null, { status: 204 }) },
      session: null,
      onSession: () => {},
    });
    await expect(transport.acceptRedeem(new Response("{}"))).rejects.toThrow();
  });

  it("loads an image over the relay once and hands back a blob URL", async () => {
    const fetched: Array<string> = [];
    const transport = makeGuestRelayTransport({
      tunnel: {
        fetch: async (request) => {
          fetched.push(String(request));
          return new Response(PNG, { headers: { "content-type": "image/png" } });
        },
      },
      session: "token-1",
      onSession: () => {},
    });
    const changed = vi.fn();
    transport.subscribeAssets(changed);
    const path = "/api/guest/attachment?share=a&id=b";
    expect(transport.assetUrl(path)).toBeUndefined();
    expect(transport.assetUrl(path)).toBeUndefined();
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    expect(transport.assetUrl(path)).toMatch(/^blob:/);
    expect(transport.assetsVersion()).toBe(1);
    expect(fetched).toEqual([path]);
  });

  it("opens server-sent events over the relay with the session header", () => {
    const opened: Array<{ url: string; headers: unknown }> = [];
    class FakeEventSource {
      static readonly CONNECTING = 0 as const;
      static readonly OPEN = 1 as const;
      static readonly CLOSED = 2 as const;
      readonly url: string;
      readonly withCredentials = false as const;
      readyState = 1;
      onopen = null;
      onmessage = null;
      onerror = null;
      constructor(url: string, init?: { readonly headers?: unknown }) {
        this.url = url;
        opened.push({ url, headers: init?.headers });
      }
      addEventListener() {}
      removeEventListener() {}
      close() {}
    }
    const transport = makeGuestRelayTransport({
      tunnel: { fetch: async () => new Response(), eventSourceConstructor: FakeEventSource },
      session: "token-1",
      onSession: () => {},
    });
    transport.openEvents("/api/guest/stream?share=a", { onMessage: () => {}, onError: () => {} });
    expect(opened).toEqual([
      { url: "/api/guest/stream?share=a", headers: { authorization: "K3Guest token-1" } },
    ]);
  });
});
