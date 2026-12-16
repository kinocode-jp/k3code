import * as Effect from "effect/Effect";
import { it } from "@effect/vitest";
import { expect, vi, afterEach } from "vite-plus/test";
import { readDeviceToken, watchDeviceToken } from "./relayPushRegistration.logic";

const mocks = {
  permission: vi.fn(),
  token: vi.fn(),
  active: vi.fn(),
  listener: vi.fn(),
  sync: vi.fn(),
};
const devicePushToken = readDeviceToken("android", {
  getPermissionsAsync: mocks.permission,
  getDevicePushTokenAsync: mocks.token,
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

it.effect("通知が未許可ならトークンを要求しない", () =>
  Effect.gen(function* () {
    mocks.permission.mockResolvedValue({ granted: false });
    expect(yield* devicePushToken).toBeNull();
    expect(mocks.token).not.toHaveBeenCalled();
  }),
);
it.effect("取得失敗後も次回はトークンを再取得する", () =>
  Effect.gen(function* () {
    mocks.permission.mockResolvedValue({ granted: true });
    mocks.token
      .mockRejectedValueOnce(new Error())
      .mockResolvedValueOnce({ type: "android", data: "token" });
    expect(yield* devicePushToken).toBeNull();
    expect(yield* devicePushToken).toBe("token");
  }),
);
it("復帰とトークン更新で同期し、同一トークンの再通知でループしない", async () => {
  vi.useFakeTimers();
  const remove = vi.fn();
  mocks.active.mockReturnValue(remove);
  mocks.listener.mockReturnValue({ remove });
  const dispose = watchDeviceToken("android", mocks.active, mocks.listener, mocks.sync);
  const emit = mocks.listener.mock.calls[0]![0];
  mocks.active.mock.calls[0]![0]();
  emit({ type: "android", data: "a" });
  await vi.advanceTimersByTimeAsync(600);
  expect(mocks.sync).toHaveBeenCalledTimes(1);
  emit({ type: "android", data: "a" });
  await vi.advanceTimersByTimeAsync(600);
  expect(mocks.sync).toHaveBeenCalledTimes(1);
  emit({ type: "android", data: "b" });
  await vi.advanceTimersByTimeAsync(600);
  expect(mocks.sync).toHaveBeenCalledTimes(2);
  mocks.active.mock.calls[0]![0]();
  await vi.advanceTimersByTimeAsync(600);
  expect(mocks.sync).toHaveBeenCalledTimes(3);
  dispose();
  expect(remove).toHaveBeenCalledTimes(2);
});
