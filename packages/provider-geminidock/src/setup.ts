import type { ServerProvider } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";

const Report = Schema.Struct({
  trusted: Schema.Boolean,
  gemini_running: Schema.Boolean,
  password_required: Schema.Boolean,
  connected_folders: Schema.Array(Schema.String),
  ok: Schema.Boolean,
});
const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(Report));

const nextStep = (report: typeof Report.Type): NonNullable<ServerProvider["geminiDockSetup"]> => {
  if (report.password_required) return "locked";
  if (!report.trusted) return "accessibility";
  if (!report.ok) return "error";
  // GeminiDock can start Gemini itself for previously connected projects.
  if (report.connected_folders.length > 0) return "ready";
  return report.gemini_running ? "folder" : "open";
};

// The helper also reports the signed-in account, which must not leave the host.
export const setupReport = (stdout: string) =>
  decode(stdout).pipe(
    Effect.map((report) => ({ step: nextStep(report), folders: report.connected_folders })),
  );
