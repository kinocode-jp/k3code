import { describe, expect, it } from "@effect/vitest";

import {
  botNotificationImageTag,
  NOTIFY_ACTIVITY_MAX_ROWS,
  NOTIFY_HEADER_BYTES,
  NOTIFY_MAX_AGE_MS,
  NOTIFY_MAX_ENVELOPE_BYTES,
  NOTIFY_TEXT_MAX_CHARS,
  type NotifyPayload,
  NotifyPayloadError,
  makeNotifyReplayGuard,
  newNotifyId,
  notifyEnvelopeKeyId,
  notifyKeyId,
  openNotification,
  sealNotification,
} from "./envelope.ts";
import { hpkeGenerateKeyPair, hpkeSeal } from "./hpke.ts";

const NOW = 1_800_000_000_000;

const payload = (overrides: Partial<NotifyPayload> = {}): NotifyPayload => ({
  v: 1,
  id: newNotifyId(),
  ts: NOW,
  kind: "approval",
  env: "env-1234",
  thread: "thread-5678",
  ...overrides,
});

const device = hpkeGenerateKeyPair();
const keyId = notifyKeyId(device.publicKey);
const keys = (id: string) => (id === keyId ? device.secretKey : undefined);

/** 新しいホストが送る、この版の知らない形の封筒を、検証を通さずに作る。 */
const sealRaw = (json: unknown): Uint8Array => {
  const body = new TextEncoder().encode(JSON.stringify(json));
  const padded = new Uint8Array(256);
  padded[0] = body.length >>> 8;
  padded[1] = body.length & 0xff;
  padded.set(body, 2);
  const header = Uint8Array.of(1, ...Buffer.from(keyId, "hex"));
  const { enc, ciphertext } = hpkeSeal({
    recipientPublicKey: device.publicKey,
    info: new TextEncoder().encode("k3relay-v1/notify"),
    aad: header,
    plaintext: padded,
  });
  return Uint8Array.from([...header, ...enc, ...ciphertext]);
};

describe("notification envelopes", () => {
  it("round-trips, and carries only the header in the clear", () => {
    const sent = payload({ text: "npm test" });
    const envelope = sealNotification({ recipientPublicKey: device.publicKey, payload: sent });
    expect(notifyEnvelopeKeyId(envelope)).toBe(keyId);
    const opened = openNotification({ envelope, secretKeyFor: keys, now: NOW });
    expect(opened).toEqual({ ok: true, payload: sent, keyId });
    const raw = Buffer.from(envelope).toString("latin1");
    for (const needle of ["env-1234", "thread-5678", "npm test", "approval"]) {
      expect(raw).not.toContain(needle);
    }
  });

  it("another device's key cannot open it, even when it claims the same key id", () => {
    const envelope = sealNotification({ recipientPublicKey: device.publicKey, payload: payload() });
    const other = hpkeGenerateKeyPair();
    expect(openNotification({ envelope, secretKeyFor: () => undefined, now: NOW })).toEqual({
      ok: false,
      reason: "unknown-key",
    });
    expect(openNotification({ envelope, secretKeyFor: () => other.secretKey, now: NOW })).toEqual({
      ok: false,
      reason: "open-failed",
    });
  });

  it("every flipped bit is caught: the header by the AAD, the rest by the AEAD", () => {
    const envelope = sealNotification({ recipientPublicKey: device.publicKey, payload: payload() });
    for (let index = 0; index < envelope.length; index += 1) {
      const tampered = Uint8Array.from(envelope);
      tampered[index] = (tampered[index] ?? 0) ^ 0x80;
      const opened = openNotification({
        envelope: tampered,
        // Even a device that ignored the key id would not open a changed header.
        secretKeyFor: () => device.secretKey,
        now: NOW,
      });
      expect(opened.ok, `byte ${index}`).toBe(false);
    }
  });

  it("refuses truncated, extended and wrong-version envelopes before any crypto", () => {
    const envelope = sealNotification({ recipientPublicKey: device.publicKey, payload: payload() });
    const cases = [
      envelope.subarray(0, envelope.length - 1),
      new Uint8Array([...envelope, 0]),
      Uint8Array.of(2, ...envelope.subarray(1)),
      new Uint8Array(NOTIFY_HEADER_BYTES),
      new Uint8Array(NOTIFY_MAX_ENVELOPE_BYTES + 1),
    ];
    for (const candidate of cases) {
      const opened = openNotification({
        envelope: candidate,
        secretKeyFor: () => device.secretKey,
        now: NOW,
      });
      expect(opened.ok).toBe(false);
    }
    expect(notifyEnvelopeKeyId(new Uint8Array(NOTIFY_MAX_ENVELOPE_BYTES + 1))).toBeNull();
  });

  it("pads to a fixed bucket, so the length says little about the content", () => {
    const short = sealNotification({ recipientPublicKey: device.publicKey, payload: payload() });
    const longer = sealNotification({
      recipientPublicKey: device.publicKey,
      payload: payload({ text: "x".repeat(60) }),
    });
    expect(short.length).toBe(longer.length);
    const largest = sealNotification({
      recipientPublicKey: device.publicKey,
      payload: payload({ text: "あ".repeat(NOTIFY_TEXT_MAX_CHARS), thread: "t".repeat(128) }),
    });
    expect(largest.length).toBeLessThanOrEqual(NOTIFY_MAX_ENVELOPE_BYTES);
    // APNs and FCM each take 4 KB; base64url of the largest envelope stays far below.
    expect(Buffer.from(largest).toString("base64url").length).toBeLessThan(2048);
  });

  it("refuses to seal a payload that is too large or has unknown fields", () => {
    const tooLong = payload({ text: "x".repeat(NOTIFY_TEXT_MAX_CHARS + 1) });
    expect(() =>
      sealNotification({ recipientPublicKey: device.publicKey, payload: tooLong }),
    ).toThrow(NotifyPayloadError);
    const withUnknown = { ...payload(), secretField: "nope" } as unknown as NotifyPayload;
    expect(() =>
      sealNotification({ recipientPublicKey: device.publicKey, payload: withUnknown }),
    ).toThrow(NotifyPayloadError);
    const badKind = { ...payload(), kind: "anything" } as unknown as NotifyPayload;
    expect(() =>
      sealNotification({ recipientPublicKey: device.publicKey, payload: badKind }),
    ).toThrow(NotifyPayloadError);
  });

  it("round-trips optional title, summary text, and question reply metadata", () => {
    const sent = payload({
      kind: "input",
      title: "Fix upload bug",
      text: "Which branch should I deploy?",
      requestId: "req_12345",
      questionId: "q1",
    });
    const envelope = sealNotification({ recipientPublicKey: device.publicKey, payload: sent });
    expect(openNotification({ envelope, secretKeyFor: keys, now: NOW })).toEqual({
      ok: true,
      payload: sent,
      keyId,
    });
  });

  it("round-trips bot metadata and rejects invalid bot fields", () => {
    const sent = payload({
      kind: "completed",
      title: "Morning digest",
      text: "Here are the top 3 items for today.",
      bot: {
        id: "bot_neko",
        name: "Neko Assistant",
        icon: "bot-neko",
        color: "violet",
        eyeColor: "#00e5ff",
        bodyColor: "#112233",
        imageTag: botNotificationImageTag(".t3/bot-icon-123.png"),
      },
    });
    const envelope = sealNotification({ recipientPublicKey: device.publicKey, payload: sent });
    expect(openNotification({ envelope, secretKeyFor: keys, now: NOW })).toEqual({
      ok: true,
      payload: sent,
      keyId,
    });

    const emojiBot = payload({
      kind: "completed",
      bot: { id: "bot_emoji", name: "Rocket", emoji: "🚀" },
    });
    const emojiEnvelope = sealNotification({
      recipientPublicKey: device.publicKey,
      payload: emojiBot,
    });
    expect(openNotification({ envelope: emojiEnvelope, secretKeyFor: keys, now: NOW })).toEqual({
      ok: true,
      payload: emojiBot,
      keyId,
    });

    for (const bad of [
      payload({ bot: { id: "bad id!", name: "Bot" } }),
      payload({ bot: { id: "ok", name: "Bot", color: "neon" } }),
      payload({ bot: { id: "ok", name: "Bot", eyeColor: "not-hex" } }),
      payload({ bot: { id: "ok", name: "Bot", imageTag: "bad tag!" } }),
      payload({
        kind: "activity",
        activity: { active: 1, attention: 0, rows: [] },
        bot: { id: "ok", name: "Bot" },
      }),
    ]) {
      expect(() =>
        sealNotification({ recipientPublicKey: device.publicKey, payload: bad }),
      ).toThrow(NotifyPayloadError);
    }

    // Extreme multi-byte fields with reply IDs shed cosmetic bot/text metadata rather than failing.
    const dense = payload({
      kind: "input",
      env: "e".repeat(120),
      thread: "t".repeat(120),
      requestId: "r".repeat(120),
      questionId: "あ".repeat(128),
      title: "題".repeat(80),
      text: "本".repeat(200),
      bot: {
        id: "b".repeat(40),
        name: "猫".repeat(80),
        icon: "bot-orb",
        color: "violet",
        eyeColor: "#00e5ff",
        bodyColor: "#112233",
        imageTag: botNotificationImageTag(".t3/bot-icon-999.png"),
      },
    });
    const denseEnvelope = sealNotification({
      recipientPublicKey: device.publicKey,
      payload: dense,
    });
    const denseOpened = openNotification({
      envelope: denseEnvelope,
      secretKeyFor: keys,
      now: NOW,
    });
    expect(denseOpened.ok).toBe(true);
    if (denseOpened.ok) {
      expect(denseOpened.payload.requestId).toBe(dense.requestId);
      expect(denseOpened.payload.questionId).toBe(dense.questionId);
    }

    // Even control-char-heavy questionId (6 bytes/char in JSON) degrades gracefully instead of failing.
    const escapedOverflow = payload({
      kind: "input",
      env: "e".repeat(120),
      thread: "t".repeat(120),
      requestId: "r".repeat(120),
      questionId: "\u0001".repeat(128),
      bot: { id: "b".repeat(40), name: "Bot" },
    });
    const escapedEnvelope = sealNotification({
      recipientPublicKey: device.publicKey,
      payload: escapedOverflow,
    });
    const escapedOpened = openNotification({
      envelope: escapedEnvelope,
      secretKeyFor: keys,
      now: NOW,
    });
    expect(escapedOpened.ok).toBe(true);
    if (escapedOpened.ok) {
      expect(escapedOpened.payload.requestId).toBeUndefined();
      expect(escapedOpened.payload.questionId).toBeUndefined();
    }
  });

  it("作業状況を往復させ、行が多すぎるときは後ろから落として最大の段に収める", () => {
    const sent = payload({
      kind: "activity",
      thread: "thread-5678",
      activity: {
        active: 2,
        attention: 1,
        rows: [
          { thread: "thread-5678", phase: "waiting_for_approval" },
          { thread: "thread-9", phase: "running" },
        ],
      },
    });
    const envelope = sealNotification({ recipientPublicKey: device.publicKey, payload: sent });
    expect(openNotification({ envelope, secretKeyFor: keys, now: NOW })).toEqual({
      ok: true,
      payload: sent,
      keyId,
    });

    const longRows = Array.from({ length: NOTIFY_ACTIVITY_MAX_ROWS }, (_, index) => ({
      thread: `${index}`.padEnd(128, "t"),
      phase: "running" as const,
    }));
    const crowded = sealNotification({
      recipientPublicKey: device.publicKey,
      payload: payload({ kind: "activity", activity: { active: 6, attention: 0, rows: longRows } }),
    });
    expect(crowded.length).toBeLessThanOrEqual(NOTIFY_MAX_ENVELOPE_BYTES);
    const opened = openNotification({ envelope: crowded, secretKeyFor: keys, now: NOW });
    if (!opened.ok) throw new Error(opened.reason);
    expect(opened.payload.activity?.active).toBe(6);
    expect(opened.payload.activity?.rows.length).toBeLessThan(NOTIFY_ACTIVITY_MAX_ROWS);
    expect(opened.payload.activity?.rows).toEqual(
      longRows.slice(0, opened.payload.activity?.rows.length),
    );
  });

  it("作業状況は、その種類にだけ、正しい形で入れられる", () => {
    const activity = { active: 1, attention: 0, rows: [{ thread: "t-1", phase: "running" }] };
    const cases = [
      payload({ kind: "approval", activity } as Partial<NotifyPayload>),
      payload({ kind: "activity" }),
      payload({
        kind: "activity",
        activity: { ...activity, active: -1 },
      } as Partial<NotifyPayload>),
      payload({
        kind: "activity",
        activity: { ...activity, rows: [{ thread: "t-1", phase: "stale" }] },
      } as unknown as Partial<NotifyPayload>),
      payload({
        kind: "activity",
        activity: { ...activity, rows: [{ thread: "t-1", phase: "running", title: "Secret" }] },
      } as unknown as Partial<NotifyPayload>),
    ];
    for (const candidate of cases) {
      expect(() =>
        sealNotification({ recipientPublicKey: device.publicKey, payload: candidate }),
      ).toThrow(NotifyPayloadError);
    }
  });

  it("この版の知らない種類や欄は、壊れずに bad-payload として捨てる（古いアプリと同じ扱い）", () => {
    const base = { v: 1, id: newNotifyId(), ts: NOW, env: "env-1234" };
    for (const json of [
      { ...base, kind: "something-newer" },
      { ...base, kind: "approval", extra: { rows: [] } },
    ]) {
      expect(openNotification({ envelope: sealRaw(json), secretKeyFor: keys, now: NOW })).toEqual({
        ok: false,
        reason: "bad-payload",
      });
    }
  });

  it("drops a replayed envelope, and one that is too old or from the future", () => {
    const replay = makeNotifyReplayGuard();
    const envelope = sealNotification({ recipientPublicKey: device.publicKey, payload: payload() });
    expect(openNotification({ envelope, secretKeyFor: keys, now: NOW, replay }).ok).toBe(true);
    expect(openNotification({ envelope, secretKeyFor: keys, now: NOW, replay })).toEqual({
      ok: false,
      reason: "replayed",
    });
    expect(
      openNotification({ envelope, secretKeyFor: keys, now: NOW + NOTIFY_MAX_AGE_MS + 1 }),
    ).toEqual({ ok: false, reason: "stale" });
    expect(openNotification({ envelope, secretKeyFor: keys, now: NOW - 10 * 60_000 })).toEqual({
      ok: false,
      reason: "stale",
    });
  });

  it("a replay guard stays bounded and still catches recent ids", () => {
    const replay = makeNotifyReplayGuard(4);
    for (const id of ["a", "b", "c", "d", "e"]) expect(replay.accept(id)).toBe(true);
    expect(replay.accept("e")).toBe(false);
    expect(replay.accept("a")).toBe(true);
  });
});
