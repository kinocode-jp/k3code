import type { MFunctionType } from "gt-i18n/types";
import { describe, expect, it } from "vite-plus/test";

import {
  T3_MCP_TOOL_NAMES,
  resolveT3McpToolDefinition,
} from "@t3tools/shared/t3McpToolPresentation";
import { resolveT3McpToolPresentation } from "@t3tools/shared/t3McpToolPresentationCopy";

import { t3ToolSentence } from "./t3ToolSentences.ts";

// ツールの見出しと、訳を引く key がずれると、訳されない英語の文がそのまま画面に出る。
describe("T3 のツールの文と表示名", () => {
  it("スレッドのツールは、作業ログの文と表示名の訳が見つかる", () => {
    const threadTools = [...T3_MCP_TOOL_NAMES].filter(
      (tool) => tool === "create_threads" || tool.startsWith("t3_thread_"),
    );
    expect(threadTools.length).toBeGreaterThan(0);
    const translated = (() => "訳あり") as unknown as MFunctionType;
    for (const tool of threadTools) {
      const definition = resolveT3McpToolDefinition(tool);
      expect(definition, tool).not.toBeNull();
      expect(t3ToolSentence(definition!.labels), tool).toBeDefined();
      const presentation = resolveT3McpToolPresentation(tool, undefined, translated);
      expect(presentation?.displayName, tool).toBe("訳あり");
    }
  });

  it("表示名に旧名の T3 が残っていない", () => {
    for (const tool of T3_MCP_TOOL_NAMES) {
      expect(resolveT3McpToolDefinition(tool)?.displayName, tool).not.toMatch(/\bT3\b/);
    }
  });
});
