// `code` is Astro's locale code and the BCP 47 tag for `<html lang>` and hreflang. `path` is the URL
// segment. Japanese is the primary locale at `/`; English lives at `/en`, and other locales follow.
export const LOCALES = [
  { code: "ja", path: "", name: "日本語" },
  { code: "en", path: "en", name: "English" },
  { code: "zh-Hans", path: "zh", name: "简体中文" },
  { code: "ko", path: "ko", name: "한국어" },
  { code: "es", path: "es", name: "Español" },
  { code: "pt-BR", path: "pt-br", name: "Português (Brasil)" },
  { code: "fr", path: "fr", name: "Français" },
  { code: "de", path: "de", name: "Deutsch" },
  { code: "pl", path: "pl", name: "Polski" },
  { code: "ru", path: "ru", name: "Русский" },
  { code: "sv", path: "sv", name: "Svenska" },
] as const;

export type Locale = (typeof LOCALES)[number]["code"];

export const DEFAULT_LOCALE: Locale = "ja";

/** Pages that exist in every locale. */
export const LOCALIZED_PATHS = ["/", "/download"] as const;

export type LocalizedPath = (typeof LOCALIZED_PATHS)[number];

export const isLocalizedPath = (path: string): path is LocalizedPath =>
  (LOCALIZED_PATHS as ReadonlyArray<string>).includes(path);

export const localeInfo = (locale: Locale) => LOCALES.find((entry) => entry.code === locale)!;

export const localizedHref = (locale: Locale, path: LocalizedPath): string => {
  const prefix = localeInfo(locale).path;
  if (!prefix) return path;
  return path === "/" ? `/${prefix}` : `/${prefix}${path}`;
};

/** `getStaticPaths` entries for a `[...locale]` route: Japanese at the root, the rest prefixed. */
export const localeStaticPaths = () =>
  LOCALES.map((entry) => ({
    params: { locale: entry.path || undefined },
    props: { locale: entry.code as Locale },
  }));

/** Splits `"On an Intel Mac? {link}."` so callers can render each `{key}` as markup. */
export const templateParts = (template: string): Array<string | { key: string }> =>
  template
    .split(/(\{\w+\})/)
    .filter(Boolean)
    .map((part) => (/^\{\w+\}$/.test(part) ? { key: part.slice(1, -1) } : part));

export const fillTemplate = (template: string, values: Record<string, string>): string =>
  template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
