import type { ProjectIconColor } from "@t3tools/contracts";

export type BotCharacterTone = "body" | "shade" | "screen" | "eye" | "accent";

export type BotCharacterPrimitive =
  | {
      readonly kind: "rect";
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
      readonly rx?: number;
      readonly tone: BotCharacterTone;
    }
  | {
      readonly kind: "circle";
      readonly cx: number;
      readonly cy: number;
      readonly r: number;
      readonly tone: BotCharacterTone;
    }
  | {
      readonly kind: "path";
      readonly d: string;
      readonly tone: BotCharacterTone;
      readonly strokeOnly?: boolean;
      readonly strokeWidth?: number;
    };

export interface BotCharacterSpec {
  readonly id: string;
  readonly label: string;
  readonly defaultColor: ProjectIconColor;
  readonly shapes: ReadonlyArray<BotCharacterPrimitive>;
}

export interface BotCharacterPalette {
  readonly body: string;
  readonly shade: string;
  readonly screen: string;
  readonly eye: string;
  readonly accent: string;
}

export const BOT_CHARACTER_PALETTES: Record<ProjectIconColor, BotCharacterPalette> = {
  gray: {
    body: "#71717a",
    shade: "#52525b",
    screen: "#18181b",
    eye: "#f4f4f5",
    accent: "#d4d4d8",
  },
  red: {
    body: "#ef4444",
    shade: "#b91c1c",
    screen: "#230c0e",
    eye: "#fff1f2",
    accent: "#fca5a5",
  },
  orange: {
    body: "#f97316",
    shade: "#c2410c",
    screen: "#241106",
    eye: "#fff7ed",
    accent: "#fdba74",
  },
  amber: {
    body: "#f59e0b",
    shade: "#b45309",
    screen: "#231505",
    eye: "#fffbeb",
    accent: "#fde68a",
  },
  yellow: {
    body: "#eab308",
    shade: "#a16207",
    screen: "#211904",
    eye: "#fefce8",
    accent: "#fef08a",
  },
  lime: {
    body: "#84cc16",
    shade: "#4d7c0f",
    screen: "#121f06",
    eye: "#f7fee7",
    accent: "#d9f99d",
  },
  green: {
    body: "#22c55e",
    shade: "#15803d",
    screen: "#071f10",
    eye: "#f0fdf4",
    accent: "#86efac",
  },
  emerald: {
    body: "#10b981",
    shade: "#047857",
    screen: "#061f18",
    eye: "#ecfdf5",
    accent: "#6ee7b7",
  },
  teal: {
    body: "#14b8a6",
    shade: "#0f766e",
    screen: "#061e1d",
    eye: "#f0fdfa",
    accent: "#5eead4",
  },
  cyan: {
    body: "#06b6d4",
    shade: "#0e7490",
    screen: "#071c22",
    eye: "#ecfeff",
    accent: "#67e8f9",
  },
  sky: {
    body: "#0ea5e9",
    shade: "#0369a1",
    screen: "#081a27",
    eye: "#f0f9ff",
    accent: "#7dd3fc",
  },
  blue: {
    body: "#3b82f6",
    shade: "#1d4ed8",
    screen: "#0a162b",
    eye: "#eff6ff",
    accent: "#93c5fd",
  },
  indigo: {
    body: "#6366f1",
    shade: "#4338ca",
    screen: "#11122c",
    eye: "#eef2ff",
    accent: "#a5b4fc",
  },
  violet: {
    body: "#8b5cf6",
    shade: "#6d28d9",
    screen: "#180f2e",
    eye: "#f5f3ff",
    accent: "#c4b5fd",
  },
  purple: {
    body: "#a855f7",
    shade: "#7e22ce",
    screen: "#1c0e2b",
    eye: "#faf5ff",
    accent: "#d8b4fe",
  },
  fuchsia: {
    body: "#d946ef",
    shade: "#a21caf",
    screen: "#250b29",
    eye: "#fdf4ff",
    accent: "#f0abfc",
  },
  pink: {
    body: "#ec4899",
    shade: "#be185d",
    screen: "#270b1a",
    eye: "#fdf2f8",
    accent: "#f9a8d4",
  },
  rose: {
    body: "#f43f5e",
    shade: "#be123c",
    screen: "#280b12",
    eye: "#fff1f2",
    accent: "#fda4af",
  },
};

/**
 * 16 original expressive bot mascot characters on a 32x32 viewBox.
 * Filled high-contrast silhouettes with dark visors and bright glowing eyes so every character
 * reads immediately at 14px in a bookmark bar or sidebar as well as at 64px in settings.
 */
export const BOT_CHARACTERS: ReadonlyArray<BotCharacterSpec> = [
  {
    id: "bot-orb",
    label: "Orbit Core",
    defaultColor: "sky",
    shapes: [
      {
        kind: "path",
        d: "M4.5 21.5C2.5 18 7.5 11.5 16 8.5C24.5 5.5 29.5 7 27.5 10.5",
        tone: "accent",
        strokeOnly: true,
        strokeWidth: 2.2,
      },
      { kind: "circle", cx: 16, cy: 16, r: 9.5, tone: "body" },
      { kind: "rect", x: 9.5, y: 12.2, width: 13, height: 7.2, rx: 3.6, tone: "screen" },
      { kind: "circle", cx: 13.2, cy: 15.8, r: 1.7, tone: "eye" },
      { kind: "circle", cx: 18.8, cy: 15.8, r: 1.7, tone: "eye" },
      {
        kind: "path",
        d: "M5.5 22C9 23.5 16 21.5 21.5 18.5C25.5 16.3 28.5 13 27.8 10.5",
        tone: "accent",
        strokeOnly: true,
        strokeWidth: 2.4,
      },
    ],
  },
  {
    id: "bot-core",
    label: "Buddy",
    defaultColor: "blue",
    shapes: [
      { kind: "rect", x: 14.8, y: 4.5, width: 2.4, height: 4.5, rx: 1.2, tone: "shade" },
      { kind: "circle", cx: 16, cy: 4.2, r: 2.3, tone: "accent" },
      { kind: "rect", x: 3.2, y: 14.2, width: 2.8, height: 6.2, rx: 1.4, tone: "shade" },
      { kind: "rect", x: 26, y: 14.2, width: 2.8, height: 6.2, rx: 1.4, tone: "shade" },
      { kind: "rect", x: 5.5, y: 8.5, width: 21, height: 18.5, rx: 6.5, tone: "body" },
      { kind: "rect", x: 8.5, y: 12, width: 15, height: 9.5, rx: 4, tone: "screen" },
      { kind: "circle", cx: 12.8, cy: 16.4, r: 1.9, tone: "eye" },
      { kind: "circle", cx: 19.2, cy: 16.4, r: 1.9, tone: "eye" },
      {
        kind: "path",
        d: "M14 23.4C15.1 24.5 16.9 24.5 18 23.4",
        tone: "eye",
        strokeOnly: true,
        strokeWidth: 1.6,
      },
    ],
  },
  {
    id: "bot-neko",
    label: "Neko Bot",
    defaultColor: "violet",
    shapes: [
      { kind: "path", d: "M6.5 14L5.5 5.2L13 9.5Z", tone: "body" },
      { kind: "path", d: "M25.5 14L26.5 5.2L19 9.5Z", tone: "body" },
      { kind: "path", d: "M7.8 11.4L7.4 7.6L10.8 9.7Z", tone: "accent" },
      { kind: "path", d: "M24.2 11.4L24.6 7.6L21.2 9.7Z", tone: "accent" },
      { kind: "rect", x: 5.5, y: 9.2, width: 21, height: 18, rx: 7.5, tone: "body" },
      { kind: "rect", x: 8.5, y: 13, width: 15, height: 9.5, rx: 4.5, tone: "screen" },
      {
        kind: "path",
        d: "M11.2 17.6C11.8 15.8 13.4 15.8 14 17.6",
        tone: "eye",
        strokeOnly: true,
        strokeWidth: 2,
      },
      {
        kind: "path",
        d: "M18 17.6C18.6 15.8 20.2 15.8 20.8 17.6",
        tone: "eye",
        strokeOnly: true,
        strokeWidth: 2,
      },
      { kind: "circle", cx: 16, cy: 19.8, r: 1.1, tone: "accent" },
    ],
  },
  {
    id: "bot-visor",
    label: "Cyber Visor",
    defaultColor: "cyan",
    shapes: [
      { kind: "path", d: "M4.5 13L7 7.5H25L27.5 13L25.5 25.5H6.5Z", tone: "body" },
      { kind: "rect", x: 11.5, y: 4.8, width: 9, height: 2.8, rx: 1.4, tone: "accent" },
      { kind: "rect", x: 5.5, y: 12.2, width: 21, height: 7.2, rx: 3.4, tone: "screen" },
      { kind: "rect", x: 9.2, y: 14.7, width: 5.2, height: 2.2, rx: 1.1, tone: "eye" },
      { kind: "rect", x: 17.6, y: 14.7, width: 5.2, height: 2.2, rx: 1.1, tone: "eye" },
      { kind: "rect", x: 11.5, y: 21.8, width: 9, height: 1.8, rx: 0.9, tone: "shade" },
    ],
  },
  {
    id: "bot-cyclops",
    label: "Mono Eye",
    defaultColor: "emerald",
    shapes: [
      { kind: "rect", x: 14.8, y: 3.5, width: 2.4, height: 4.5, rx: 1.2, tone: "shade" },
      {
        kind: "path",
        d: "M11.5 4.2C13 2.6 19 2.6 20.5 4.2",
        tone: "accent",
        strokeOnly: true,
        strokeWidth: 2,
      },
      {
        kind: "path",
        d: "M6 17C6 10.5 10.5 7 16 7C21.5 7 26 10.5 26 17V24C26 25.7 24.7 27 23 27H9C7.3 27 6 25.7 6 24V17Z",
        tone: "body",
      },
      { kind: "circle", cx: 16, cy: 16.5, r: 6.2, tone: "screen" },
      { kind: "circle", cx: 16, cy: 16.5, r: 3.2, tone: "accent" },
      { kind: "circle", cx: 14.8, cy: 15.2, r: 1.3, tone: "eye" },
    ],
  },
  {
    id: "bot-bunny",
    label: "Bunny Bot",
    defaultColor: "pink",
    shapes: [
      { kind: "rect", x: 9.2, y: 2.8, width: 4.2, height: 10, rx: 2.1, tone: "body" },
      { kind: "rect", x: 18.6, y: 2.8, width: 4.2, height: 10, rx: 2.1, tone: "body" },
      { kind: "rect", x: 10.4, y: 4.4, width: 1.8, height: 6.2, rx: 0.9, tone: "accent" },
      { kind: "rect", x: 19.8, y: 4.4, width: 1.8, height: 6.2, rx: 0.9, tone: "accent" },
      { kind: "rect", x: 5.5, y: 10.5, width: 21, height: 17, rx: 8, tone: "body" },
      { kind: "rect", x: 8.8, y: 14.2, width: 14.4, height: 8.6, rx: 4.3, tone: "screen" },
      { kind: "circle", cx: 13, cy: 18.5, r: 1.9, tone: "eye" },
      { kind: "circle", cx: 19, cy: 18.5, r: 1.9, tone: "eye" },
    ],
  },
  {
    id: "bot-astro",
    label: "Astro Pod",
    defaultColor: "indigo",
    shapes: [
      { kind: "circle", cx: 16, cy: 16.5, r: 11.2, tone: "body" },
      { kind: "rect", x: 3, y: 14, width: 2.6, height: 5.4, rx: 1.3, tone: "shade" },
      { kind: "rect", x: 26.4, y: 14, width: 2.6, height: 5.4, rx: 1.3, tone: "shade" },
      { kind: "circle", cx: 16, cy: 16.5, r: 7.8, tone: "screen" },
      { kind: "rect", x: 11.4, y: 14.2, width: 2.8, height: 4.8, rx: 1.4, tone: "eye" },
      { kind: "rect", x: 17.8, y: 14.2, width: 2.8, height: 4.8, rx: 1.4, tone: "eye" },
      {
        kind: "path",
        d: "M11 11.2C12.3 10.2 14 9.7 15.8 9.7",
        tone: "accent",
        strokeOnly: true,
        strokeWidth: 1.6,
      },
    ],
  },
  {
    id: "bot-owl",
    label: "Owl Optic",
    defaultColor: "amber",
    shapes: [
      { kind: "path", d: "M6 12L4.8 6L11.5 9.2Z", tone: "shade" },
      { kind: "path", d: "M26 12L27.2 6L20.5 9.2Z", tone: "shade" },
      { kind: "rect", x: 5.5, y: 8.2, width: 21, height: 19.2, rx: 8.5, tone: "body" },
      { kind: "circle", cx: 11.8, cy: 16.2, r: 4.2, tone: "screen" },
      { kind: "circle", cx: 20.2, cy: 16.2, r: 4.2, tone: "screen" },
      { kind: "circle", cx: 11.8, cy: 16.2, r: 2, tone: "eye" },
      { kind: "circle", cx: 20.2, cy: 16.2, r: 2, tone: "eye" },
      { kind: "path", d: "M14.4 20.2H17.6L16 23Z", tone: "accent" },
    ],
  },
  {
    id: "bot-cube",
    label: "Retro CRT",
    defaultColor: "teal",
    shapes: [
      { kind: "path", d: "M12 8.5L9.2 4.2", tone: "shade", strokeOnly: true, strokeWidth: 2 },
      { kind: "path", d: "M20 8.5L22.8 4.2", tone: "shade", strokeOnly: true, strokeWidth: 2 },
      { kind: "circle", cx: 9, cy: 4, r: 1.6, tone: "accent" },
      { kind: "circle", cx: 23, cy: 4, r: 1.6, tone: "accent" },
      { kind: "rect", x: 5, y: 8.2, width: 22, height: 19, rx: 3.5, tone: "body" },
      { kind: "rect", x: 8, y: 11.2, width: 16, height: 11, rx: 2, tone: "screen" },
      { kind: "rect", x: 11, y: 14.5, width: 3, height: 3, rx: 0.6, tone: "eye" },
      { kind: "rect", x: 18, y: 14.5, width: 3, height: 3, rx: 0.6, tone: "eye" },
      { kind: "rect", x: 12.5, y: 19.3, width: 7, height: 1.5, rx: 0.7, tone: "accent" },
      { kind: "circle", cx: 21.8, cy: 24.8, r: 1.1, tone: "accent" },
    ],
  },
  {
    id: "bot-bear",
    label: "Kuma Bot",
    defaultColor: "orange",
    shapes: [
      { kind: "circle", cx: 8.5, cy: 9.2, r: 4, tone: "body" },
      { kind: "circle", cx: 23.5, cy: 9.2, r: 4, tone: "body" },
      { kind: "circle", cx: 8.5, cy: 9.2, r: 1.8, tone: "accent" },
      { kind: "circle", cx: 23.5, cy: 9.2, r: 1.8, tone: "accent" },
      { kind: "rect", x: 5.5, y: 9.5, width: 21, height: 18, rx: 8.5, tone: "body" },
      { kind: "rect", x: 8.8, y: 13.5, width: 14.4, height: 9.5, rx: 4.5, tone: "screen" },
      { kind: "circle", cx: 12.8, cy: 17.2, r: 1.8, tone: "eye" },
      { kind: "circle", cx: 19.2, cy: 17.2, r: 1.8, tone: "eye" },
      { kind: "rect", x: 14.4, y: 19.4, width: 3.2, height: 2, rx: 1, tone: "accent" },
    ],
  },
  {
    id: "bot-crown",
    label: "King Bot",
    defaultColor: "yellow",
    shapes: [
      {
        kind: "path",
        d: "M8 10.5L9.5 4.2L13.5 7.8L16 3.5L18.5 7.8L22.5 4.2L24 10.5Z",
        tone: "accent",
      },
      { kind: "rect", x: 5.5, y: 10, width: 21, height: 17.5, rx: 6, tone: "body" },
      { kind: "rect", x: 8.5, y: 13.8, width: 15, height: 8.8, rx: 3.8, tone: "screen" },
      { kind: "rect", x: 11.2, y: 16.6, width: 3.4, height: 3.2, rx: 1.6, tone: "eye" },
      { kind: "rect", x: 17.4, y: 16.6, width: 3.4, height: 3.2, rx: 1.6, tone: "eye" },
    ],
  },
  {
    id: "bot-ninja",
    label: "Stealth Bot",
    defaultColor: "rose",
    shapes: [
      { kind: "path", d: "M24.5 11.5L29.5 9.2L28.5 13L25 14Z", tone: "accent" },
      { kind: "path", d: "M24.5 13.8L29.5 15.2L28 18L24.5 15.5Z", tone: "shade" },
      { kind: "rect", x: 5.5, y: 7.5, width: 20, height: 19.5, rx: 8, tone: "body" },
      { kind: "rect", x: 5.5, y: 11.2, width: 20, height: 2.4, rx: 1, tone: "accent" },
      { kind: "rect", x: 8, y: 14.2, width: 15, height: 6.4, rx: 3.2, tone: "screen" },
      { kind: "path", d: "M10.4 16.4L14.2 17.4L10.4 18.4Z", tone: "eye" },
      { kind: "path", d: "M20.6 16.4L16.8 17.4L20.6 18.4Z", tone: "eye" },
    ],
  },
  {
    id: "bot-alien",
    label: "UFO Buddy",
    defaultColor: "lime",
    shapes: [
      { kind: "path", d: "M11.2 9.5L8.2 4.5", tone: "body", strokeOnly: true, strokeWidth: 2 },
      { kind: "path", d: "M20.8 9.5L23.8 4.5", tone: "body", strokeOnly: true, strokeWidth: 2 },
      { kind: "circle", cx: 8, cy: 4.3, r: 2, tone: "accent" },
      { kind: "circle", cx: 24, cy: 4.3, r: 2, tone: "accent" },
      {
        kind: "path",
        d: "M4.5 16.5C4.5 11.2 9.6 8.5 16 8.5C22.4 8.5 27.5 11.2 27.5 16.5C27.5 22.2 22.4 26.8 16 26.8C9.6 26.8 4.5 22.2 4.5 16.5Z",
        tone: "body",
      },
      { kind: "rect", x: 8.2, y: 13.4, width: 15.6, height: 8.6, rx: 4.3, tone: "screen" },
      { kind: "rect", x: 10.6, y: 15.2, width: 3.6, height: 5, rx: 1.8, tone: "eye" },
      { kind: "rect", x: 17.8, y: 15.2, width: 3.6, height: 5, rx: 1.8, tone: "eye" },
    ],
  },
  {
    id: "bot-horn",
    label: "Mecha V",
    defaultColor: "red",
    shapes: [
      { kind: "path", d: "M16 9.5L6.5 4.2L9.5 11.5Z", tone: "accent" },
      { kind: "path", d: "M16 9.5L25.5 4.2L22.5 11.5Z", tone: "accent" },
      { kind: "path", d: "M6.5 11.5L16 8.5L25.5 11.5L24 23.5L16 27.5L8 23.5Z", tone: "body" },
      { kind: "path", d: "M8.8 14.2H23.2L22 20H10Z", tone: "screen" },
      { kind: "path", d: "M10.5 16.2L14.8 17.2L14.2 18.6L10.8 18Z", tone: "eye" },
      { kind: "path", d: "M21.5 16.2L17.2 17.2L17.8 18.6L21.2 18Z", tone: "eye" },
      { kind: "rect", x: 13.5, y: 22.2, width: 5, height: 2.2, rx: 1, tone: "shade" },
    ],
  },
  {
    id: "bot-ghost",
    label: "Holo Spirit",
    defaultColor: "fuchsia",
    shapes: [
      {
        kind: "path",
        d: "M6.5 15.5C6.5 9.7 10.7 5.5 16 5.5C21.3 5.5 25.5 9.7 25.5 15.5V26.2L22.2 23.8L19.1 26.2L16 23.8L12.9 26.2L9.8 23.8L6.5 26.2Z",
        tone: "body",
      },
      { kind: "rect", x: 9.2, y: 11.5, width: 13.6, height: 8.2, rx: 4.1, tone: "screen" },
      { kind: "rect", x: 11.8, y: 13.5, width: 2.8, height: 4.2, rx: 1.4, tone: "eye" },
      { kind: "rect", x: 17.4, y: 13.5, width: 2.8, height: 4.2, rx: 1.4, tone: "eye" },
    ],
  },
  {
    id: "bot-pulse",
    label: "Wave Core",
    defaultColor: "purple",
    shapes: [
      { kind: "rect", x: 3.2, y: 12.2, width: 3.2, height: 8.6, rx: 1.6, tone: "accent" },
      { kind: "rect", x: 25.6, y: 12.2, width: 3.2, height: 8.6, rx: 1.6, tone: "accent" },
      { kind: "rect", x: 6, y: 7.5, width: 20, height: 18, rx: 7, tone: "body" },
      { kind: "rect", x: 8.8, y: 11, width: 14.4, height: 11, rx: 4, tone: "screen" },
      {
        kind: "path",
        d: "M10.8 16.5H13L14.5 13.5L16.2 19.5L18 14.5L19.2 16.5H21.2",
        tone: "eye",
        strokeOnly: true,
        strokeWidth: 1.9,
      },
    ],
  },
];

const BOT_CHARACTER_BY_ID = new Map(
  BOT_CHARACTERS.map((character) => [character.id, character] as const),
);

export function getBotCharacter(id: string): BotCharacterSpec | null {
  return BOT_CHARACTER_BY_ID.get(id) ?? null;
}

export function isBotCharacterId(id: string): boolean {
  return BOT_CHARACTER_BY_ID.has(id);
}
