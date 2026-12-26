export function composerModelInitial(fallback: string, tier: string | boolean | undefined): string {
  // 要約には速度以外の「標準」も含まれるため、速度は選択値を優先する。
  if (tier === true || tier === "fast" || tier === "priority") return "F";
  if (tier === false || tier === "default" || tier === "standard") return "S";
  if (tier === "ultrafast") return "U";
  return composerOptionInitial(fallback);
}

export function composerOptionInitial(label: string, value?: string | boolean): string {
  const key = (typeof value === "string" ? value : label).trim().toLowerCase();
  // 翻訳後も推論強度の記号は共通にする。
  if (key === "minimal" || key === "max") return key[0]!.toUpperCase() + key.slice(1, 3);
  const source = /^(off|low|medium|high|xhigh|ultrathink)$/.test(key) ? key : label.trim();
  return Array.from(source.toUpperCase())[0] ?? "?";
}
