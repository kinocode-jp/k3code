import * as Application from "expo-application";
import Constants from "expo-constants";
import { Platform } from "react-native";

import { useK3ReleaseUpdate } from "./k3ReleaseUpdate";

function installedAppVersion(): string {
  return Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? "0.0.0";
}

/** Whether the release feed lists a newer K3 Code build than the one this app is running. */
export function useAppUpdateAvailable(): boolean {
  const { state } = useK3ReleaseUpdate(installedAppVersion(), Platform.OS);
  return state.status === "available";
}
