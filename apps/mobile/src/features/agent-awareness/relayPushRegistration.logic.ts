import * as Effect from "effect/Effect";

type Token = { type: string; data: unknown };
export const readDeviceToken = (
  platform: string,
  api: {
    getPermissionsAsync: () => Promise<{ granted: boolean }>;
    getDevicePushTokenAsync: () => Promise<Token>;
  },
) =>
  Effect.tryPromise({
    try: async () => {
      const permissions = await api.getPermissionsAsync();
      if (!permissions.granted) return null;
      const token = await api.getDevicePushTokenAsync();
      return token.type === platform && typeof token.data === "string" && token.data.length > 0
        ? token.data
        : null;
    },
    catch: () => null,
  }).pipe(
    Effect.timeout("8 seconds"),
    Effect.orElseSucceed(() => null),
  );

export function watchDeviceToken(
  platform: string,
  subscribeAppActive: (listener: () => void) => () => void,
  listen: (listener: (token: Token) => void) => { remove: () => void },
  sync: () => void,
) {
  let previousToken: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const refresh = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      sync();
    }, 500);
  };
  const unsubscribe = subscribeAppActive(refresh);
  const subscription = listen((token) => {
    if (
      token.type !== platform ||
      typeof token.data !== "string" ||
      !token.data ||
      token.data === previousToken
    )
      return;
    previousToken = token.data;
    refresh();
  });
  return () => {
    clearTimeout(timer);
    unsubscribe();
    subscription.remove();
  };
}
