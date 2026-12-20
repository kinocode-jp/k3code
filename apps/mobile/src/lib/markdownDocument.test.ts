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
      "**<https://example.com>**，和 <https://a.com>，<https://b.com>",
    ],
    [
      "| 链接 |\n| - |\n| 见：https://example.com |",
      "| 链接 |\n| - |\n| 见：<https://example.com> |",
    ],
    ["ローカル：http://localhost:5733/test", "ローカル：<http://localhost:5733/test>"],
    [`${BOM}確認：https://example.com/a`, `${BOM}確認：<https://example.com/a>`],
    [
      "Control: see https://github.com/pingdotgg/t3code here",
      "Control: see <https://github.com/pingdotgg/t3code> here",
    ],
    ["中文 https://example.com 中文", "中文 <https://example.com> 中文"],
    ["日本語 https://example.com 日本語", "日本語 <https://example.com> 日本語"],
  ])("are wrapped for the native renderer: %s", (markdown, expected) => {
    expect(render(markdown)).toBe(expected);
  });

  it.each([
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

describe("bare URLs", () => {
  it.each([
    [
      "参考链接：https://github.com/pingdotgg/t3code",
      "参考链接：<https://github.com/pingdotgg/t3code>",
    ],
    [
      "详见 https://github.com/pingdotgg/t3code，这里有说明",
      "详见 <https://github.com/pingdotgg/t3code>，这里有说明",
    ],
    [
      "Preview: https://demo--app.example.xyz/path.",
      "Preview: <https://demo--app.example.xyz/path>.",
    ],
    [
      "| Link | Status |\n| --- | --- |\n| https://demo--app.example.xyz|live|",
      "| Link | Status |\n| --- | --- |\n| <https://demo--app.example.xyz>|live|",
    ],
    ["Siehe https://de.example.org/wiki/Straße.", "Siehe <https://de.example.org/wiki/Straße>."],
    [
      "Log in at https://example.xyz/login?next=/repos/3 now",
      "Log in at <https://example.xyz/login?next=/repos/3> now",
    ],
    ["See **https://example.xyz/glob/*.ts**", "See **<https://example.xyz/glob/*.ts>**"],
    ["See https://example.xyz/price/$5 now", "See <https://example.xyz/price/$5> now"],
    ["参考链接：https://example.xyz/price/$5 。", "参考链接：<https://example.xyz/price/$5> 。"],
    [
      "Costs $5 to $10, see https://example.xyz/price/$5 now",
      "Costs $5 to $10, see <https://example.xyz/price/$5> now",
    ],
    [
      'Use URL="https://demo--app.example.xyz/path"',
      'Use URL="<https://demo--app.example.xyz/path>"',
    ],
  ])("are wrapped for the native renderer: %s", (markdown, expected) => {
    expect(render(markdown)).toBe(expected);
  });

  it.each([
    "参考：<https://example.com>",
    "[demo](https://demo--app.example.xyz) and `https://demo--app.example.xyz`",
    '<img src="https://example.xyz/a.png?a=',
    "Between $a$ and https://example.xyz/$b$",
  ])("are left alone in links, code, HTML attributes and math: %s", (markdown) => {
    expect(render(markdown)).toBe(markdown);
  });
});

describe("ruby annotations", () => {
  it("keep readings apart from their base text when the markup has no rp", () => {
    expect(render("お<ruby>茶<rt>ちゃ</rt></ruby>を<ruby>飲<rt>の</rt></ruby>みます")).toBe(
      "お茶 (ちゃ) を飲 (の) みます",
    );
  });
});

describe("ruby annotations inside emphasis", () => {
  it.each([
    ["**<ruby>茶<rt>ちゃ</rt></ruby>**を", "**茶 (ちゃ)​**を"],
    ["~~<ruby>茶<rt>ちゃ</rt></ruby>~~", "~~茶 (ちゃ)​~~"],
  ])("keep the closing delimiter able to close: %s", (markdown, expected) => {
    expect(render(markdown)).toBe(expected);
  });
});
