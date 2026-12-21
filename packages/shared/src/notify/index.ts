/**
 * End-to-end encrypted notifications (K3 Relay spec §13): HPKE to the device's notification key
 * `Nk`, and the envelope the relay carries to APNs / FCM without being able to read it.
 */

export { HpkeError, hpkeGenerateKeyPair, hpkePublicKey } from "./hpke.ts";
export {
  NOTIFY_ACTIVITY_MAX_ROWS,
  botNotificationImageTag,
  NOTIFY_BOT_NAME_MAX_CHARS,
  NOTIFY_MAX_AGE_MS,
  NOTIFY_TEXT_MAX_CHARS,
  NOTIFY_TITLE_MAX_CHARS,
  type NotifyActivity,
  type NotifyActivityPhase,
  type NotifyActivityRow,
  type NotifyBot,
  type NotifyKind,
  type NotifyOpenFailure,
  type NotifyOpenResult,
  type NotifyPayload,
  NotifyPayloadError,
  type NotifyReplayGuard,
  makeNotifyReplayGuard,
  newNotifyId,
  notificationRequestKey,
  notifyEnvelopeKeyId,
  notifyKeyId,
  openNotification,
  sealNotification,
} from "./envelope.ts";
