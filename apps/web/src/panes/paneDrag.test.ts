import { describe, expect, it } from "vite-plus/test";

import { resolvePaneDropPosition } from "./paneDrag";

describe("resolvePaneDropPosition", () => {
  const rect = { left: 100, top: 200, width: 400, height: 200 };

  it("classifies the 4 edge bands and center accurately", () => {
    expect(resolvePaneDropPosition({ x: 120, y: 300 }, rect)).toBe("left");
    expect(resolvePaneDropPosition({ x: 480, y: 300 }, rect)).toBe("right");
    expect(resolvePaneDropPosition({ x: 300, y: 210 }, rect)).toBe("top");
    expect(resolvePaneDropPosition({ x: 300, y: 390 }, rect)).toBe("bottom");
    expect(resolvePaneDropPosition({ x: 300, y: 300 }, rect)).toBe("center");
  });

  it("prefers the side bands while dragging along the top edge", () => {
    // ヘッダーの高さのまま横へ動かしても、左右の 4 分の 1 なら左右に置ける。
    expect(resolvePaneDropPosition({ x: 150, y: 205 }, rect)).toBe("left");
    expect(resolvePaneDropPosition({ x: 450, y: 205 }, rect)).toBe("right");
    expect(resolvePaneDropPosition({ x: 150, y: 395 }, rect)).toBe("left");
  });

  it("always targets center for empty panes", () => {
    expect(resolvePaneDropPosition({ x: 105, y: 205 }, rect, { isEmpty: true })).toBe("center");
  });
});
