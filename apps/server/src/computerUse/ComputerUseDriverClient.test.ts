import { describe, expect, it } from "@effect/vitest";

import {
  CUA_DRIVER_MCP_ARGS,
  extractMcpToolCallResult,
  parseDoctorPermissions,
  summarizeDriverTools,
} from "./ComputerUseDriverClient.ts";

describe("ComputerUseDriverClient helpers", () => {
  it("extracts text and image blocks from MCP tool results", () => {
    const result = extractMcpToolCallResult({
      isError: false,
      content: [
        { type: "text", text: "window_id: 42" },
        { type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" },
        { type: "text", text: "[1] Button Save" },
      ],
    });
    expect(result).toEqual({
      text: "window_id: 42\n[1] Button Save",
      images: [{ data: "iVBORw0KGgo=", mimeType: "image/png" }],
      isError: false,
    });
  });

  it("falls back to structuredContent and preserves isError", () => {
    const result = extractMcpToolCallResult({
      isError: true,
      content: [],
      structuredContent: { error: "window not found" },
    });
    expect(result).toEqual({
      text: '{"error":"window not found"}',
      images: [],
      isError: true,
    });
  });

  it("parses doctor JSON probes into permission status and guidance", () => {
    const permissions = parseDoctorPermissions(
      JSON.stringify({
        ok: true,
        probes: [
          { label: "UI Automation", status: "ok", message: "CoCreateInstance succeeded" },
          {
            label: "interactive session",
            status: "warn",
            message: "No foreground window detected",
          },
          { label: "Screen Recording", status: "fail", message: "Grant Screen Recording access" },
        ],
      }),
    );
    expect(permissions).toEqual({
      accessibility: "granted",
      screenRecording: "denied",
      interactiveDesktop: "unknown",
      guidance: "No foreground window detected Grant Screen Recording access",
    });
    expect(parseDoctorPermissions("not-json")).toBeNull();
  });

  it("truncates long descriptions in tool summaries", () => {
    const longDesc = "a".repeat(200);
    const summaries = summarizeDriverTools([
      { name: "list_windows", description: "List windows", inputSchema: {} },
      { name: "run_steps", description: longDesc, inputSchema: {} },
    ]);
    expect(summaries[0]).toEqual({ name: "list_windows", description: "List windows" });
    expect(summaries[1]?.description.length).toBe(140);
    expect(summaries[1]?.description.endsWith("...")).toBe(true);
  });

  it("launches cua-driver mcp with existing-profile grant by default", () => {
    expect(CUA_DRIVER_MCP_ARGS).toEqual(["mcp", "--grant", "existing-profile"]);
  });
});
