import { describe, expect, it } from "vite-plus/test";
import { composerOptionInitial } from "./composerOptionInitial";

describe("composerOptionInitial", () => {
  it.each([
    ["最小", "minimal", "Min"],
    ["最大", "max", "Max"],
    ["Minimal", undefined, "Min"],
    ["Max", undefined, "Max"],
    ["ミディアム", "medium", "M"],
    ["低", "low", "L"],
    ["高", "high", "H"],
    ["Extra High", "xhigh", "X"],
    ["Standard", undefined, "S"],
    ["Fast", undefined, "F"],
    ["Ultrafast", undefined, "U"],
  ] as const)("選択値 %s の略称を表示する", (label, value, expected) => {
    expect(composerOptionInitial(label, value)).toBe(expected);
  });
});
