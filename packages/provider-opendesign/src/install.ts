import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

export interface OpenDesignLaunch {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string>>;
}

export type OpenDesignLaunchEnv = FileSystem.FileSystem | Path.Path;

interface LaunchPaths {
  readonly command: string;
  readonly cli: string;
}

const DAEMON_CLI = ["prebundled", "daemon", "daemon-cli.mjs"] as const;

const executableCandidates = (input: {
  readonly executable: string;
  readonly platform: NodeJS.Platform;
  readonly join: (...segments: ReadonlyArray<string>) => string;
  readonly dirname: (path: string) => string;
}): ReadonlyArray<LaunchPaths> => {
  const { executable, join, dirname } = input;
  if (input.platform === "darwin" && executable.includes(".app/Contents/")) {
    const contents = executable.slice(
      0,
      executable.indexOf(".app/Contents/") + ".app/Contents".length,
    );
    return [{ command: executable, cli: join(contents, "Resources", "app", ...DAEMON_CLI) }];
  }
  return [
    { command: executable, cli: join(dirname(executable), "resources", "app", ...DAEMON_CLI) },
  ];
};

/** 指定された実行ファイルが Open Design 本体なら、隣の daemon-cli を起動先にする。 */
export const openDesignLaunchForExecutable = (input: {
  readonly executable: string;
  readonly platform: NodeJS.Platform;
  readonly join: (...segments: ReadonlyArray<string>) => string;
  readonly dirname: (path: string) => string;
}): ReadonlyArray<LaunchPaths> => executableCandidates(input);

export const openDesignLaunchCandidates = (input: {
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly join: (...segments: ReadonlyArray<string>) => string;
  readonly dirname: (path: string) => string;
}): ReadonlyArray<LaunchPaths> => {
  const { env, join } = input;
  const home = env.USERPROFILE ?? env.HOME ?? "";
  const explicit = env.OD_ELECTRON;
  const explicitLaunch: ReadonlyArray<LaunchPaths> =
    explicit === undefined
      ? []
      : executableCandidates({
          executable: explicit,
          platform: input.platform,
          join,
          dirname: input.dirname,
        }).map((candidate) => ({ command: candidate.command, cli: env.OD_CLI ?? candidate.cli }));
  // ホームが分からないときは相対パスを作らない（作業フォルダー内の実行ファイルを拾わない）。
  const roots =
    input.platform === "win32"
      ? [env.LOCALAPPDATA, env.ProgramFiles].flatMap((base) =>
          base === undefined
            ? []
            : [join(base, "Programs", "Open Design"), join(base, "Open Design")],
        )
      : input.platform === "darwin"
        ? [
            join("/Applications", "Open Design.app", "Contents"),
            ...(home === "" ? [] : [join(home, "Applications", "Open Design.app", "Contents")]),
          ]
        : [
            join("/opt", "Open Design"),
            ...(home === "" ? [] : [join(home, ".local", "share", "Open Design")]),
          ];
  return [
    ...explicitLaunch,
    ...roots.map((root) =>
      input.platform === "darwin"
        ? {
            command: join(root, "MacOS", "Open Design"),
            cli: join(root, "Resources", "app", ...DAEMON_CLI),
          }
        : {
            command: join(root, input.platform === "win32" ? "Open Design.exe" : "open-design"),
            cli: join(root, "resources", "app", ...DAEMON_CLI),
          },
    ),
  ];
};

/**
 * Open Design は `od` のコマンドを同梱しないため、インストール先から daemon-cli を直接起動する。
 * `od.cmd` 相当を手で用意しなくても CLI を解決できるようにする。
 */
export const resolveOpenDesignLaunch = Effect.fn("OpenDesign.resolveLaunch")(function* (input: {
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  /** 利用者が指定した実行ファイル。本体なら隣の daemon-cli を使い、そうでなければ何もしない。 */
  readonly executable?: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const has = (candidate: string) => fs.exists(candidate).pipe(Effect.orElseSucceed(() => false));
  const candidates =
    input.executable === undefined
      ? openDesignLaunchCandidates({ ...input, join: path.join, dirname: path.dirname })
      : openDesignLaunchForExecutable({
          executable: input.executable,
          platform: input.platform,
          join: path.join,
          dirname: path.dirname,
        });
  for (const candidate of candidates) {
    if (!(yield* has(candidate.command)) || !(yield* has(candidate.cli))) continue;
    // Open Design 本体は Electron なので、Node として daemon-cli を走らせる。
    return {
      command: candidate.command,
      args: [candidate.cli],
      env: { ELECTRON_RUN_AS_NODE: "1" },
    } satisfies OpenDesignLaunch;
  }
  return undefined;
});
