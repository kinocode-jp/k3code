import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import { revision, sources } from "./vendor/geminidock.ts";

// The server may be a single executable. Only materialize on an explicit provider launch.
// Publish complete files via rename so simultaneous first turns never import partial Python.
export const prepareRuntime = Effect.fn("GeminiDock.prepareRuntime")(function* (
  fs: FileSystem.FileSystem,
  home: string,
) {
  const root = home + "/Library/Application Support/K3 Code/GeminiDock/" + revision;
  yield* fs.makeDirectory(root, { recursive: true, mode: 0o700 });
  for (const [name, source] of Object.entries(sources)) {
    const file = root + "/" + name;
    if ((yield* fs.readFileString(file).pipe(Effect.orElseSucceed(() => null))) === source)
      continue;
    yield* Effect.scoped(
      Effect.gen(function* () {
        const temp = yield* fs.makeTempFileScoped({ directory: root });
        yield* fs.writeFileString(temp, source);
        yield* fs.chmod(temp, name === "gemini-app-run" ? 0o700 : 0o600);
        yield* fs.rename(temp, file);
      }),
    );
  }
  return root;
});
