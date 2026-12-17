import { requireOptionalNativeModule } from "expo";
import { AppState, Platform } from "react-native";

const NativeControls = requireOptionalNativeModule<{
  readonly isProtectedDataAvailable?: () => Promise<boolean>;
}>("T3NativeControls");

let protectedDataAvailable: Promise<void> | undefined;
let checkPendingStartup: (() => void) | undefined;

// iOS は前面復帰を挟まず、ロック中に開始したプロセスを通知返信で再利用する。
export function recheckProtectedDataAvailability(): void {
  checkPendingStartup?.();
}

export function isProtectedDataAvailableSync(): boolean {
  return Platform.OS !== "ios" || AppState.currentState === "active";
}

// A locked iOS background launch cannot read startup storage. Cache readiness
// for this launch only; later device locks do not pause an initialized runtime.
export function whenProtectedDataAvailable(): Promise<void> {
  protectedDataAvailable ??= new Promise((resolve) => {
    const isAvailable = NativeControls?.isProtectedDataAvailable;
    if (isProtectedDataAvailableSync()) {
      resolve();
      return;
    }
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") done();
    });
    function done() {
      checkPendingStartup = undefined;
      subscription.remove();
      resolve();
    }
    checkPendingStartup = () => {
      isAvailable?.().then(
        (available) => {
          if (available) done();
        },
        () => {
          // A failed check does not establish readiness; activation still can.
        },
      );
    };
    checkPendingStartup();
  });
  return protectedDataAvailable;
}
