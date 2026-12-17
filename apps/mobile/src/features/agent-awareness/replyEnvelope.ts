import { openK3RelayNotificationData } from "./k3relayNotifications";

// 同じ通知を表示時と返信時の両方で復号すると、リレーの再送防止により2回目は拒否される。
const opening = new Map<string, ReturnType<typeof openK3RelayNotificationData>>();
export function openReplyEnvelope(k3: string) {
  const existing = opening.get(k3);
  if (existing) return existing;
  const promise = openK3RelayNotificationData({ k3 });
  opening.set(k3, promise);
  if (opening.size > 16) opening.delete(opening.keys().next().value!);
  const forget = () => {
    if (opening.get(k3) === promise) opening.delete(k3);
  };
  void promise.then((result) => {
    if (!result?.ok) forget();
  }, forget);
  return promise;
}
