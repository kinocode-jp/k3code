import { File, Paths } from "expo-file-system";
import { Platform } from "react-native";

import type { StartupCrashRecord } from "./crash-log-model";
import {
  attachGlobalFatalErrorGuard,
  formatLocalCrashRecord,
  LOCAL_CRASH_MAX_RECORDS,
  mergeCrashRecords,
  normalizeLocalCrashRecords,
  parseNdjsonCrashRecords,
  type ErrorUtilsLike,
  type FatalErrorListener,
  type LocalCrashSource,
} from "./local-crash-log.logic";

export { formatLocalCrashRecord, mergeCrashRecords, normalizeLocalCrashRecords };

const LOG_FILE_NAME = "k3-local-crash-log.json";
const NATIVE_LOG_FILE_NAME = "k3-native-crash-log.ndjson";

const fatalListeners = new Set<FatalErrorListener>();
let activeFatalDetails: string | null = null;
let guardInstalled = false;

function documentFile(name: string): File | null {
  try {
    return new File(Paths.document, name);
  } catch {
    return null;
  }
}

function readJsCrashRecords(now: number): ReadonlyArray<StartupCrashRecord> {
  const file = documentFile(LOG_FILE_NAME);
  if (!file) return [];
  try {
    const text = file.textSync();
    if (!text.trim()) return [];
    return normalizeLocalCrashRecords(JSON.parse(text), now);
  } catch {
    return [];
  }
}

function readNativeCrashRecords(now: number): ReadonlyArray<StartupCrashRecord> {
  const file = documentFile(NATIVE_LOG_FILE_NAME);
  if (!file) return [];
  try {
    return parseNdjsonCrashRecords(file.textSync(), now);
  } catch {
    return [];
  }
}

export function readLocalCrashRecords(now = Date.now()): ReadonlyArray<StartupCrashRecord> {
  return mergeCrashRecords(readJsCrashRecords(now), readNativeCrashRecords(now));
}

export function recordLocalCrash(
  error: unknown,
  options: {
    readonly source: LocalCrashSource;
    readonly componentStack?: string;
    readonly now?: number;
  },
): StartupCrashRecord {
  const record = formatLocalCrashRecord(error, options);
  const file = documentFile(LOG_FILE_NAME);
  if (!file) return record;
  try {
    const existing = readJsCrashRecords(record.timestamp);
    const next = [record, ...existing].slice(0, LOCAL_CRASH_MAX_RECORDS);
    file.writeSync(JSON.stringify(next));
  } catch {
    // Ignore storage failures so error reporting itself never throws.
  }
  return record;
}

export function getActiveFatalError(): string | null {
  return activeFatalDetails;
}

export function clearActiveFatalError(): void {
  activeFatalDetails = null;
}

export function subscribeFatalError(listener: FatalErrorListener): () => void {
  fatalListeners.add(listener);
  if (activeFatalDetails !== null) {
    listener(activeFatalDetails);
  }
  return () => {
    fatalListeners.delete(listener);
  };
}

function notifyFatalError(details: string): void {
  activeFatalDetails = details;
  for (const listener of fatalListeners) {
    try {
      listener(details);
    } catch {
      // Never recurse into the global error handler from a recovery listener.
    }
  }
}

export function installGlobalFatalErrorGuard(): () => void {
  const errorUtils = (globalThis as { ErrorUtils?: ErrorUtilsLike }).ErrorUtils;
  if (!errorUtils?.setGlobalHandler || guardInstalled) return () => {};
  guardInstalled = true;
  const restore = attachGlobalFatalErrorGuard({
    errorUtils,
    isAndroidRelease: Platform.OS === "android" && !__DEV__,
    recordCrash: recordLocalCrash,
    onFatal: notifyFatalError,
  });
  return () => {
    guardInstalled = false;
    restore();
  };
}
