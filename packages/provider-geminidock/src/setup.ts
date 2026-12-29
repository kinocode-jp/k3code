import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";

const decode = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      trusted: Schema.Boolean,
      gemini_running: Schema.Boolean,
      password_required: Schema.Boolean,
      connected_folders: Schema.Array(Schema.String),
      ok: Schema.Boolean,
    }),
  ),
);

// Only return the next step. The helper also reports account and folder names.
export const setupStep = (stdout: string) =>
  decode(stdout).pipe(
    Effect.map((report) => {
      if (report.password_required) return "locked";
      if (!report.trusted) return "accessibility";
      if (!report.ok) return "error";
      // GeminiDock can start Gemini itself for previously connected projects.
      if (report.connected_folders.length > 0) return "ready";
      return report.gemini_running ? "folder" : "open";
    }),
  );
