// 配布版の `navigator.languages` は OS と一致しないことがあるので、OS の一覧を先にする。
export function preferredSpeechLanguages() {
  const bridge = window.desktopBridge;
  let system = bridge?.getPreferredSystemLanguages?.() ?? [];
  if (!system.length) {
    const locale = bridge?.getSystemLocale?.();
    if (locale) system = [locale];
  }
  return [...system, ...navigator.languages].map((tag) => tag.toLowerCase().split(/[-_]/)[0]!);
}
