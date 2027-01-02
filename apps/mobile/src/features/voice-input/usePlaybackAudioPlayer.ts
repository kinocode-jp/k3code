import { useReleasingSharedObjectWithLifecycle } from "expo";
import { createAudioPlayer } from "expo-audio";
import { useLayoutEffect } from "react";
import { retainRelayPlayback } from "../../lib/relayPlayback";
import { disposeAudioPlayer } from "../../lib/audioSession";

export function usePlaybackAudioPlayer(uri: string | null) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 再生中のリレーURLをプレーヤーの破棄まで保持する。
  useLayoutEffect(() => retainRelayPlayback(uri), [uri]);
  // Keep the native ref alive until any pending activation and release finish.
  return useReleasingSharedObjectWithLifecycle(
    {
      factory: () => createAudioPlayer(uri, { updateInterval: 500 }),
      release: disposeAudioPlayer,
    },
    [uri],
  );
}
