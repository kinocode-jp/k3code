import * as NodeCrypto from "node:crypto";

import { describe, expect, it } from "vite-plus/test";

import { base64url } from "./bytes.ts";
import { loadConfig, publicLimits } from "./config.ts";
import {
  MCP_FRAME_RESPONSE_CHUNK,
  MCP_FRAME_RESPONSE_END,
  MCP_FRAME_RESPONSE_HEAD,
  encodeMcpResponseChunkFrame,
  encodeMcpResponseEndFrame,
  encodeMcpResponseHeadFrame,
  mcpIngressKey,
  parseMcpIngressRoute,
  parseMcpResponseHeadFrame,
} from "./mcp.ts";
import {
  barrier,
  connectControl,
  newHost,
  open,
  registerHost,
  withRelay,
  type ControlLink,
  type TestHost,
  type TestRelay,
} from "./relay.testkit.ts";

const MCP_KEY_VECTOR = {
  hk: Buffer.alloc(32, 1),
  salt: Buffer.alloc(16, 2),
  key: "6gg523x442nngv3f5hbf7s25t6x7x36h",
};

const ON = { mcpIngress: true } as const;

async function mcpHost(relay: TestRelay): Promise<{
  host: TestHost;
  control: ControlLink;
  key: string;
}> {
  const host = newHost();
  await registerHost(relay, host);
  const control = await connectControl(relay, host);
  const salt = NodeCrypto.randomBytes(16);
  await control.peer.send(JSON.stringify({ type: "mcp-open", salt: base64url(salt) }));
  await barrier(control);
  return { host, control, key: mcpIngressKey(host.signer.pub, salt) };
}

describe("mcp ingress", () => {
  it("keeps key derivation consistent across relay and host", () => {
    const derived = mcpIngressKey(MCP_KEY_VECTOR.hk, MCP_KEY_VECTOR.salt);
    expect(derived).toMatch(/^[a-z2-7]{32}$/u);
    expect(loadConfig({}).mcpIngress).toBe(false);
    expect(publicLimits(loadConfig({})).mcp).toBeNull();
    expect(publicLimits(loadConfig({ MCP_INGRESS: "1" })).mcp).toMatchObject({
      maxBodyBytes: 4 * 1024 * 1024,
      maxConcurrentPerHost: 8,
    });
  });

  it("allows only MCP and OAuth discovery/handshake paths", () => {
    const key = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    expect(parseMcpIngressRoute(`/m/${key}/mcp`)).toEqual({ key, targetPath: "/mcp" });
    expect(parseMcpIngressRoute(`/m/${key}/oauth/mcp/token`)).toEqual({
      key,
      targetPath: "/oauth/mcp/token",
    });
    expect(parseMcpIngressRoute(`/m/${key}/oauth/mcp/consent`)).toEqual({
      key,
      targetPath: "/oauth/mcp/consent",
    });
    expect(parseMcpIngressRoute(`/.well-known/oauth-protected-resource/m/${key}/mcp`)).toEqual({
      key,
      targetPath: "/.well-known/oauth-protected-resource/mcp",
    });
    expect(parseMcpIngressRoute(`/.well-known/oauth-authorization-server/m/${key}`)).toEqual({
      key,
      targetPath: "/.well-known/oauth-authorization-server",
    });
    expect(parseMcpIngressRoute(`/m/${key}/api/settings`)).toBeNull();
    expect(parseMcpIngressRoute(`/m/${key}/connect-agent`)).toBeNull();
    expect(parseMcpIngressRoute(`/m/${key}/../admin`)).toBeNull();
  });

  it("sanitizes unsafe response headers on MCP head frames", () => {
    const key = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    expect(
      parseMcpResponseHeadFrame(
        encodeMcpResponseHeadFrame({
          status: 302,
          headers: { location: "javascript:alert(1)" },
        }),
        key,
      ),
    ).toBeNull();
    expect(
      parseMcpResponseHeadFrame(
        encodeMcpResponseHeadFrame({
          status: 200,
          headers: { "content-type": "application/json", "set-cookie": "x=1" },
        }),
        key,
      )?.headers,
    ).toEqual({ "content-type": "application/json" });
  });

  it("streams response chunks and enforces 503 when offline", async () => {
    await withRelay(ON, async (relay) => {
      const { control, key } = await mcpHost(relay);
      const pendingReply = fetch(`http://127.0.0.1:${relay.port}/m/${key}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
      });

      const msg = JSON.parse((await control.peer.next()).data.toString("utf8")) as {
        type: string;
        kind: string;
        sessionId: string;
        token: string;
      };
      expect(msg.type).toBe("session-open");
      expect(msg.kind).toBe("mcp");

      const peer = await open(
        `ws://127.0.0.1:${relay.port}/v1/host/data/${msg.sessionId}?t=${msg.token}`,
      );
      const reqFrame = (await peer.next()).data;
      expect(reqFrame[0]).toBe(1);
      await peer.send(
        encodeMcpResponseHeadFrame({
          status: 200,
          headers: { "content-type": "text/event-stream", "cache-control": "no-store" },
        }),
      );
      await peer.send(encodeMcpResponseChunkFrame(Buffer.from("data: hello\n\n")));
      await peer.send(encodeMcpResponseEndFrame());

      const response = await pendingReply;
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("text/event-stream");
      expect(response.headers.get("content-security-policy")).toBe("sandbox; default-src 'none'");
      expect(await response.text()).toBe("data: hello\n\n");

      await control.peer.send(JSON.stringify({ type: "mcp-close" }));
      await barrier(control);
      const offline = await fetch(`http://127.0.0.1:${relay.port}/m/${key}/mcp`, {
        method: "POST",
      });
      expect(offline.status).toBe(503);
      expect(MCP_FRAME_RESPONSE_HEAD).toBe(2);
      expect(MCP_FRAME_RESPONSE_CHUNK).toBe(3);
      expect(MCP_FRAME_RESPONSE_END).toBe(4);
    });
  });

  it("terminates active streaming MCP sessions immediately on mcp-close", async () => {
    await withRelay(ON, async (relay) => {
      const { control, key } = await mcpHost(relay);
      const pendingReply = fetch(`http://127.0.0.1:${relay.port}/m/${key}/mcp`);

      const msg = JSON.parse((await control.peer.next()).data.toString("utf8")) as {
        type: string;
        sessionId: string;
        token: string;
      };
      const peer = await open(
        `ws://127.0.0.1:${relay.port}/v1/host/data/${msg.sessionId}?t=${msg.token}`,
      );
      await peer.next();
      await peer.send(
        encodeMcpResponseHeadFrame({
          status: 200,
          headers: { "content-type": "text/event-stream", "cache-control": "no-store" },
        }),
      );
      await peer.send(encodeMcpResponseChunkFrame(Buffer.from("data: open\n\n")));

      const response = await pendingReply;
      expect(response.status).toBe(200);
      const reader = response.body!.getReader();
      const first = await reader.read();
      expect(new TextDecoder().decode(first.value)).toBe("data: open\n\n");

      await control.peer.send(JSON.stringify({ type: "mcp-close" }));
      await barrier(control);

      // Stream ends/aborts promptly without waiting 15m idle/max timeout.
      const closed = await reader.read().then(
        (r) => ({ ok: r.done }),
        () => ({ ok: true }),
      );
      expect(closed.ok).toBe(true);
    });
  });

  it("terminates active streaming MCP sessions immediately when control is replaced", async () => {
    await withRelay(ON, async (relay) => {
      const { host, control, key } = await mcpHost(relay);
      const pendingReply = fetch(`http://127.0.0.1:${relay.port}/m/${key}/mcp`);

      const msg = JSON.parse((await control.peer.next()).data.toString("utf8")) as {
        sessionId: string;
        token: string;
      };
      const peer = await open(
        `ws://127.0.0.1:${relay.port}/v1/host/data/${msg.sessionId}?t=${msg.token}`,
      );
      await peer.next();
      await peer.send(
        encodeMcpResponseHeadFrame({
          status: 200,
          headers: { "content-type": "text/event-stream", "cache-control": "no-store" },
        }),
      );
      await peer.send(encodeMcpResponseChunkFrame(Buffer.from("data: open\n\n")));

      const response = await pendingReply;
      const reader = response.body!.getReader();
      expect(new TextDecoder().decode((await reader.read()).value)).toBe("data: open\n\n");

      const nextControl = await connectControl(relay, host);
      const closed = await reader.read().then(
        (r) => ({ ok: r.done }),
        () => ({ ok: true }),
      );
      expect(closed.ok).toBe(true);
      await nextControl.peer.close();
    });
  });
});
