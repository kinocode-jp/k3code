import type { NotificationResponse } from "expo-notifications";
import * as Notifications from "expo-notifications";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { consumeAndroidLaunchIntent } from "../../native/androidLaunchIntent";
import { flushNotificationReplies, submitAgentNotificationReply } from "./notificationReply";
import { openK3RelayNotificationData } from "./k3relayNotifications";
import {
  installAgentNotificationNavigation,
  setAgentNotificationPathname,
} from "./notificationNavigation";
import { consumeLastAgentNotificationResponse } from "./notificationResponseConsumer";

import {
  extractAgentNotificationDeepLink,
  routeAgentNotificationResponseOnce,
} from "./notificationPayload";

const ios = vi.hoisted(() => ({ inbox: false }));
const readyQueue = vi.hoisted(() => [] as Array<() => void>);

vi.mock("expo-notifications", () => ({
  setNotificationHandler: vi.fn(),
  setNotificationCategoryAsync: vi.fn(() => Promise.resolve()),
  addNotificationResponseReceivedListener: vi.fn(() => ({ remove: vi.fn() })),
  getLastNotificationResponseAsync: vi.fn(),
  clearLastNotificationResponseAsync: vi.fn(),
  getPresentedNotificationsAsync: vi.fn(() => Promise.resolve([])),
  dismissNotificationAsync: vi.fn(() => Promise.resolve()),
}));
vi.mock("react-native", () => ({
  AppState: { addEventListener: vi.fn(() => ({ remove: vi.fn() })) },
}));
vi.mock("../../lib/rootNavigation", () => ({
  whenRootNavigationReady: (callback: () => void) => {
    readyQueue.push(callback);
  },
}));
vi.mock("../../native/androidLaunchIntent", () => ({
  consumeAndroidLaunchIntent: vi.fn(),
}));
vi.mock("./androidNotifications", () => ({
  get usesIosReplyInbox() {
    return ios.inbox;
  },
  setAndroidThreadOnScreen: vi.fn(),
  subscribeNotificationReplies: vi.fn(() => () => {}),
  clearAndroidThreadNotifications: vi.fn(),
}));
vi.mock("./k3relayNotifications", () => ({
  openK3RelayNotificationData: vi.fn(() => Promise.resolve(null)),
}));
vi.mock("./notificationReply", () => ({
  AGENT_REPLY_ACTION_ID: "reply",
  flushNotificationReplies: vi.fn(() => Promise.resolve()),
  observeReplyConnectivity: vi.fn(() => () => {}),
  registerAgentNotificationCategories: vi.fn(() => Promise.resolve()),
  submitAgentNotificationReply: vi.fn(() => Promise.resolve(true)),
}));

function responseWithData(data: Record<string, unknown>, identifier = "notification-1") {
  return {
    notification: {
      date: 1234.5,
      request: {
        identifier,
        content: {
          data,
        },
      },
    },
  };
}

afterEach(() => {
  readyQueue.length = 0;
  vi.restoreAllMocks();
});

it("clears only alerts for the opened thread, once per visit", async () => {
  const presented = [
    responseWithData({ deepLink: "/threads/env/thread" }, "first"),
    responseWithData({ environmentId: "env", threadId: "thread" }, "second"),
    responseWithData({ deepLink: "/threads/other/thread" }, "other"),
  ].map((response) => (response as NotificationResponse).notification);
  vi.mocked(Notifications.getPresentedNotificationsAsync).mockResolvedValueOnce(presented);
  try {
    setAgentNotificationPathname("/threads/env/thread");
    setAgentNotificationPathname("/threads/env/thread/details");
    await Promise.resolve();
    expect(Notifications.getPresentedNotificationsAsync).toHaveBeenCalledTimes(1);
    expect(vi.mocked(Notifications.dismissNotificationAsync).mock.calls).toEqual([
      ["first"],
      ["second"],
    ]);
  } finally {
    setAgentNotificationPathname("/");
  }
});

describe("extractAgentNotificationDeepLink", () => {
  it("uses explicit deep links from APNs payload data", () => {
    expect(
      extractAgentNotificationDeepLink(
        responseWithData({
          deepLink: "/threads/env/thread",
          environmentId: "ignored",
          threadId: "ignored",
        }),
      ),
    ).toBe("/threads/env/thread");
  });

  it("falls back to the thread route from environment and thread ids", () => {
    expect(
      extractAgentNotificationDeepLink(
        responseWithData({
          environmentId: "env 1",
          threadId: "thread/2",
        }),
      ),
    ).toBe("/threads/env%201/thread%2F2");
  });

  it("ignores malformed or external links", () => {
    expect(
      extractAgentNotificationDeepLink(responseWithData({ deepLink: "https://example.com" })),
    ).toBeNull();
    expect(
      extractAgentNotificationDeepLink(responseWithData({ deepLink: "/settings" })),
    ).toBeNull();
    expect(
      extractAgentNotificationDeepLink(responseWithData({ deepLink: "//example.com" })),
    ).toBeNull();
    expect(
      extractAgentNotificationDeepLink(responseWithData({ deepLink: "/threads/env/thread?x=1" })),
    ).toBeNull();
    expect(extractAgentNotificationDeepLink({})).toBeNull();
  });
});

describe("routeAgentNotificationResponseOnce", () => {
  it("retries a failed initial response and deduplicates it after navigation succeeds", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const response = responseWithData({ deepLink: "/threads/env/thread" }) as NotificationResponse;
    const handledResponseIds = new Set<string>();
    const navigate = vi.fn().mockImplementationOnce(() => {
      throw new Error("navigation not ready");
    });
    const clearLastResponse = vi.fn(() => Promise.resolve());
    const consume = () =>
      consumeLastAgentNotificationResponse({
        getLastResponse: () => Promise.resolve(response),
        clearLastResponse,
        handleResponse: (response) =>
          routeAgentNotificationResponseOnce({ handledResponseIds, response, navigate }),
      });

    await consume();
    expect(handledResponseIds.size).toBe(0);
    expect(clearLastResponse).not.toHaveBeenCalled();

    await consume();
    expect(navigate).toHaveBeenCalledTimes(2);
    expect(navigate).toHaveBeenLastCalledWith("/threads/env/thread");
    expect(clearLastResponse).toHaveBeenCalledOnce();

    routeAgentNotificationResponseOnce({ handledResponseIds, response, navigate });
    expect(navigate).toHaveBeenCalledTimes(2);
  });
});

describe("installAgentNotificationNavigation", () => {
  it("iOSで保存済みの返信をExpoの応答から再作成しない", () => {
    ios.inbox = true;
    const dispose = installAgentNotificationNavigation(vi.fn());
    try {
      vi.mocked(submitAgentNotificationReply).mockClear();
      vi.mocked(flushNotificationReplies).mockClear();
      vi.mocked(Notifications.addNotificationResponseReceivedListener).mock.calls.at(-1)![0]({
        ...responseWithData({ environmentId: "host", threadId: "thread", k3Kind: "completed" }),
        actionIdentifier: "reply",
        userText: "続けて",
      } as NotificationResponse);
      expect(flushNotificationReplies).toHaveBeenCalledOnce();
      expect(submitAgentNotificationReply).not.toHaveBeenCalled();
    } finally {
      ios.inbox = false;
      dispose();
    }
  });
  it.each([false, true])(
    "iOS通知の返信を画面遷移せず一度だけ送る（暗号化 %s）",
    async (encrypted) => {
      const payload = {
        env: "host",
        thread: "thread",
        requestId: "request",
        questionId: "question",
      };
      const response = {
        ...responseWithData(
          encrypted
            ? { k3: "envelope" }
            : {
                k3Kind: "input",
                environmentId: payload.env,
                threadId: payload.thread,
                requestId: payload.requestId,
                questionId: payload.questionId,
              },
        ),
        actionIdentifier: "reply",
        userText: " 続けて ",
      } as NotificationResponse;
      vi.mocked(Notifications.getLastNotificationResponseAsync).mockResolvedValueOnce(response);
      vi.mocked(Notifications.clearLastNotificationResponseAsync).mockResolvedValueOnce();
      if (encrypted) {
        vi.mocked(openK3RelayNotificationData).mockResolvedValueOnce({
          ok: true,
          payload: { ...payload, kind: "input", v: 1 },
        } as Awaited<ReturnType<typeof openK3RelayNotificationData>>);
      }
      const submit = vi.mocked(submitAgentNotificationReply);
      submit.mockClear();
      const navigate = vi.fn();
      const dispose = installAgentNotificationNavigation(navigate);
      try {
        vi.mocked(Notifications.addNotificationResponseReceivedListener).mock.calls.at(-1)![0](
          response,
        );
        await Promise.resolve();
        await Promise.resolve();
        expect(submit).toHaveBeenCalledExactlyOnceWith({
          environmentId: "host",
          threadId: "thread",
          requestId: "request",
          questionId: "question",
          kind: "input",
          replyId: "notification-1:1234500",
          text: "続けて",
        });
        expect(navigate).not.toHaveBeenCalled();
      } finally {
        dispose();
      }
    },
  );

  const flushReady = () => {
    for (const callback of readyQueue.splice(0)) callback();
  };

  it.each([false, true])(
    "waits for root navigation readiness to consume the cold-start notification intent and keeps routing when cleanup rejects: %s",
    async (cleanupRejects) => {
      const response = responseWithData({ deepLink: "/threads/env/cold" }) as NotificationResponse;
      const getLastResponse = vi.mocked(Notifications.getLastNotificationResponseAsync);
      const clearLastResponse = vi.mocked(Notifications.clearLastNotificationResponseAsync);
      const consumeLaunchIntent = vi.mocked(consumeAndroidLaunchIntent);
      getLastResponse.mockReset().mockResolvedValue(response);
      clearLastResponse.mockReset().mockResolvedValue();
      consumeLaunchIntent.mockReset().mockImplementation(async () => {
        if (cleanupRejects) throw new Error("native bridge failed");
        return true;
      });
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const navigate = vi.fn();
      const dispose = installAgentNotificationNavigation(navigate);

      try {
        await getLastResponse.mock.results[0]!.value;
        expect(navigate).toHaveBeenCalledExactlyOnceWith("/threads/env/cold");
        expect(clearLastResponse).toHaveBeenCalledOnce();
        expect(consumeLaunchIntent).not.toHaveBeenCalled();

        await clearLastResponse.mock.results[0]!.value;
        await Promise.resolve();
        expect(consumeLaunchIntent).not.toHaveBeenCalled();

        flushReady();
        expect(consumeLaunchIntent).toHaveBeenCalledExactlyOnceWith("notification");
        await consumeLaunchIntent.mock.results[0]!.value.catch(() => {});
        expect(warn).toHaveBeenCalledTimes(cleanupRejects ? 1 : 0);

        const handleResponse = vi
          .mocked(Notifications.addNotificationResponseReceivedListener)
          .mock.calls.at(-1)![0];
        handleResponse(response);
        expect(navigate).toHaveBeenCalledTimes(1);
        handleResponse(
          responseWithData(
            { deepLink: "/threads/env/warm" },
            "notification-2",
          ) as NotificationResponse,
        );
        expect(navigate).toHaveBeenCalledTimes(2);
        expect(navigate).toHaveBeenLastCalledWith("/threads/env/warm");
      } finally {
        dispose();
      }
    },
  );

  it("skips consuming the cold-start notification intent if disposed before root navigation is ready", async () => {
    const response = responseWithData({
      deepLink: "/threads/env/disposed",
    }) as NotificationResponse;
    const getLastResponse = vi.mocked(Notifications.getLastNotificationResponseAsync);
    const clearLastResponse = vi.mocked(Notifications.clearLastNotificationResponseAsync);
    const consumeLaunchIntent = vi.mocked(consumeAndroidLaunchIntent);
    getLastResponse.mockReset().mockResolvedValue(response);
    clearLastResponse.mockReset().mockResolvedValue();
    consumeLaunchIntent.mockReset().mockResolvedValue(true);

    const navigate = vi.fn();
    const disposeAfterClear = installAgentNotificationNavigation(navigate);
    await getLastResponse.mock.results[0]!.value;
    await clearLastResponse.mock.results[0]!.value;
    await Promise.resolve();
    expect(consumeLaunchIntent).not.toHaveBeenCalled();

    disposeAfterClear();
    flushReady();
    expect(consumeLaunchIntent).not.toHaveBeenCalled();

    let resolveClear!: () => void;
    getLastResponse.mockReset().mockResolvedValue(response);
    clearLastResponse.mockReset().mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveClear = resolve;
        }),
    );
    consumeLaunchIntent.mockReset().mockResolvedValue(true);

    const disposeDuringClear = installAgentNotificationNavigation(navigate);
    await getLastResponse.mock.results[0]!.value;
    disposeDuringClear();
    resolveClear();
    await clearLastResponse.mock.results[0]!.value;
    await Promise.resolve();
    expect(readyQueue).toHaveLength(0);
    flushReady();
    expect(consumeLaunchIntent).not.toHaveBeenCalled();
  });
});
