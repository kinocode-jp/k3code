import { describe, expect, it, vi } from "vite-plus/test";

import {
  attachGlobalFatalErrorGuard,
  formatLocalCrashRecord,
  mergeCrashRecords,
  normalizeLocalCrashRecords,
  parseNdjsonCrashRecords,
} from "./local-crash-log.logic";

describe("local-crash-log", () => {
  it("formats error frames and component stack", () => {
    const error = new TypeError("Cannot read property 'foo' of undefined");
    error.stack =
      "TypeError: Cannot read property 'foo' of undefined\n    at handleSend (file:///app/ThreadComposer.tsx:820:10)\n    at <anonymous>";
    const record = formatLocalCrashRecord(error, {
      source: "fatal",
      componentStack: "\n    in ThreadComposer",
      now: 1_700_000_000_000,
    });
    expect(record.description).toBe("TypeError: Cannot read property 'foo' of undefined");
    expect(record.frames).toEqual(["handleSend (ThreadComposer.tsx:820:10)", "<anonymous>"]);
    expect(record.detail).toContain("[fatal]");
    expect(record.detail).toContain("Component stack:");
  });

  it("drops expired and malformed records and keeps newest first", () => {
    const now = 1_700_000_000_000;
    const records = normalizeLocalCrashRecords(
      [
        { timestamp: now - 8 * 24 * 60 * 60 * 1000, description: "old", frames: [], detail: "old" },
        { timestamp: now - 1000, description: "first", frames: [], detail: "first" },
        { timestamp: now, description: "newest", frames: ["a"], detail: "newest" },
        { timestamp: "bad", description: "bad", frames: [], detail: "bad" },
      ],
      now,
    );
    expect(records.map((entry) => entry.description)).toEqual(["newest", "first"]);
  });

  it("intercepts Android release fatal errors instead of invoking the native crash handler", () => {
    const previous = vi.fn();
    let currentHandler: ((error: unknown, isFatal?: boolean) => void) | undefined = previous;
    const errorUtils = {
      getGlobalHandler: () => currentHandler,
      setGlobalHandler: (next: (error: unknown, isFatal?: boolean) => void) => {
        currentHandler = next;
      },
    };
    const onFatal = vi.fn();
    const logWarning = vi.fn();
    const recordCrash = vi.fn(
      (error: unknown, options: { readonly source: "fatal" | "unhandled" | "render" }) =>
        formatLocalCrashRecord(error, { ...options, now: 1_700_000_000_000 }),
    );

    const restore = attachGlobalFatalErrorGuard({
      errorUtils,
      isAndroidRelease: true,
      recordCrash,
      onFatal,
      logWarning,
    });

    currentHandler?.(new Error("boom"), true);
    expect(recordCrash).toHaveBeenCalledWith(expect.any(Error), { source: "fatal" });
    expect(onFatal).toHaveBeenCalledTimes(1);
    expect(logWarning).toHaveBeenCalledTimes(1);
    expect(previous).not.toHaveBeenCalled();

    currentHandler?.(new Error("soft"), false);
    expect(previous).toHaveBeenCalledWith(expect.any(Error), false);

    restore();
    expect(currentHandler).toBe(previous);
  });

  it("merges and deduplicates records in reverse chronological order", () => {
    const merged = mergeCrashRecords(
      [{ timestamp: 100, description: "a", frames: [], detail: "a" }],
      [
        { timestamp: 100, description: "a", frames: [], detail: "a" },
        { timestamp: 200, description: "b", frames: [], detail: "b" },
      ],
    );
    expect(merged.map((entry) => entry.description)).toEqual(["b", "a"]);
  });

  it("parses valid NDJSON native crash lines and skips corrupted ones", () => {
    const now = 1_700_000_000_000;
    const text = [
      JSON.stringify({
        timestamp: now - 500,
        description: "IllegalStateException: boom",
        frames: ["Foo.bar (Foo.kt:10)"],
        detail: "[native-host] IllegalStateException: boom",
      }),
      "{corrupted json",
      JSON.stringify({
        timestamp: now,
        description: "RuntimeException: newer",
        frames: [],
        detail: "[native-host] RuntimeException: newer",
      }),
    ].join("\n");
    const parsed = parseNdjsonCrashRecords(text, now);
    expect(parsed.map((entry) => entry.description)).toEqual([
      "RuntimeException: newer",
      "IllegalStateException: boom",
    ]);
  });
});
