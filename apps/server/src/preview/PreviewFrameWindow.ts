const MAX_FRAMES_IN_FLIGHT = 6;
const STALE_AFTER_MS = 2_000;
const FRAME_INTERVAL_MS = 33;
const FRAMES_TO_SWITCH = 2;
// Smaller frames cross in about the clock's own resolution and say nothing about the link.
const RATE_MIN_BYTES = 4_096;
const RATE_WEIGHT = 0.3;

// Whether a viewer's link is fast: it carries a frame in less time than frames arrive, so
// several can be unacked without one waiting behind another. An empty message sent ahead of
// a frame on an idle link returns in the link's latency; what the frame takes beyond that is
// its transfer time. Any other link gets one frame at a time, as before this existed.
export const makePreviewFrameWindow = () => {
  let lastAckAt = Number.NEGATIVE_INFINITY;
  let latency = Number.POSITIVE_INFINITY;
  // Averaged as time, not speed: one ack that seems instant must not hide a slow link.
  let msPerByte = 0;
  let fast = false;
  let contrary = 0;
  const inFlight: Array<{
    readonly sentAt: number;
    readonly probe: boolean;
    readonly bytes: number;
  }> = [];

  const forgetStale = (now: number) => {
    if (now - lastAckAt <= STALE_AFTER_MS) return;
    latency = Number.POSITIVE_INFINITY;
    fast = false;
    contrary = 0;
  };

  return {
    /** An idle link can be measured: send an empty message and report it before the frame. */
    idle: () => inFlight.length === 0,
    fast: () => fast,
    /** What the link carries; unlimited until a frame large enough to tell has crossed it. */
    bytesPerMs: () => 1 / msPerByte,
    canSend: (now: number) => {
      forgetStale(now);
      if (inFlight.length === 0) return true;
      return fast && inFlight.filter((sent) => !sent.probe).length < MAX_FRAMES_IN_FLIGHT;
    },
    sent: (now: number, probe: boolean, bytes = 0) => {
      inFlight.push({ sentAt: now, probe, bytes });
    },
    /** Which of the sent messages the viewer's ack answers. */
    acked: (now: number) => {
      const acked = inFlight.shift();
      if (acked === undefined) return undefined;
      forgetStale(now);
      const previousAckAt = lastAckAt;
      lastAckAt = now;
      const roundTrip = now - acked.sentAt;
      if (acked.probe) {
        latency = roundTrip;
        return "probe" as const;
      }
      const measurable = Number.isFinite(latency);
      // A frame so slow that the latency measured ahead of it was forgotten is still a slow frame.
      if (acked.bytes >= RATE_MIN_BYTES && (measurable || roundTrip > STALE_AFTER_MS)) {
        // A frame behind another starts crossing only once that one has arrived.
        const startedAt = Math.max(previousAckAt, acked.sentAt + (measurable ? latency : 0));
        const measured = Math.min(STALE_AFTER_MS, Math.max(0, now - startedAt)) / acked.bytes;
        msPerByte = msPerByte === 0 ? measured : msPerByte + (measured - msPerByte) * RATE_WEIGHT;
      }
      if (!measurable) return "frame" as const;
      // One frame does not decide: a late ack is not a slow link, and an empty message
      // whose ack was held up until its image arrived makes a slow link look fast.
      if (roundTrip - latency <= FRAME_INTERVAL_MS === fast) {
        contrary = 0;
      } else if (++contrary >= FRAMES_TO_SWITCH) {
        fast = !fast;
        contrary = 0;
      }
      return "frame" as const;
    },
  };
};
