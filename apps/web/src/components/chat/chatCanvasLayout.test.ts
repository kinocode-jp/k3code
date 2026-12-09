import { describe, expect, it } from "vite-plus/test";
import { resolveChatCanvasLayout, type ChatCanvasPreview } from "./chatCanvasLayout";

const preview: ChatCanvasPreview = {
  key: "browser:one",
  width: null,
  position: null,
  source: { width: 1600, height: 1000 },
};
const resolve = (width: number, player: ChatCanvasPreview | null = preview, height = 900) =>
  resolveChatCanvasLayout({ container: { width, height }, preview: player, composerHeight: 180 });
const expectClear = (result: ReturnType<typeof resolve>) => {
  const frame = result.frame!;
  const chat = result.chat;
  expect(frame.x + frame.width <= chat.left - 12 || frame.x >= chat.left + chat.width + 12).toBe(
    true,
  );
};

describe("chat canvas layout", () => {
  it.each([{ canvasWidth: 744, previewWidth: 240 }])(
    "keeps chat fixed with a $previewWidth preview in a compact $canvasWidth pixel canvas",
    ({ canvasWidth, previewWidth }) => {
      const original = resolve(canvasWidth, null).chat;
      for (const x of [12, canvasWidth / 2, canvasWidth - 252]) {
        const result = resolve(canvasWidth, {
          ...preview,
          width: previewWidth,
          position: { x, y: 200 },
          source: { width: 390, height: 844 },
        });
        expect(result.chat).toEqual(original);
        expect(result.overlapsChat).toBe(true);
      }
    },
  );

  it("reflows chat once the canvas has room for the minimum side-by-side layout", () => {
    const result = resolve(953, {
      ...preview,
      width: 240,
      position: { x: 701, y: 200 },
    });
    expect(result.chat).toMatchObject({ left: 48, width: 641 });
    expectClear(result);
    const at = (width: number, x: number) =>
      resolve(width, { ...preview, width: 240, position: { x, y: 200 } });
    expect(at(953, 12).chat).toEqual({ left: 264, width: 641, insetStart: 216, insetEnd: 0 });
    expectClear(at(953, 12));
    expect(at(953, 300).chat).toEqual({ left: 265, width: 640, insetStart: 217, insetEnd: 0 });
    expect(at(1600, 12).chat).toEqual(resolve(1600, null).chat);
  });
  it.each([900])("allows dragging across a %spx chat canvas", (width) => {
    const start = resolve(width, { ...preview, position: { x: width - 332, y: 200 } }).frame!;
    const moved = resolve(width, {
      ...preview,
      position: { x: start.x - 300, y: start.y },
    });
    expect(moved.frame).toEqual({ ...start, x: start.x - 300 });
    const returned = resolve(width, {
      ...preview,
      position: { x: start.x, y: start.y },
    });
    expect(returned.frame).toEqual(start);
  });
  it("stops leftward dragging before the player can push chat to the right", () => {
    const centered = resolve(1344, null).chat;
    for (const x of [1100, 800, 700, 600, 400, 12, -100]) {
      const result = resolve(1344, { ...preview, position: { x, y: 500 } });
      expect(result.frame!.x).toBeGreaterThanOrEqual(700);
      expect(result.chat.left).toBeLessThanOrEqual(centered.left);
      expect(result.chat.insetStart).toBe(0);
      expect(result.chat.width).toBeGreaterThanOrEqual(640);
      expectClear(result);
    }
    expect(resolve(1344, { ...preview, position: { x: 12, y: 500 } }).frame!.x).toBe(700);
  });
  it("keeps a dragged player above the composer when no readable lane fits beside it", () => {
    const result = resolve(1000, { ...preview, position: { x: 12, y: 700 } });
    expect(result.chat).toEqual(resolve(1000, null).chat);
    expect(result.frame!.x).toBe(12);
    expect(result.frame!.y + result.frame!.height).toBeLessThanOrEqual(708);
  });
  it("anchors an unpositioned preview at the top unless the details card is open", () => {
    const wide = resolve(1584, preview, 900);
    expect(wide.frame).toEqual({ x: 1584 - 12 - 320, y: 12, width: 320, height: 200 });
    expect(wide.overlapsChat).toBe(false);

    const narrow = resolve(800, preview, 900);
    expect(narrow.frame).toEqual({ x: 800 - 12 - 320, y: 12, width: 320, height: 200 });
    expect(narrow.overlapsChat).toBe(true);

    const withFindBar = resolveChatCanvasLayout({
      container: { width: 800, height: 900 },
      composerHeight: 180,
      findBar: { left: 508, right: 788, bottom: 48 },
      preview,
    });
    expect(withFindBar.frame).toEqual({ x: 800 - 12 - 320, y: 60, width: 320, height: 200 });

    const withDetailsCard = resolveChatCanvasLayout({
      container: { width: 1584, height: 988 },
      maxChatWidth: 736,
      composerHeight: 180,
      detailsCard: { left: 1260, right: 1572, bottom: 339 },
      preview,
    });
    expect(withDetailsCard.frame).toEqual({
      x: 1584 - 12 - 320,
      y: 988 - 12 - 200,
      width: 320,
      height: 200,
    });
    expect(withDetailsCard.overlapsDetailsCard).toBe(false);

    const withTallDetailsCard = resolveChatCanvasLayout({
      container: { width: 1024, height: 748 },
      maxChatWidth: 736,
      composerHeight: 180,
      detailsCard: { left: 732, right: 1012, bottom: 556 },
      preview: { ...preview, width: 256, source: { width: 256, height: 320 } },
    });
    expect(withTallDetailsCard.frame).toEqual({
      x: 1024 - 12 - 256,
      y: 748 - 12 - 320,
      width: 256,
      height: 320,
    });
    expect(withTallDetailsCard.overlapsDetailsCard).toBe(true);
  });
  it("floats over the chat without narrowing it when dragged left with the details card open", () => {
    const detailsCard = { left: 732, right: 1012, bottom: 556 };
    const baseline = resolveChatCanvasLayout({
      container: { width: 1024, height: 748 },
      maxChatWidth: 736,
      composerHeight: 130,
      detailsCard,
      preview: null,
    }).chat;
    const dragged = resolveChatCanvasLayout({
      container: { width: 1024, height: 748 },
      maxChatWidth: 736,
      composerHeight: 130,
      detailsCard,
      preview: {
        ...preview,
        width: 256,
        source: { width: 256, height: 320 },
        position: { x: 300, y: 200 },
        lastInteraction: "drag",
      },
    });
    expect(dragged.chat).toEqual(baseline);
    expect(dragged.overlapsChat).toBe(true);
    expect(dragged.frame).toEqual({ x: 300, y: 200, width: 256, height: 320 });
  });
});

describe("html preview lane", () => {
  const wide = (
    width: number,
    options: Partial<Parameters<typeof resolveChatCanvasLayout>[0]> = {},
    maxHtmlPreviewWidth = 1152,
  ) =>
    resolveChatCanvasLayout({
      container: { width, height: 900 },
      preview: null,
      maxChatWidth: 736,
      maxHtmlPreviewWidth,
      composerHeight: 180,
      ...options,
    });
  it("widens around a chat column that stays where it was", () => {
    const result = wide(1600);
    expect(result.chat).toEqual(wide(1600, {}, 736).chat);
    expect(result.htmlPreview).toEqual({ left: 224, width: 1152 });
    expect(wide(1200).htmlPreview).toEqual({ left: 48, width: 1104 });
    expect(wide(1600, {}, 1600).htmlPreview).toEqual({ left: 48, width: 1504 });
  });
  it("widens after a player on the left of chat", () => {
    const result = wide(1600, { preview: { ...preview, width: 240, position: { x: 12, y: 200 } } });
    const frame = result.frame!;
    expect(frame.x + frame.width).toBeLessThan(result.chat.left);
    expect(result.htmlPreview.width).toBeGreaterThan(result.chat.width);
    expect(result.htmlPreview.left).toBeGreaterThanOrEqual(frame.x + frame.width + 12);
  });
});

describe("workspace card beside chat", () => {
  const withCard = (width: number, player: ChatCanvasPreview | null = null, maxChatWidth = 736) =>
    resolveChatCanvasLayout({
      container: { width, height: 900 },
      maxChatWidth,
      composerHeight: 180,
      detailsCard: { left: width - 292, right: width - 12, bottom: 400 },
      preview: player,
    });
  it("keeps chat centered while the card fits beside it", () => {
    expect(withCard(1500).chat).toEqual({ left: 382, width: 736, insetStart: 0, insetEnd: 0 });
  });
  it("narrows chat only after it reaches the left padding", () => {
    expect(withCard(1108).chat).toMatchObject({ left: 48, width: 736 });
    expect(withCard(1028).chat).toEqual({ left: 48, width: 656, insetStart: 0, insetEnd: 276 });
    expect(withCard(1012).chat).toMatchObject({ left: 48, width: 640 });
  });
  it("keeps chat inside its lane beside a resized preview on the left", () => {
    const player = { ...preview, width: 240, position: { x: 12, y: 200 } };
    expect(withCard(1228, player).chat).toEqual({
      left: 264,
      width: 640,
      insetStart: 216,
      insetEnd: 276,
    });
  });
});
