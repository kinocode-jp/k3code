import * as NodeHttp from "node:http";

import { describe, expect, it } from "vite-plus/test";

import { deviceIdOf } from "./crypto.ts";
import { K3_FAVICON_ICO, K3_FAVICON_PNG, K3_FAVICON_SVG } from "./favicon.ts";
import {
  connectControl,
  grantFor,
  newEd25519,
  newHost,
  newP256,
  openSession,
  registerHost,
  revocationFor,
  statusBody,
  withRelay,
  type StatusOptions,
  type TestRelay,
} from "./relay.testkit.ts";

const status = (relay: TestRelay, hostId: string, body: unknown) =>
  relay.http("POST", `/v1/client/${hostId}/status`, body);

describe("status", () => {
  it("answers offline, then online, to a device holding a valid grant", () =>
    withRelay({}, async (relay) => {
      const host = newHost();
      await registerHost(relay, host);
      const device = newP256();
      const offline = await status(relay, host.hostId, statusBody(host, device, relay.clock.now));
      expect(offline.status).toBe(200);
      expect(offline.json).toMatchObject({ online: false });

      const control = await connectControl(relay, host);
      const online = await status(relay, host.hostId, statusBody(host, device, relay.clock.now));
      expect(online.json).toMatchObject({ online: true, month: { bytes: 0 } });
      control.peer.close();
    }));

  it("reports this month's relayed bytes and the limit, for the settings meter", () =>
    withRelay({ monthlyQuotaBytes: 1234 }, async (relay) => {
      const host = newHost();
      await registerHost(relay, host);
      const control = await connectControl(relay, host);
      const device = newEd25519();
      const session = await openSession(relay, host, control, device);
      await session.client.send(Buffer.alloc(700));
      await session.hostData.next();
      const response = await status(relay, host.hostId, statusBody(host, device, relay.clock.now));
      expect(response.json).toMatchObject({ month: { bytes: 700, limit: 1234 } });
    }));

  it("cannot tell an unknown host from a bad signature, a bad grant, a stale request or a replay", () =>
    withRelay({}, async (relay) => {
      const host = newHost();
      await registerHost(relay, host);
      const device = newEd25519();
      const now = relay.clock.now;
      const unknown = newHost();

      const cases: ReadonlyArray<
        readonly [string, string, StatusOptions & { hostFor?: typeof unknown }]
      > = [
        ["unknown host", unknown.hostId, { hostFor: unknown }],
        ["wrong device signature", host.hostId, { signWith: newEd25519() }],
        [
          "grant from another signer",
          host.hostId,
          { grant: grantFor({ ...host, signer: newEd25519() }, device, now) },
        ],
        ["stale timestamp", host.hostId, { ts: now - 120_000 }],
        ["future timestamp", host.hostId, { ts: now + 120_000 }],
      ];
      const responses = [];
      for (const [, hostId, options] of cases) {
        const target = options.hostFor ?? host;
        responses.push(await status(relay, hostId, statusBody(target, device, now, options)));
      }
      const replayBody = statusBody(host, device, now);
      expect((await status(relay, host.hostId, replayBody)).status).toBe(200);
      responses.push(await status(relay, host.hostId, replayBody));

      for (const response of responses) {
        expect(response.status).toBe(401);
        expect(response.text).toBe(responses[0]?.text);
      }
    }));

  it("tells an authenticated device that it is revoked or expired, and nothing about presence", () =>
    withRelay({}, async (relay) => {
      const host = newHost();
      await registerHost(relay, host);
      const control = await connectControl(relay, host);
      const device = newEd25519();
      const now = relay.clock.now;
      const expired = grantFor(host, device, now - 1_000_000, { expiresAt: now - 1 });
      const expiredResponse = await status(
        relay,
        host.hostId,
        statusBody(host, device, now, { grant: expired }),
      );
      expect(expiredResponse.status).toBe(403);
      expect(expiredResponse.json).toEqual({ error: "grant-expired" });

      await control.peer.send(
        JSON.stringify({
          type: "revoke",
          ...revocationFor(host, deviceIdOf(device.alg, device.pub), now),
        }),
      );
      await relay.http("POST", "/v1/grants/revoke", {
        hostId: host.hostId,
        ...revocationFor(host, deviceIdOf(device.alg, device.pub), now),
      });
      const revoked = await status(relay, host.hostId, statusBody(host, device, now));
      expect(revoked.status).toBe(403);
      expect(revoked.json).toEqual({ error: "revoked" });
      expect(revoked.text).not.toContain("online");
    }));

  it("limits a device to 12 questions a minute", () =>
    withRelay({}, async (relay) => {
      const host = newHost();
      await registerHost(relay, host);
      const device = newEd25519();
      const codes: number[] = [];
      for (let index = 0; index < 13; index += 1) {
        codes.push(
          (await status(relay, host.hostId, statusBody(host, device, relay.clock.now))).status,
        );
      }
      expect(codes.slice(0, 12).every((code) => code === 200)).toBe(true);
      expect(codes[12]).toBe(429);
      relay.clock.now += 60_001;
      expect(
        (await status(relay, host.hostId, statusBody(host, device, relay.clock.now))).status,
      ).toBe(200);
    }));

  it("serves production K3 Code favicons instead of 404", () =>
    withRelay({}, async (relay) => {
      const cases = [
        ["/favicon.ico", "image/x-icon", K3_FAVICON_ICO],
        ["/favicon-32x32.png", "image/png", K3_FAVICON_PNG],
        ["/apple-touch-icon.png", "image/png", K3_FAVICON_PNG],
        ["/favicon.svg", "image/svg+xml; charset=utf-8", K3_FAVICON_SVG],
      ] as const;

      for (const [path, contentType, expectedBody] of cases) {
        const response = await new Promise<{
          status: number;
          contentType: string | undefined;
          body: Buffer;
        }>((resolve, reject) => {
          NodeHttp.get(`http://127.0.0.1:${relay.port}${path}`, (res) => {
            const chunks: Array<Buffer> = [];
            res.on("data", (chunk: Buffer) => chunks.push(chunk));
            res.on("end", () =>
              resolve({
                status: res.statusCode ?? 0,
                contentType: res.headers["content-type"],
                body: Buffer.concat(chunks),
              }),
            );
            res.on("error", reject);
          }).on("error", reject);
        });
        expect(response.status).toBe(200);
        expect(response.contentType).toBe(contentType);
        expect(response.body).toEqual(expectedBody);
      }

      const headIco = await new Promise<{
        status: number;
        contentType: string | undefined;
        contentLength: string | undefined;
        body: Buffer;
      }>((resolve, reject) => {
        const req = NodeHttp.request(
          `http://127.0.0.1:${relay.port}/favicon.ico`,
          { method: "HEAD" },
          (res) => {
            const chunks: Array<Buffer> = [];
            res.on("data", (chunk: Buffer) => chunks.push(chunk));
            res.on("end", () =>
              resolve({
                status: res.statusCode ?? 0,
                contentType: res.headers["content-type"],
                contentLength: res.headers["content-length"],
                body: Buffer.concat(chunks),
              }),
            );
            res.on("error", reject);
          },
        );
        req.on("error", reject);
        req.end();
      });
      expect(headIco.status).toBe(200);
      expect(headIco.contentType).toBe("image/x-icon");
      expect(Number(headIco.contentLength)).toBe(K3_FAVICON_ICO.byteLength);
      expect(headIco.body.byteLength).toBe(0);

      const svgRes = await new Promise<{ csp: string | undefined }>((resolve, reject) => {
        NodeHttp.get(`http://127.0.0.1:${relay.port}/favicon.svg`, (res) => {
          res.resume();
          res.on("end", () =>
            resolve({ csp: res.headers["content-security-policy"] as string | undefined }),
          );
          res.on("error", reject);
        }).on("error", reject);
      });
      expect(svgRes.csp).toBe("default-src 'none'; sandbox");
    }));
  it("lets browsers call the public and account endpoints (CORS)", () =>
    withRelay({}, async (relay) => {
      const known = await relay.http("GET", "/.well-known/k3-relay");
      expect(known.headers.get("access-control-allow-origin")).toBe("*");

      const preflight = await relay.http("OPTIONS", "/v1/account/token", undefined, {
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      });
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get("access-control-allow-origin")).toBe("*");
      expect(preflight.headers.get("access-control-allow-headers")).toBe("content-type");

      const hook = await relay.http("OPTIONS", "/h/key/id/token");
      expect(hook.headers.get("access-control-allow-origin")).toBeNull();
    }));
});
