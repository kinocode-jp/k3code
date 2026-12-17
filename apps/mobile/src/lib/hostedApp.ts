import Constants from "expo-constants";
import { resolveHostedAppUrl } from "./hostedApp.logic";

export function configuredHostedAppUrl(): string | undefined {
  return resolveHostedAppUrl(Constants.expoConfig?.extra);
}
