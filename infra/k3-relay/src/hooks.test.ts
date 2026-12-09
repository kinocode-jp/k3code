import * as NodeCrypto from "node:crypto";
import * as NodeHttp from "node:http";

import { describe, expect, it } from "vite-plus/test";

import { base64url } from "./bytes.ts";
import { loadConfig, publicLimits } from "./config.ts";
import {
  ByteWindow,
  decodeHookFrame,
  encodeHookFrame,
  forwardedHookHeaders,
  hookIngressKey,
} from "./hooks.ts";
import {
  barrier,
  connectControl,
  newHost,
  open,
  registerHost,
  withRelay,
  type ControlLink,
  type Peer,
  type TestHost,
  type TestRelay,
} from "./relay.testkit.ts";

// ホスト側（apps/server の RelayHookIngress.test.ts）も、同じ入力で同じ値になることを確かめる。
const HOOK_KEY_VECTOR = {
  hk: Buffer.alloc(32, 1),
  salt: Buffer.alloc(16, 2),
  key: "xdqzofrdqz7vas3w2jqzrmg5q3fhma33",
};

const ON = { hookIngress: true } as const;

async function hookHost(relay: TestRelay): Promise<{
  host: TestHost;
  control: ControlLink;
  key: string;
}> {
  const host = newHost();
  await registerHost(relay, host);
  const control = await connectControl(relay, host);
  const salt = NodeCrypto.randomBytes(16);
  await control.peer.send(JSON.stringify({ type: "hooks-open", salt: base64url(salt) }));
  await barrier(control);
  return { host, control, key: hookIngressKey(host.signer.pub, salt) };
}

const post = (
  relay: TestRelay,
  path: string,
  init: { method?: string; body?: string; headers?: Record<string, string> } = {},
) =>
  fetch(`http://127.0.0.1:${relay.port}${path}`, {
    method: init.method ?? "POST",
    ...(init.headers ? { headers: init.headers } : {}),
    ...(init.body === undefined ? {} : { body: init.body }),
  });

/** 本文を `chunks` だけ送る（content-length なし）。`end` が false なら送り終えない。 */
function chunkedPost(
  relay: TestRelay,
  path: string,
  chunks: ReadonlyArray<string>,
  end: boolean,
  headers: Record<string, string> = {},
): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = NodeHttp.request(
      { host: "127.0.0.1", port: relay.port, path, method: "POST", headers },
      (response) => {
        response.resume();
        resolve(response.statusCode ?? 0);
        request.destroy();
      },
    );
    request.on("error", reject);
    for (const chunk of chunks) request.write(chunk);
    if (end) request.end();
  });
}

/** ホストの役: `session-open` を受けて data を張り、届いたフレームを返す。返事は `reply` を送る。 */
async function serveOne(
  relay: TestRelay,
  control: ControlLink,
  reply: { status: number; outcome: string; body: string } | null,
): Promise<{ header: Record<string, unknown>; body: Buffer; data: Peer }> {
  const opened = await control.peer.json();
  expect(opened).toMatchObject({ type: "session-open", kind: "hook" });
  const data = await open(
    relay.wsUrl(`/v1/host/data/${String(opened.sessionId)}?t=${String(opened.token)}`),
  );
  const frame = await data.next();
  expect(frame.isBinary).toBe(true);
  const decoded = decodeHookFrame(frame.data);
  if (!decoded) throw new Error("not a hook frame");
  if (reply) {
    await data.send(
      encodeHookFrame(
        { status: reply.status, outcome: reply.outcome, contentType: "application/json" },
        Buffer.from(reply.body),
      ),
    );
  }
  return { ...decoded, data };
}

describe("hook ingress", () => {
  it("derives the ingress key the host derives", () => {
    expect(hookIngressKey(HOOK_KEY_VECTOR.hk, HOOK_KEY_VECTOR.salt)).toBe(HOOK_KEY_VECTOR.key);
  });

  it("is off unless the operator turns it on, and says so in the public limits", async () => {
    expect(loadConfig({}).hookIngress).toBe(false);
    expect(loadConfig({ HOOK_INGRESS: "1" }).hookIngress).toBe(true);
    expect(publicLimits(loadConfig({})).hooks).toBeNull();
    expect(publicLimits(loadConfig({ HOOK_INGRESS: "1" })).hooks).toMatchObject({
      maxBodyBytes: 1024 * 1024,
    });
    await withRelay({}, async (relay) => {
      const host = newHost();
      await registerHost(relay, host);
      const control = await connectControl(relay, host);
      await control.peer.send(
        JSON.stringify({ type: "hooks-open", salt: base64url(Buffer.alloc(16)) }),
      );
      expect(await control.peer.json()).toEqual({ type: "error", code: "hooks-disabled" });
      const key = hookIngressKey(host.signer.pub, Buffer.alloc(16));
      expect((await post(relay, `/h/${key}/task/tok`, { body: "{}" })).status).toBe(404);
      expect(control.peer.ws.readyState).toBe(control.peer.ws.OPEN);
    });
  });

  it("hands one request to the host over a data socket and returns its answer", () =>
    withRelay(ON, async (relay) => {
      const { control, key } = await hookHost(relay);
      const response = post(relay, `/h/${key}/task%2D1/tok_abc?ref=main`, {
        method: "PUT",
        body: '{"action":"opened"}',
        headers: {
          "content-type": "application/json",
          "x-hub-signature-256": "sha256=abc",
          "x-forwarded-for": "203.0.113.9",
          "x-t3-relay-delivery-id": "forged",
          traceparent: "00-forged-01",
          cookie: "a=b",
        },
      });
      const { header, body } = await serveOne(relay, control, {
        status: 202,
        outcome: "accepted",
        body: '{"deliveryId":"d-1"}',
      });
      expect(header).toMatchObject({
        v: 1,
        method: "PUT",
        rawHookId: "task%2D1",
        rawToken: "tok_abc",
        query: "ref=main",
      });
      const headers = header.headers as Record<string, string>;
      expect(headers["content-type"]).toBe("application/json");
      expect(headers["x-hub-signature-256"]).toBe("sha256=abc");
      for (const dropped of [
        "x-forwarded-for",
        "x-t3-relay-delivery-id",
        "traceparent",
        "cookie",
        "host",
      ]) {
        expect(headers[dropped], dropped).toBeUndefined();
      }
      expect(body.toString()).toBe('{"action":"opened"}');
      const answered = await response;
      expect(answered.status).toBe(202);
      expect(answered.headers.get("content-security-policy")).toContain("sandbox");
      expect(await answered.json()).toEqual({ deliveryId: "d-1" });
      const metrics = relay.relay.metrics.snapshot().hooks;
      expect(metrics.results).toEqual({ delivered: 1 });
      expect(metrics.hostOutcomes).toEqual({ accepted: 1 });
      expect(metrics.bytesIn).toBe(19);
    }));

  it("answers 503 with Retry-After while the host is offline, and holds nothing", () =>
    withRelay(ON, async (relay) => {
      const { control, key } = await hookHost(relay);
      const unknown = await post(relay, `/h/${"a".repeat(32)}/task/tok`, { body: "{}" });
      expect(unknown.status).toBe(503);
      expect(unknown.headers.get("retry-after")).toBe("60");

      await control.peer.send(JSON.stringify({ type: "hooks-close" }));
      await barrier(control);
      expect((await post(relay, `/h/${key}/task/tok`, { body: "{}" })).status).toBe(503);

      await control.peer.send(
        JSON.stringify({ type: "hooks-open", salt: base64url(Buffer.alloc(16)) }),
      );
      await barrier(control);
      control.peer.close();
      await control.peer.closed;
      const reopened = hookIngressKey(newHost().signer.pub, Buffer.alloc(16));
      expect((await post(relay, `/h/${reopened}/task/tok`, { body: "{}" })).status).toBe(503);
      expect(relay.relay.metrics.snapshot().hooks.results).toEqual({ offline: 3 });
    }));

  it("refuses oversized bodies before the host sees them", () =>
    withRelay({ ...ON, hookMaxBodyBytes: 8 }, async (relay) => {
      const { control, key } = await hookHost(relay);
      expect((await post(relay, `/h/${key}/task/tok`, { body: "123456789" })).status).toBe(413);
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("12345"));
          controller.enqueue(new TextEncoder().encode("67890"));
          controller.close();
        },
      });
      const chunked = await fetch(`http://127.0.0.1:${relay.port}/h/${key}/task/tok`, {
        method: "POST",
        body: stream,
        duplex: "half",
      } as RequestInit);
      expect(chunked.status).toBe(413);
      await barrier(control);
    }));

  it("limits each URL per minute, and concurrent deliveries per host", () =>
    withRelay(
      { ...ON, hookPerMinutePerUrl: 2, hookMaxConcurrentPerHost: 1, hookTimeoutMs: 60_000 },
      async (relay) => {
        const { control, key } = await hookHost(relay);
        const first = post(relay, `/h/${key}/task/tok`, { body: "{}" });
        const pending = await serveOne(relay, control, null);
        const busy = await post(relay, `/h/${key}/other/tok`, { body: "{}" });
        expect(busy.status).toBe(503);
        await pending.data.send(
          encodeHookFrame(
            { status: 202, outcome: "accepted", contentType: "application/json" },
            Buffer.from("{}"),
          ),
        );
        expect((await first).status).toBe(202);
        const second = post(relay, `/h/${key}/task/tok`, { body: "{}" });
        await serveOne(relay, control, { status: 202, outcome: "accepted", body: "{}" });
        expect((await second).status).toBe(202);
        expect((await post(relay, `/h/${key}/task/tok`, { body: "{}" })).status).toBe(429);
      },
    ));

  it("gives up with 504 when the host does not answer in time", () =>
    withRelay({ ...ON, hookTimeoutMs: 50 }, async (relay) => {
      const { control, key } = await hookHost(relay);
      const response = post(relay, `/h/${key}/task/tok`, { body: "{}" });
      expect(await control.peer.json()).toMatchObject({ type: "session-open", kind: "hook" });
      expect((await response).status).toBe(504);
    }));

  it("refuses an answer that is not a proper frame", () =>
    withRelay(ON, async (relay) => {
      const { control, key } = await hookHost(relay);
      const response = post(relay, `/h/${key}/task/tok`, { body: "{}" });
      const { data } = await serveOne(relay, control, null);
      await data.send(
        encodeHookFrame(
          { status: 99, outcome: "accepted", contentType: "text/html" },
          Buffer.alloc(0),
        ),
      );
      expect((await response).status).toBe(502);
    }));

  it("counts unknown keys in their own per-IP window, never in the shared ones", () =>
    withRelay(
      { ...ON, hookPerMinute: 2, hookPerMinutePerKey: 2, hookMissesPerMinutePerIp: 3 },
      async (relay) => {
        const { control, key } = await hookHost(relay);
        const statuses: number[] = [];
        for (let index = 0; index < 5; index += 1) {
          const random = NodeCrypto.randomBytes(20).toString("hex").slice(0, 32);
          const guess = random.replace(/[^a-z2-7]/gu, "a");
          statuses.push((await post(relay, `/h/${guess}/task/tok`, { body: "{}" })).status);
        }
        expect(statuses).toEqual([503, 503, 503, 429, 429]);
        for (let index = 0; index < 2; index += 1) {
          const response = post(relay, `/h/${key}/task${index}/tok`, { body: "{}" });
          await serveOne(relay, control, { status: 202, outcome: "accepted", body: "{}" });
          expect((await response).status).toBe(202);
        }
        expect((await post(relay, `/h/${key}/task9/tok`, { body: "{}" })).status).toBe(429);
      },
    ));

  it("has its own per-IP window, apart from the one for sockets and the HTTP API", () =>
    withRelay({ ...ON, preAuthPerMinutePerIp: 1, hookPerMinutePerIp: 3 }, async (relay) => {
      const unknown = `/h/${"a".repeat(32)}/task/tok`;
      const statuses: number[] = [];
      for (let index = 0; index < 4; index += 1) {
        statuses.push((await post(relay, unknown, { body: "{}" })).status);
      }
      expect(statuses).toEqual([503, 503, 503, 429]);
    }));

  it("closes the ingress when the host's control is replaced, and ends waiting deliveries", () =>
    withRelay({ ...ON, hookTimeoutMs: 60_000 }, async (relay) => {
      const { host, control, key } = await hookHost(relay);
      const waiting = post(relay, `/h/${key}/task/tok`, { body: "{}" });
      expect(await control.peer.json()).toMatchObject({ type: "session-open", kind: "hook" });
      const replacement = await connectControl(relay, host);
      expect((await waiting).status).toBe(503);
      expect((await post(relay, `/h/${key}/task/tok`, { body: "{}" })).status).toBe(503);
      await barrier(replacement);
      expect(relay.relay.metrics.snapshot().hooks.results).toEqual({ offline: 2 });
    }));

  it("gives up on a body that arrives too slowly, and frees the slot", () =>
    withRelay({ ...ON, hookBodyTimeoutMs: 50, hookMaxConcurrentPerHost: 1 }, async (relay) => {
      const { control, key } = await hookHost(relay);
      expect(await chunkedPost(relay, `/h/${key}/task/tok`, ['{"a":'], false)).toBe(408);
      const response = post(relay, `/h/${key}/task/tok`, { body: "{}" });
      await serveOne(relay, control, { status: 202, outcome: "accepted", body: "{}" });
      expect((await response).status).toBe(202);
    }));

  it("holds chunked bodies to the per-minute byte limit too", () =>
    withRelay({ ...ON, hookBytesPerMinutePerHost: 8 }, async (relay) => {
      const { control, key } = await hookHost(relay);
      expect(await chunkedPost(relay, `/h/${key}/task/tok`, ["12345", "67890"], true)).toBe(429);
      await barrier(control);
    }));

  it("ends waiting deliveries with 503 when the host sends hooks-close", () =>
    withRelay({ ...ON, hookTimeoutMs: 60_000 }, async (relay) => {
      const { control, key } = await hookHost(relay);
      const waiting = post(relay, `/h/${key}/task/tok`, { body: "{}" });
      expect(await control.peer.json()).toMatchObject({ type: "session-open", kind: "hook" });
      await control.peer.send(JSON.stringify({ type: "hooks-close" }));
      expect((await waiting).status).toBe(503);
      expect(relay.relay.metrics.snapshot().hooks.results).toEqual({ offline: 1 });
    }));

  it("closes the connection when it answers before reading the body", () =>
    withRelay(ON, async (relay) => {
      const unknown = await post(relay, `/h/${"a".repeat(32)}/task/tok`, { body: "{}" });
      expect(unknown.status).toBe(503);
      expect(unknown.headers.get("connection")).toBe("close");
      const empty = await post(relay, `/h/${"a".repeat(32)}/task/tok`, { method: "GET" });
      expect(empty.status).toBe(503);
      expect(empty.headers.get("connection")).not.toBe("close");
    }));

  it("keeps one sender IP from using up the shared count and byte limits", () =>
    withRelay(
      { ...ON, trustProxy: true, hookPerMinutePerIp: 3, hookBytesPerMinutePerIp: 8 },
      async (relay) => {
        const a = await hookHost(relay);
        const b = await hookHost(relay);
        const from = (ip: string) => ({ "x-forwarded-for": ip });
        const deliver = async (target: typeof a, ip: string, body: string) => {
          const response = post(relay, `/h/${target.key}/task/tok`, { body, headers: from(ip) });
          await serveOne(relay, target.control, { status: 202, outcome: "accepted", body: "{}" });
          return (await response).status;
        };
        expect(await deliver(a, "203.0.113.1", "1234")).toBe(202);
        expect(await deliver(b, "203.0.113.1", "5678")).toBe(202);
        const overBytes = await post(relay, `/h/${b.key}/task/tok`, {
          body: "9",
          headers: from("203.0.113.1"),
        });
        expect(overBytes.status).toBe(429);
        expect(await deliver(b, "198.51.100.7", "1234")).toBe(202);
        expect(
          (
            await post(relay, `/h/${a.key}/task/tok`, {
              method: "GET",
              headers: from("203.0.113.1"),
            })
          ).status,
        ).toBe(429);
        expect(await deliver(a, "198.51.100.7", "{}")).toBe(202);
      },
    ));

  it("holds slow bodies to a per-IP slot, never to the shared ones", () =>
    withRelay(
      {
        ...ON,
        trustProxy: true,
        hookMaxConcurrent: 1,
        hookMaxConcurrentPerIp: 1,
        hookBodyTimeoutMs: 1_000,
      },
      async (relay) => {
        const a = await hookHost(relay);
        const b = await hookHost(relay);
        const slow = chunkedPost(relay, `/h/${a.key}/task/tok`, ['{"a":'], false, {
          "x-forwarded-for": "203.0.113.1",
        });
        // 遅い本文が読まれ始めるまで、別の接続で 1 往復して待つ。
        expect((await post(relay, `/h/${"a".repeat(32)}/task/tok`, { method: "GET" })).status).toBe(
          503,
        );
        const second = await post(relay, `/h/${b.key}/task/tok`, {
          method: "GET",
          headers: { "x-forwarded-for": "203.0.113.1" },
        });
        expect(second.status).toBe(503);
        const other = post(relay, `/h/${b.key}/task/tok`, {
          body: "{}",
          headers: { "x-forwarded-for": "198.51.100.7" },
        });
        await serveOne(relay, b.control, { status: 202, outcome: "accepted", body: "{}" });
        expect((await other).status).toBe(202);
        expect(await slow).toBe(408);
      },
    ));

  it("frees the per-IP slot once the body is read, before the host answers", () =>
    withRelay(
      { ...ON, trustProxy: true, hookMaxConcurrentPerIp: 1, hookTimeoutMs: 60_000 },
      async (relay) => {
        const a = await hookHost(relay);
        const b = await hookHost(relay);
        const headers = { "x-forwarded-for": "203.0.113.1" };
        const waiting = post(relay, `/h/${a.key}/task/tok`, { body: "{}", headers });
        const pending = await serveOne(relay, a.control, null);
        const other = post(relay, `/h/${b.key}/task/tok`, { body: "{}", headers });
        await serveOne(relay, b.control, { status: 202, outcome: "accepted", body: "{}" });
        expect((await other).status).toBe(202);
        await pending.data.send(
          encodeHookFrame(
            { status: 202, outcome: "accepted", contentType: "application/json" },
            Buffer.from("{}"),
          ),
        );
        expect((await waiting).status).toBe(202);
      },
    ));

  it("keeps a few silent hosts from blocking deliveries to the others", () =>
    withRelay({ ...ON, hookMaxConcurrent: 3, hookTimeoutMs: 300 }, async (relay) => {
      const silent = [await hookHost(relay), await hookHost(relay)];
      const good = await hookHost(relay);
      for (const host of silent) {
        for (let index = 0; index < 2; index += 1) {
          const response = post(relay, `/h/${host.key}/task/tok`, { body: "{}" });
          expect(await host.control.peer.json()).toMatchObject({ type: "session-open" });
          expect((await response).status).toBe(504);
        }
      }
      // 時間切れが続いたホストは 1 本だけ。新しいホストでも 2 本までなので、全体の 3 本は埋まらない。
      const held = silent.map((host) =>
        [0, 1].map(() => post(relay, `/h/${host.key}/task/tok`, { body: "{}" })),
      );
      for (const host of silent) {
        expect(await host.control.peer.json()).toMatchObject({ type: "session-open" });
      }
      const response = post(relay, `/h/${good.key}/task/tok`, { body: "{}" });
      await serveOne(relay, good.control, { status: 202, outcome: "accepted", body: "{}" });
      expect((await response).status).toBe(202);
      for (const pair of held) {
        const statuses = await Promise.all(pair.map(async (pending) => (await pending).status));
        expect(statuses.sort((x, y) => x - y)).toEqual([503, 504]);
      }
    }));

  it("gives a young host fewer concurrent deliveries than an established one", () =>
    withRelay({ ...ON, hookTimeoutMs: 60_000 }, async (relay) => {
      const { control, key } = await hookHost(relay);
      const first = [0, 1].map(() => post(relay, `/h/${key}/task/tok`, { body: "{}" }));
      const pending = [await serveOne(relay, control, null), await serveOne(relay, control, null)];
      expect((await post(relay, `/h/${key}/task/tok`, { body: "{}" })).status).toBe(503);
      relay.clock.now += 8 * 86_400_000;
      const third = post(relay, `/h/${key}/task/tok`, { body: "{}" });
      await serveOne(relay, control, { status: 202, outcome: "accepted", body: "{}" });
      expect((await third).status).toBe(202);
      for (const { data } of pending) {
        await data.send(
          encodeHookFrame(
            { status: 202, outcome: "accepted", contentType: "application/json" },
            Buffer.from("{}"),
          ),
        );
      }
      for (const response of first) expect((await response).status).toBe(202);
    }));

  it("does not deliver when the ingress closes while the body is being read", () =>
    withRelay({ ...ON, hookBodyTimeoutMs: 10_000 }, async (relay) => {
      const { control, key } = await hookHost(relay);
      const status = new Promise<number>((resolve, reject) => {
        const request = NodeHttp.request(
          { host: "127.0.0.1", port: relay.port, path: `/h/${key}/task/tok`, method: "POST" },
          (response) => {
            response.resume();
            resolve(response.statusCode ?? 0);
          },
        );
        request.on("error", reject);
        request.write('{"a":');
        // 本文が読まれ始めるまで、別の接続で 1 往復して待つ。
        void post(relay, `/h/${"a".repeat(32)}/task/tok`, { method: "GET" }).then(async () => {
          await control.peer.send(JSON.stringify({ type: "hooks-close" }));
          await barrier(control);
          request.end("1}");
        });
      });
      expect(await status).toBe(503);
      await barrier(control);
      expect(relay.relay.metrics.snapshot().hooks.results).toEqual({ offline: 2 });
    }));

  it("reserves the expected bytes before reading, then settles on what arrived", () => {
    let now = 0;
    const window = new ByteWindow(60_000, 10, () => now);
    const settle = window.reserve("host", 8);
    expect(window.remaining("host")).toBe(2);
    settle(3);
    expect(window.remaining("host")).toBe(7);
    now = 60_001;
    expect(window.remaining("host")).toBe(10);
  });

  it("refuses a body limit above what the host accepts", () => {
    expect(loadConfig({ HOOK_MAX_BODY_BYTES: "1048576" }).hookMaxBodyBytes).toBe(1048576);
    expect(() => loadConfig({ HOOK_MAX_BODY_BYTES: "1048577" })).toThrow(/HOOK_MAX_BODY_BYTES/u);
  });

  it("forwards only the headers a sender may set", () => {
    expect(
      forwardedHookHeaders({
        Connection: "x-secret",
        "X-Secret": "1",
        "X-GitHub-Event": "push",
        "CF-Connecting-IP": "203.0.113.1",
        "x-t3-relay-hook-delivery": "forged",
      }),
    ).toEqual({ "x-github-event": "push" });
  });
});
