import { resolveLocaleSelection } from "@t3tools/client-runtime/locales";
import { DEFAULT_LANGUAGE } from "@t3tools/contracts";

import gtConfig from "../../gt.config.json";

export const DEFAULT_LOCALE = gtConfig.defaultLocale;
export const SUPPORTED_LOCALES: ReadonlyArray<string> = [DEFAULT_LOCALE, ...gtConfig.locales];

/**
 * The language on screen: the saved setting, else K3 Code's default (Japanese). "system" and
 * unknown values follow the device, then the default. English stays the catalogs' source locale.
 */
export function resolveMobileLocaleSelection(
  language: string | undefined,
  systemLocales: ReadonlyArray<string>,
): ReturnType<typeof resolveLocaleSelection> {
  return resolveLocaleSelection(
    language ?? DEFAULT_LANGUAGE,
    systemLocales,
    SUPPORTED_LOCALES,
    DEFAULT_LANGUAGE,
  );
}
