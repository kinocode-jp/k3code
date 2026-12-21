import type { ProjectBotBodyColor, ProjectHexColor, ProjectIconColor } from "@t3tools/contracts";

export interface BotCharacterSpec {
  readonly id: string;
  readonly label: string;
  readonly defaultColor: ProjectIconColor;
}

export interface BotCharacterPalette {
  /** Primary flat eye color. */
  readonly body: string;
  /** Deeper accent color. */
  readonly shade: string;
  /** Outline stroke color. */
  readonly screen: string;
  /** Highlight color. */
  readonly eye: string;
  /** Soft light tint color. */
  readonly accent: string;
}

/** Flat Caret-inspired mushroom silhouette paths on a 32x32 viewBox. */
export const BOT_MUSHROOM_PATHS = {
  stem: "M11.3 19.6C10.7 23.3 10.4 26.2 11.4 27.9C12.2 29.1 13.9 29.6 16 29.6C18.1 29.6 19.8 29.1 20.6 27.9C21.6 26.2 21.3 23.3 20.7 19.6Z",
  cap: "M2.8 17.8C2.8 8.8 8.4 3.4 16 3.4C23.6 3.4 29.2 8.8 29.2 17.8C29.2 20.5 26.7 21.5 16 21.5C5.3 21.5 2.8 20.5 2.8 17.8Z",
} as const;

/** Crisp monochrome 24x24 outline paths for UI chrome (sidebar, tabs, settings). */
export const BOT_MUSHROOM_OUTLINE_PATHS = {
  cap: "M1.6 14.0C1.6 6.4 6.1 2.0 12 2.0C17.9 2.0 22.4 6.4 22.4 14.0C22.4 16.2 20.3 17.0 12 17.0C3.7 17.0 1.6 16.2 1.6 14.0Z",
  stem: "M8.1 16.9C7.6 19.5 7.4 21.0 8.2 21.9C8.9 22.6 10.2 22.9 12 22.9C13.8 22.9 15.1 22.6 15.8 21.9C16.6 21.0 16.4 19.5 15.9 16.9",
  eyeCx: 12,
  eyeCy: 10.4,
  eyeR: 2.5,
} as const;

export const BOT_MUSHROOM_STROKE = "#18181b";
export const BOT_EYE_WHITE = "#ffffff";
export const BOT_EYE_BLACK = "#18181b";

/** Default flat charcoal colors for the mushroom silhouette. */
export const BOT_MUSHROOM_SHADE = {
  cap: "#2c2f38",
  stem: "#1d2027",
} as const;

export interface BotBodyShade {
  readonly cap: string;
  readonly stem: string;
}

/** Optional colored mushroom bodies (gray renders as an off-white snow mushroom). */
export const BOT_BODY_PALETTES: Record<ProjectIconColor, BotBodyShade> = {
  gray: { cap: "#e5e7eb", stem: "#cbd0d8" },
  red: { cap: "#e04848", stem: "#b83232" },
  orange: { cap: "#ea7a38", stem: "#c45b20" },
  amber: { cap: "#e5a332", stem: "#bd7f1c" },
  yellow: { cap: "#e8c443", stem: "#c29d22" },
  lime: { cap: "#84cc36", stem: "#61a11d" },
  green: { cap: "#37bd6b", stem: "#22964f" },
  emerald: { cap: "#24b589", stem: "#148d69" },
  teal: { cap: "#22b3a8", stem: "#138c83" },
  cyan: { cap: "#2ab2d1", stem: "#188ca8" },
  sky: { cap: "#3ba0e6", stem: "#227bc0" },
  blue: { cap: "#4d85eb", stem: "#3063c7" },
  indigo: { cap: "#6973eb", stem: "#4b54c7" },
  violet: { cap: "#8d63eb", stem: "#6c42c7" },
  purple: { cap: "#aa66eb", stem: "#8743c7" },
  fuchsia: { cap: "#d45be6", stem: "#ad39bf" },
  pink: { cap: "#e85ea0", stem: "#c23b7c" },
  rose: { cap: "#e85e54", stem: "#c23c33" },
};

export const BOT_HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

export function isBotHexColor(value: string | null | undefined): value is ProjectHexColor {
  return typeof value === "string" && BOT_HEX_COLOR_PATTERN.test(value);
}

export function normalizeBotHexColor(value: string): ProjectHexColor | null {
  const trimmed = value.trim();
  const withHash = trimmed.startsWith("#") ? trimmed : `#${trimmed}`;
  return BOT_HEX_COLOR_PATTERN.test(withHash) ? (withHash.toLowerCase() as ProjectHexColor) : null;
}

function hexToRgb(hex: string): readonly [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function darkenHex(hex: string, ratio: number): string {
  const [r, g, b] = hexToRgb(hex);
  const scale = 1 - ratio;
  const toHex = (c: number) =>
    Math.max(0, Math.min(255, Math.round(c * scale)))
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function hexLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function colorDistance(a: string, b: string): number {
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  return Math.hypot(ar - br, ag - bg, ab - bb);
}

const SAME_COLOR_EYE_FALLBACK = "#ffffff";

export function resolveBotMushroomColors(
  eyeColor: ProjectIconColor,
  bodyColor?: ProjectBotBodyColor | null,
  customEyeColor?: ProjectHexColor | null,
): {
  readonly cap: string;
  readonly stem: string;
  readonly eye: string;
  readonly eyeStroke: string | null;
} {
  let body: BotBodyShade;
  if (!bodyColor) {
    body = BOT_MUSHROOM_SHADE;
  } else if (bodyColor in BOT_BODY_PALETTES) {
    body = BOT_BODY_PALETTES[bodyColor as ProjectIconColor];
  } else if (isBotHexColor(bodyColor)) {
    body = { cap: bodyColor, stem: darkenHex(bodyColor, 0.16) };
  } else {
    body = BOT_MUSHROOM_SHADE;
  }

  let eye: string;
  if (isBotHexColor(customEyeColor)) {
    eye = customEyeColor;
  } else if (bodyColor === eyeColor) {
    eye = SAME_COLOR_EYE_FALLBACK;
  } else {
    eye = BOT_CHARACTER_PALETTES[eyeColor].body;
  }

  const eyeStroke =
    isBotHexColor(eye) && isBotHexColor(body.cap) && colorDistance(eye, body.cap) < 55
      ? hexLuminance(body.cap) < 128
        ? BOT_EYE_WHITE
        : BOT_MUSHROOM_STROKE
      : null;

  return { cap: body.cap, stem: body.stem, eye, eyeStroke };
}

export const BOT_CHARACTER_PALETTES: Record<ProjectIconColor, BotCharacterPalette> = {
  gray: {
    body: "#a1a1aa",
    shade: "#71717a",
    screen: "#2c2f38",
    eye: "#fafafa",
    accent: "#e4e4e7",
  },
  red: {
    body: "#ff5c5c",
    shade: "#dc2626",
    screen: "#2c2f38",
    eye: "#fff5f5",
    accent: "#ff9e9e",
  },
  orange: {
    body: "#ff8642",
    shade: "#ea580c",
    screen: "#2c2f38",
    eye: "#fff7ed",
    accent: "#ffc299",
  },
  amber: {
    body: "#ffb636",
    shade: "#d97706",
    screen: "#2c2f38",
    eye: "#fffbeb",
    accent: "#ffe08a",
  },
  yellow: {
    body: "#ffd84d",
    shade: "#ca8a04",
    screen: "#2c2f38",
    eye: "#fefce8",
    accent: "#fff1a6",
  },
  lime: {
    body: "#9ae63d",
    shade: "#65a30d",
    screen: "#2c2f38",
    eye: "#f7fee7",
    accent: "#d6f99d",
  },
  green: {
    body: "#42dc7c",
    shade: "#16a34a",
    screen: "#2c2f38",
    eye: "#f0fdf4",
    accent: "#a3f5c0",
  },
  emerald: {
    body: "#2dd4a0",
    shade: "#059669",
    screen: "#2c2f38",
    eye: "#ecfdf5",
    accent: "#99f2d4",
  },
  teal: {
    body: "#2cd4c8",
    shade: "#0d9488",
    screen: "#2c2f38",
    eye: "#f0fdfa",
    accent: "#99f2ec",
  },
  cyan: {
    body: "#38d1f2",
    shade: "#0891b2",
    screen: "#2c2f38",
    eye: "#ecfeff",
    accent: "#a5edfc",
  },
  sky: {
    body: "#47b8ff",
    shade: "#0284c7",
    screen: "#2c2f38",
    eye: "#f0f9ff",
    accent: "#a8dfff",
  },
  blue: {
    body: "#5b9bff",
    shade: "#2563eb",
    screen: "#2c2f38",
    eye: "#eff6ff",
    accent: "#b3d0ff",
  },
  indigo: {
    body: "#7c86ff",
    shade: "#4f46e5",
    screen: "#2c2f38",
    eye: "#eef2ff",
    accent: "#c4c9ff",
  },
  violet: {
    body: "#a478ff",
    shade: "#7c3aed",
    screen: "#2c2f38",
    eye: "#f5f3ff",
    accent: "#d7c2ff",
  },
  purple: {
    body: "#c27aff",
    shade: "#9333ea",
    screen: "#2c2f38",
    eye: "#faf5ff",
    accent: "#e5c2ff",
  },
  fuchsia: {
    body: "#ed6bff",
    shade: "#c026d3",
    screen: "#2c2f38",
    eye: "#fdf4ff",
    accent: "#f8b8ff",
  },
  pink: {
    body: "#ff6eb4",
    shade: "#db2777",
    screen: "#2c2f38",
    eye: "#fdf2f8",
    accent: "#ffb8da",
  },
  rose: {
    body: "#ff6e61",
    shade: "#e11d48",
    screen: "#2c2f38",
    eye: "#fff1f2",
    accent: "#ffb4aa",
  },
};

const KINO_CHARACTER: BotCharacterSpec = {
  id: "bot-orb",
  label: "Kino",
  defaultColor: "rose",
};

/** Flat mushroom silhouette with a colored circular eye, differentiated by color palette. */
export const BOT_CHARACTERS: ReadonlyArray<BotCharacterSpec> = [KINO_CHARACTER];

const LEGACY_BOT_CHARACTER_IDS = new Set([
  "bot-orb",
  "bot-core",
  "bot-neko",
  "bot-visor",
  "bot-cyclops",
  "bot-bunny",
  "bot-astro",
  "bot-owl",
  "bot-cube",
  "bot-bear",
  "bot-crown",
  "bot-ninja",
  "bot-alien",
  "bot-horn",
  "bot-ghost",
  "bot-pulse",
]);

export function getBotCharacter(id: string): BotCharacterSpec | null {
  return LEGACY_BOT_CHARACTER_IDS.has(id) ? KINO_CHARACTER : null;
}
