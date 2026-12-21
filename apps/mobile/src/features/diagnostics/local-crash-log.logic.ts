import type { StartupCrashRecord } from "./crash-log-model";

export const LOCAL_CRASH_MAX_RECORDS = 10;
export const LOCAL_CRASH_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_FRAMES = 20;

export type LocalCrashSource = "render" | "fatal" | "unhandled";

export type ErrorUtilsLike = {
  getGlobalHandler?: () => ((error: unknown, isFatal?: boolean) => void) | undefined;
  setGlobalHandler?: (handler: (error: unknown, isFatal?: boolean) => void) => void;
};

export type FatalErrorListener = (details: string) => void;

function compactFrame(line: string): string {
  const trimmed = line.trim();
  const match = /^at (.+?) \((.*)\)$/.exec(trimmed);
  if (!match) return trimmed.startsWith("at ") ? trimmed.slice("at ".length) : trimmed;
  const [, name = "", location = ""] = match;
  const file = location.slice(location.lastIndexOf("/") + 1);
  return location === "<anonymous>" ? name : `${name} (${file})`;
}

export function formatLocalCrashRecord(
  error: unknown,
  options: {
    readonly source: LocalCrashSource;
    readonly componentStack?: string;
    readonly now?: number;
  },
): StartupCrashRecord {
  const timestamp = options.now ?? Date.now();
  let description: string;
  let stack = "";
  try {
    if (error instanceof Error) {
      const name = error.name?.trim();
      const message = error.message?.trim();
      description = name && message ? `${name}: ${message}` : message || name || "Error";
      stack = typeof error.stack === "string" ? error.stack : "";
    } else {
      description = String(error);
    }
  } catch {
    description = "Unknown error";
  }

  const frames = stack
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("at "))
    .slice(0, MAX_FRAMES)
    .map(compactFrame);

  const parts = [`[${options.source}] ${description}`];
  if (stack.trim().length > 0 && stack.trim() !== description) {
    parts.push(stack.trim());
  }
  if (options.componentStack && options.componentStack.trim().length > 0) {
    parts.push(`Component stack:\n${options.componentStack.trim()}`);
  }

  return {
    timestamp,
    description,
    frames,
    detail: parts.join("\n"),
  };
}

export function normalizeLocalCrashRecords(
  raw: unknown,
  now = Date.now(),
): ReadonlyArray<StartupCrashRecord> {
  if (!Array.isArray(raw)) return [];
  const cutoff = now - LOCAL_CRASH_RETENTION_MS;
  const records: StartupCrashRecord[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const candidate = item as Record<string, unknown>;
    const timestamp = candidate.timestamp;
    const description = candidate.description;
    const detail = candidate.detail;
    const frames = candidate.frames;
    if (
      typeof timestamp !== "number" ||
      !Number.isFinite(timestamp) ||
      timestamp < cutoff ||
      typeof description !== "string" ||
      typeof detail !== "string" ||
      !Array.isArray(frames) ||
      !frames.every((frame) => typeof frame === "string")
    ) {
      continue;
    }
    records.push({ timestamp, description, frames, detail });
  }
  return records
    .sort((left, right) => right.timestamp - left.timestamp)
    .slice(0, LOCAL_CRASH_MAX_RECORDS);
}

export function parseNdjsonCrashRecords(
  text: string,
  now = Date.now(),
): ReadonlyArray<StartupCrashRecord> {
  if (!text.trim()) return [];
  const parsed: unknown[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      parsed.push(JSON.parse(trimmed));
    } catch {
      // Skip corrupted lines without discarding valid records.
    }
  }
  return normalizeLocalCrashRecords(parsed, now);
}

export function mergeCrashRecords(
  primary: ReadonlyArray<StartupCrashRecord>,
  secondary: ReadonlyArray<StartupCrashRecord>,
): ReadonlyArray<StartupCrashRecord> {
  const seen = new Set<string>();
  const merged: StartupCrashRecord[] = [];
  for (const record of [...primary, ...secondary]) {
    const key = `${record.timestamp}:${record.description}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(record);
  }
  return merged.sort((left, right) => right.timestamp - left.timestamp);
}

export function attachGlobalFatalErrorGuard(options: {
  readonly errorUtils: ErrorUtilsLike;
  readonly isAndroidRelease: boolean;
  readonly recordCrash: (
    error: unknown,
    options: { readonly source: LocalCrashSource },
  ) => StartupCrashRecord;
  readonly onFatal: FatalErrorListener;
  readonly logWarning?: (detail: string) => void;
}): () => void {
  const { errorUtils, isAndroidRelease, recordCrash, onFatal } = options;
  if (!errorUtils.setGlobalHandler) return () => {};
  const previousHandler = errorUtils.getGlobalHandler?.();
  const logWarning =
    options.logWarning ?? ((detail: string) => console.warn("[fatal-error-guard]", detail));

  // In Android release APKs with expo-updates disabled, NativeExceptionsManager's
  // fatal throw hits DisabledUpdatesController (no-op) and ReactHostImpl.destroy(),
  // stranding the Activity on a blank white screen until force-closed.
  const wrappedHandler = (error: unknown, isFatal?: boolean) => {
    const record = recordCrash(error, { source: isFatal ? "fatal" : "unhandled" });
    if (isAndroidRelease && isFatal === true) {
      logWarning(record.detail);
      onFatal(record.detail);
      return;
    }
    previousHandler?.(error, isFatal);
  };

  errorUtils.setGlobalHandler(wrappedHandler);
  return () => {
    if (previousHandler) {
      errorUtils.setGlobalHandler?.(previousHandler);
    }
  };
}
