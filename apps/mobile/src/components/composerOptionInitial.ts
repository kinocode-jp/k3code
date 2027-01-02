import { DEFAULT_VARIANT_CHOICE_ID } from "@t3tools/shared/model";

export function composerSpeedInitial(
  tier: string | boolean | undefined,
  speedIcon: "fast" | "ultrafast" | null | undefined,
) {
  if (tier === true || tier === "fast" || tier === "priority") return "F";
  if (tier === false || tier === "default" || tier === "standard") return "S";
  if (tier === "ultrafast") return "U";
  return speedIcon ? composerOptionInitial(speedIcon) : undefined;
}

export function composerOptionInitial(label: string, value?: string | boolean): string {
  const key = (typeof value === "string" ? value : label).trim().toLowerCase();
  // 翻訳後も推論強度の記号は共通にする。
  if (key === "minimal" || key === "max") return key[0]!.toUpperCase() + key.slice(1, 3);
  if (key === DEFAULT_VARIANT_CHOICE_ID || key === "default") return "D";
  if (key === "ultracode") return "UC";
  const source = /^(auto|none|off|low|medium|high|xhigh|ultra|ultrathink|standard)$/.test(key)
    ? key
    : label.trim();
  return Array.from(source.toUpperCase())[0] ?? "?";
}
