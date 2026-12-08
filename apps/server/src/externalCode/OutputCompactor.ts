import { redactSensitiveOutput } from "./ExternalCodeSecurity.ts";

// Strips ANSI CSI/OSC escape sequences so compact logs stay clean and token-efficient.
const ANSI_ESCAPE_RE = /\u001b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\))/gu;

export type DetectedOutputFormat =
  | "vitest-jest"
  | "pytest"
  | "tsc"
  | "cargo"
  | "go-test"
  | "linter"
  | "generic";

export interface CompactCommandOutputInput {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly maxChars?: number | undefined;
}

export interface CompactCommandOutputResult {
  readonly format: DetectedOutputFormat;
  readonly text: string;
  readonly truncated: boolean;
  readonly originalChars: number;
  readonly compactedChars: number;
}

const stripAnsi = (value: string): string => value.replace(ANSI_ESCAPE_RE, "");

const detectFormat = (
  command: string,
  args: ReadonlyArray<string>,
  combined: string,
): DetectedOutputFormat => {
  const cmd = `${command} ${args.join(" ")}`.toLowerCase();
  if (cmd.includes("vitest") || cmd.includes("jest") || /\bTest Files\s+\d+/u.test(combined)) {
    return "vitest-jest";
  }
  if (cmd.includes("pytest") || /^={3,}.*(?:passed|failed|errors?).*={3,}$/mu.test(combined)) {
    return "pytest";
  }
  if (
    cmd.includes("tsc") ||
    cmd.includes("tsgo") ||
    cmd.includes("typecheck") ||
    /error TS\d+:/u.test(combined)
  ) {
    return "tsc";
  }
  if (cmd.includes("cargo") || /^test result: (?:ok|FAILED)\./mu.test(combined)) {
    return "cargo";
  }
  if (cmd.includes("go test") || /^--- (?:FAIL|PASS):/mu.test(combined)) {
    return "go-test";
  }
  if (
    cmd.includes("eslint") ||
    cmd.includes("oxlint") ||
    cmd.includes("ruff") ||
    cmd.includes("biome") ||
    cmd.includes("mypy")
  ) {
    return "linter";
  }
  return "generic";
};

const compactVitestJest = (lines: ReadonlyArray<string>): ReadonlyArray<string> => {
  const kept: Array<string> = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const trimmed = line.trim();
    if (
      /^(?:FAIL|×|✕|⎯|AssertionError|Error:|Expected|Received|Test Files|Tests\s+|Duration|Snapshots)/u.test(
        trimmed,
      ) ||
      /^\s*-\s+Expected|\s*\+\s+Received/u.test(line) ||
      /^\s*at\s+.*:\d+:\d+/u.test(line)
    ) {
      kept.push(line);
    }
  }
  return kept.length > 0 ? kept : lines.slice(-60);
};

const compactPytest = (lines: ReadonlyArray<string>): ReadonlyArray<string> => {
  const kept: Array<string> = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (
      /^(?:FAILED|ERROR|E\s{2,}|={3,}|_{3,}|short test summary info)/u.test(trimmed) ||
      /^[\w./\\-]+:\d+:\s+\w+Error/u.test(trimmed)
    ) {
      kept.push(line);
    }
  }
  return kept.length > 0 ? kept : lines.slice(-60);
};

const compactTsc = (lines: ReadonlyArray<string>): ReadonlyArray<string> => {
  const errorLines = lines.filter(
    (line) => /error TS\d+:/u.test(line) || /Found \d+ errors?/u.test(line),
  );
  if (errorLines.length > 0) return errorLines;
  return lines.slice(-40);
};

const compactCargo = (lines: ReadonlyArray<string>): ReadonlyArray<string> => {
  const kept: Array<string> = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const trimmed = line.trim();
    if (
      /^(?:error(?:\[E\d+\])?:|warning:|-->|test .* FAILED|test result:|failures:|thread '.*' panicked)/u.test(
        trimmed,
      )
    ) {
      kept.push(line);
    }
  }
  return kept.length > 0 ? kept : lines.slice(-60);
};

const compactGoTest = (lines: ReadonlyArray<string>): ReadonlyArray<string> => {
  const kept = lines.filter((line) =>
    /^(?:--- FAIL:|FAIL\t|ok\s+\t|\s+[\w./\\-]+\.go:\d+:|# )/u.test(line),
  );
  return kept.length > 0 ? kept : lines.slice(-60);
};

const compactLinter = (lines: ReadonlyArray<string>): ReadonlyArray<string> => {
  const kept = lines.filter((line) => {
    const trimmed = line.trim();
    return (
      trimmed.length > 0 &&
      (/\b(?:error|warning|✖|Found \d+)\b/iu.test(trimmed) || /^[\w./\\-]+:\d+:\d+/u.test(trimmed))
    );
  });
  return kept.length > 0 ? kept : lines.slice(-60);
};

const compactGeneric = (lines: ReadonlyArray<string>): ReadonlyArray<string> => {
  if (lines.length <= 80) return lines;
  const important = lines.filter((line) =>
    /\b(?:error|fail|failed|exception|traceback|panic|fatal)\b/iu.test(line),
  );
  if (important.length > 0 && important.length <= 80) {
    return [...important, "--- (tail) ---", ...lines.slice(-20)];
  }
  return [
    ...lines.slice(0, 25),
    `... (${lines.length - 65} lines omitted) ...`,
    ...lines.slice(-40),
  ];
};

export function compactCommandOutput(input: CompactCommandOutputInput): CompactCommandOutputResult {
  const maxChars = Math.max(512, input.maxChars ?? 8_000);
  const rawCombined = [input.stdout, input.stderr].filter((s) => s.length > 0).join("\n");
  const cleanCombined = redactSensitiveOutput(stripAnsi(rawCombined)).trim();
  const originalChars = cleanCombined.length;

  if (cleanCombined.length === 0) {
    const fallback = input.timedOut
      ? "Command timed out with no output."
      : input.exitCode === 0
        ? "Command succeeded with no output."
        : `Command exited with code ${input.exitCode ?? "unknown"} and no output.`;
    return {
      format: "generic",
      text: fallback,
      truncated: false,
      originalChars: 0,
      compactedChars: fallback.length,
    };
  }

  const format = detectFormat(input.command, input.args, cleanCombined);
  const lines = cleanCombined.split(/\r?\n/u);

  let selected: ReadonlyArray<string>;
  if (
    input.exitCode === 0 &&
    !input.timedOut &&
    cleanCombined.length <= maxChars &&
    lines.length <= 40
  ) {
    selected = lines;
  } else {
    switch (format) {
      case "vitest-jest":
        selected = compactVitestJest(lines);
        break;
      case "pytest":
        selected = compactPytest(lines);
        break;
      case "tsc":
        selected = compactTsc(lines);
        break;
      case "cargo":
        selected = compactCargo(lines);
        break;
      case "go-test":
        selected = compactGoTest(lines);
        break;
      case "linter":
        selected = compactLinter(lines);
        break;
      default:
        selected = compactGeneric(lines);
        break;
    }
  }

  let text = selected.join("\n").trim();
  let truncated = text.length < cleanCombined.length;
  if (text.length > maxChars) {
    const headLen = Math.floor(maxChars * 0.4);
    const tailLen = maxChars - headLen - 40;
    text = `${text.slice(0, headLen)}\n... (truncated ${text.length - maxChars} chars) ...\n${text.slice(-tailLen)}`;
    truncated = true;
  }

  return {
    format,
    text,
    truncated,
    originalChars,
    compactedChars: text.length,
  };
}
