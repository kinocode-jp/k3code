import { describe, expect, it } from "vite-plus/test";

import { webhookAddress } from "./webhookAddress.ts";

const endpoint = {
  path: "/hooks/abc",
  url: null,
  hasSecret: true,
};

describe("webhookAddress", () => {
  it("returns the public endpoint URL copyable with no note", () => {
    const result = webhookAddress(
      { ...endpoint, url: "https://connect.example.com/hooks/abc" },
      null,
    );
    expect(result.address).toBe("https://connect.example.com/hooks/abc");
    expect(result.copyable).toBe(true);
    expect(result.note).toBeNull();
  });

  it("says the K3 relay holds nothing while this environment is offline", () => {
    const result = webhookAddress(
      { ...endpoint, url: "https://relay.example.com/h/key/abc" },
      null,
      undefined,
      "https://relay.example.com/h/key",
    );
    expect(result.copyable).toBe(true);
    expect(result.note).toContain("503");
  });

  it("is not copyable and points at a relay when no base URL exists", () => {
    const result = webhookAddress(endpoint, null);
    expect(result.address).toBe("/hooks/abc");
    expect(result.copyable).toBe(false);
    expect(result.note).toContain("relay");
  });

  it("warns that loopback addresses only work on this computer", () => {
    const result = webhookAddress(endpoint, "http://127.0.0.1:8787");
    expect(result.address).toBe("http://127.0.0.1:8787/hooks/abc");
    expect(result.copyable).toBe(true);
    expect(result.note).toContain("Only this computer");
  });

  it("explains reachability for non-loopback hosts", () => {
    const result = webhookAddress(endpoint, "https://home.example.net");
    expect(result.address).toBe("https://home.example.net/hooks/abc");
    expect(result.copyable).toBe(true);
    expect(result.note).toContain("Tailscale");
  });
});
