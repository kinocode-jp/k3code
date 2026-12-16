export function composerOptionInitial(label: string, value?: string | boolean): string {
  const key = (typeof value === "string" ? value : label).trim().toLowerCase();
  // 翻訳後も推論強度の記号は共通にする。
  if (key === "minimal" || key === "max") return key[0]!.toUpperCase() + key.slice(1, 3);
  const source = /^(off|low|medium|high|xhigh|ultrathink)$/.test(key) ? key : label.trim();
  return Array.from(source.toUpperCase())[0] ?? "?";
}
