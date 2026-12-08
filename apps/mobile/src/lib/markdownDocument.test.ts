import { describe, expect, it } from "vite-plus/test";
import { ENRICHED_INLINE_FILE_LINK_REGEX } from "./enrichedLinkPresentation";
import { markdownForNativeRendering } from "./markdownDocument";
import { resolveMarkdownFileIcon } from "./markdownLinks";

const BOM = "\uFEFF";
const render = (markdown: string) =>
  markdownForNativeRendering(markdown, ENRICHED_INLINE_FILE_LINK_REGEX);

describe("bare URLs in mobile markdown", () => {
  it.each([
    [
      "参考链接：https://github.com/pingdotgg/t3code",
      "参考链接：<https://github.com/pingdotgg/t3code>",
    ],
    ["確認してください：https://example.com/a", "確認してください：<https://example.com/a>"],
    ["（https://github.com/pingdotgg/t3code）", "（<https://github.com/pingdotgg/t3code>）"],
    ["「https://example.com」を確認", "「<https://example.com>」を確認"],
    [
      "详见 https://github.com/pingdotgg/t3code，这里有说明",
      "详见 <https://github.com/pingdotgg/t3code>，这里有说明",
    ],
    ["こちらhttps://example.com/a?b=1。", "こちら<https://example.com/a?b=1>。"],
    [
      "**https://example.com**，和 https://a.com，https://b.com",
      "**https://example.com**，和 <https://a.com>，<https://b.com>",
    ],
    [
      "| 链接 |\n| - |\n| 见：https://example.com |",
      "| 链接 |\n| - |\n| 见：<https://example.com> |",
    ],
    ["ローカル：http://localhost:5733/test", "ローカル：<http://localhost:5733/test>"],
    [`${BOM}確認：https://example.com/a`, `${BOM}確認：<https://example.com/a>`],
  ])("are wrapped for the native renderer: %s", (markdown, expected) => {
    expect(render(markdown)).toBe(expected);
  });

  it.each([
    "Control: see https://github.com/pingdotgg/t3code here",
    "中文 https://example.com 中文",
    "日本語 https://example.com 日本語",
    "参考：<https://example.com>",
    "参考：[link](https://example.com)",
    "参考：`https://example.com`",
    "参考：www.example.com",
    "$参考：https://example.com$",
    "$$\n参考：https://example.com\n$$",
    "| 价格 |\n| - |\n| $参考：https://example.com$ |",
    "\\(\\text{参考：https://example.com } + x\\)",
    "\\[\\text{参考：https://example.com } + x\\]",
    "\\[\n\\text{参考：https://example.com } + x\n\\]",
  ])("are left alone when md4c already decides them: %s", (markdown) => {
    expect(render(markdown)).toBe(markdown);
  });
});

describe("mobile markdown link edge cases", () => {
  it("strips CR from HTML links, escapes pipes in table code links, and joins multiline code paths", () => {
    expect(render('<a href="https://example.com/a\r\nb">Open</a>')).toBe(
      "[Open](<https://example.com/ab>)",
    );
    expect(render("| File |\n| - |\n| `./a\\|b.ts` |")).toBe(
      "| File |\n| - |\n| [./a\\|b.ts](<./a\\|b.ts>) |",
    );
    expect(render("Open `/home/alice/my\nreport.pdf` now")).toBe(
      "Open [/home/alice/my report.pdf](</home/alice/my report.pdf>) now",
    );
    expect(render("確認 /tmp/report.txt。")).toBe("確認 [/tmp/report.txt](</tmp/report.txt>)。");
    expect(resolveMarkdownFileIcon("foo.constructor")).toBe("default");
  });
});
