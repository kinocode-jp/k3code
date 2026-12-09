// @effect-diagnostics nodeBuiltinImport:off - Builds a Chromium-shaped cookie
// table with the same native bindings the source reads.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Scope from "effect/Scope";
import { ChildProcessSpawner } from "effect/process";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import type { BrowserImportPathContext } from "./Sources.ts";
import {
  BROWSER_IMPORT_SOURCES,
  resolveCookieDatabase,
  isSourceInstalled,
  isSourceRunning,
  listSourceProfiles,
  sourcePathContext,
  t3CodePartitionHash,
} from "./Sources.ts";
import { symlinksSupported } from "@t3tools/shared/testing/symlinks";

const helium = BROWSER_IMPORT_SOURCES.find((source) => source.id === "helium")!;

const withSourceHome = Effect.fnUntraced(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const home = yield* fileSystem.makeTempDirectoryScoped({ prefix: "k3code-sources-" });
  const context = yield* sourcePathContext.pipe(
    Effect.provideService(HostProcess.Environment, { HOME: home }),
    Effect.provideService(HostProcess.Platform, "darwin"),
  );
  yield* fileSystem.makeDirectory(userDataDirectory(context), { recursive: true });
  return context;
});

const userDataDirectory = (context: BrowserImportPathContext) => {
  const root = helium.userDataDirectory(context);
  if (root === undefined) throw new Error("Helium has no macOS user-data directory");
  return root;
};

const run = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    FileSystem.FileSystem | Path.Path | Scope.Scope | ChildProcessSpawner.ChildProcessSpawner
  >,
) => effect.pipe(Effect.provide(NodeServices.layer));

const writeCookieDatabase = (file: string, count: number) =>
  Effect.sync(() => {
    const database = new NodeSqlite.DatabaseSync(file);
    database.exec("create table cookies (host_key text, name text)");
    const insert = database.prepare("insert into cookies (host_key, name) values (?, ?)");
    for (let index = 0; index < count; index += 1) insert.run("example.test", `c${index}`);
    database.close();
  });

const writeFirefoxCookieDatabase = (
  file: string,
  defaultContainerCount: number,
  containerCount: number,
) =>
  Effect.sync(() => {
    const database = new NodeSqlite.DatabaseSync(file);
    database.exec("create table moz_cookies (originAttributes text not null)");
    const insert = database.prepare("insert into moz_cookies (originAttributes) values (?)");
    for (let index = 0; index < defaultContainerCount; index += 1) insert.run("");
    for (let index = 0; index < containerCount; index += 1) insert.run("^userContextId=2");
    database.close();
  });

describe("isSourceInstalled", () => {
  it.effect.each([["chrome", "google-chrome", undefined]] as const)(
    "discovers Linux %s profiles in %s with config home %s",
    ([sourceId, directory, configHome]) =>
      run(
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const home = yield* fileSystem.makeTempDirectoryScoped({ prefix: "k3code-sources-xdg-" });
          const xdgConfigHome =
            configHome === "relocated" || configHome === "chrome-override"
              ? path.join(home, "config")
              : configHome;
          const chromeConfigHome =
            configHome === "chrome-override" ? path.join(home, "chrome-config") : undefined;
          const context = yield* sourcePathContext.pipe(
            Effect.provideService(HostProcess.Environment, {
              HOME: home,
              XDG_CONFIG_HOME: xdgConfigHome,
              CHROME_CONFIG_HOME: chromeConfigHome,
            }),
            Effect.provideService(HostProcess.Platform, "linux"),
          );
          const configRoot =
            chromeConfigHome ??
            (configHome === "relocated" ? path.join(home, "config") : path.join(home, ".config"));
          const source = BROWSER_IMPORT_SOURCES.find((source) => source.id === sourceId)!;
          const root = path.join(configRoot, directory);
          const database = path.join(root, "Default", "Network", "Cookies");
          assert.isFalse(yield* isSourceInstalled(source, context));
          yield* fileSystem.makeDirectory(path.dirname(database), { recursive: true });
          yield* writeCookieDatabase(database, 2);
          yield* fileSystem.writeFileString(
            path.join(root, "Local State"),
            '{"profile":{"info_cache":{"Default":{"name":"Fixture"}}}}',
          );

          assert.isTrue(yield* isSourceInstalled(source, context));
          assert.deepEqual(yield* listSourceProfiles(source, context), [
            { directory: "Default", name: "Fixture", cookieCount: 2 },
          ]);
          assert.equal(yield* resolveCookieDatabase(source, context, "Default"), database);
        }),
      ),
  );
});

const firefox = BROWSER_IMPORT_SOURCES.find((source) => source.id === "firefox")!;

describe("Firefox Snap profiles", () => {
  it.effect.skipIf(!symlinksSupported)(
    "finds Snap profiles with or without profiles.ini and checks their locks",
    () =>
      run(
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem;
          const home = yield* fileSystem.makeTempDirectoryScoped({
            prefix: "k3code-firefox-snap-",
          });
          const context = yield* sourcePathContext.pipe(
            Effect.provideService(HostProcess.Environment, { HOME: home }),
            Effect.provideService(HostProcess.Platform, "linux"),
          );
          const root = context.path.join(home, "snap", "firefox", "common", ".mozilla", "firefox");
          const directory = context.path.join(root, "abcd.default");
          yield* fileSystem.makeDirectory(directory, { recursive: true });
          yield* writeFirefoxCookieDatabase(`${directory}/cookies.sqlite`, 2, 1);
          yield* fileSystem.writeFileString(
            `${root}/profiles.ini`,
            "[Profile0]\nName=Personal\nIsRelative=1\nPath=abcd.default\n",
          );

          assert.isTrue(yield* isSourceInstalled(firefox, context));
          assert.deepEqual(yield* listSourceProfiles(firefox, context), [
            { directory, name: "Personal", cookieCount: 2 },
          ]);
          assert.equal(
            yield* resolveCookieDatabase(firefox, context, directory),
            context.path.join(directory, "cookies.sqlite"),
          );
          assert.isFalse(yield* isSourceRunning(firefox, context));
          yield* fileSystem.symlink("foreign-host:+4242", `${directory}/lock`);
          assert.isTrue(yield* isSourceRunning(firefox, context));
          yield* fileSystem.remove(`${directory}/lock`);
          assert.isFalse(yield* isSourceRunning(firefox, context));

          yield* fileSystem.remove(`${root}/profiles.ini`);
          assert.deepEqual(yield* listSourceProfiles(firefox, context), [
            { directory, name: "abcd.default", cookieCount: 2 },
          ]);
        }),
      ),
  );
});

describe("listSourceProfiles Firefox fallback", () => {
  it.effect("counts only importable cookies for declared and fallback profiles", () =>
    run(
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "k3code-firefox-counts-",
        });
        const context = yield* sourcePathContext.pipe(
          Effect.provideService(HostProcess.Environment, { HOME: home }),
          Effect.provideService(HostProcess.Platform, "darwin"),
        );
        const root = firefox.userDataDirectory(context)!;
        const declaredDirectory = path.join(root, "Profiles", "declared.default");
        yield* fileSystem.makeDirectory(declaredDirectory, { recursive: true });
        yield* writeFirefoxCookieDatabase(path.join(declaredDirectory, "cookies.sqlite"), 2, 3);
        yield* fileSystem.writeFileString(
          path.join(root, "profiles.ini"),
          ["[Profile0]", "Name=Declared", "IsRelative=1", "Path=Profiles/declared.default"].join(
            "\n",
          ),
        );

        assert.deepEqual(yield* listSourceProfiles(firefox, context), [
          {
            directory: path.join("Profiles", "declared.default"),
            name: "Declared",
            cookieCount: 2,
          },
        ]);

        yield* fileSystem.remove(path.join(root, "profiles.ini"));
        const fallbackDirectory = path.join(root, "Profiles", "fallback.default");
        yield* fileSystem.makeDirectory(fallbackDirectory, { recursive: true });
        yield* writeFirefoxCookieDatabase(path.join(fallbackDirectory, "cookies.sqlite"), 1, 4);

        assert.deepEqual(yield* listSourceProfiles(firefox, context), [
          {
            directory: path.join("Profiles", "declared.default"),
            name: "declared.default",
            cookieCount: 2,
          },
          {
            directory: path.join("Profiles", "fallback.default"),
            name: "fallback.default",
            cookieCount: 1,
          },
        ]);
      }),
    ),
  );
});

describe("Safari profiles", () => {
  const safari = BROWSER_IMPORT_SOURCES.find((source) => source.id === "safari")!;
  const workUuid = "C561D071-67AD-4537-866F-54F65FB8E8DD";
  const otherUuid = "2875EB19-B938-4E38-BE92-5AE97C256BDD";

  const fixture = Effect.fnUntraced(function* () {
    const context = yield* withSourceHome();
    const fileSystem = yield* FileSystem.FileSystem;
    const root = safari.userDataDirectory(context)!;
    const library = context.path.dirname(root);
    yield* fileSystem.makeDirectory(root, { recursive: true });
    yield* fileSystem.writeFileString(context.path.join(root, "Cookies.binarycookies"), "default");
    const store = (uuid: string) =>
      context.path.join(library, "WebKit", "WebsiteDataStore", uuid.toLowerCase(), "Cookies");
    for (const uuid of [workUuid, otherUuid]) {
      yield* fileSystem.makeDirectory(store(uuid), { recursive: true });
      yield* fileSystem.writeFileString(
        context.path.join(store(uuid), "Cookies.binarycookies"),
        uuid,
      );
    }
    yield* fileSystem.makeDirectory(context.path.join(library, "Safari"), { recursive: true });
    const metadata = context.path.join(library, "Safari", "SafariTabs.db");
    return { context, root, store, metadata };
  });

  it.effect("discovers named profiles and resolves only the selected profile's cookies", () =>
    run(
      Effect.gen(function* () {
        const { context, root, store, metadata } = yield* fixture();
        yield* Effect.sync(() => {
          const database = new NodeSqlite.DatabaseSync(metadata);
          try {
            database.exec(`CREATE TABLE bookmarks (
            title TEXT, external_uuid TEXT, parent INTEGER DEFAULT 0,
            type INTEGER DEFAULT 1, subtype INTEGER DEFAULT 2,
            deleted INTEGER DEFAULT 0, order_index INTEGER DEFAULT 0
          )`);
            const insert = database.prepare(
              "INSERT INTO bookmarks (title, external_uuid, deleted) VALUES (?, ?, ?)",
            );
            insert.run("", "DefaultProfile", 0);
            insert.run("Ping", workUuid, 0);
            insert.run("Deleted", otherUuid, 1);
            insert.run("Unsafe", "../../outside", 0);
            database.exec(
              "INSERT INTO bookmarks (title, external_uuid, subtype) VALUES ('Tab group', 'group', 1)",
            );
          } finally {
            database.close();
          }
        });
        const profiles = yield* listSourceProfiles(safari, context);
        assert.deepEqual(profiles, [
          { directory: ".", name: "Personal" },
          { directory: store(workUuid), name: "Ping" },
        ]);
        assert.strictEqual(
          yield* resolveCookieDatabase(safari, context, "."),
          context.path.join(root, "Cookies.binarycookies"),
        );
        const selected = yield* resolveCookieDatabase(safari, context, profiles[1]!.directory);
        assert.strictEqual(selected, context.path.join(store(workUuid), "Cookies.binarycookies"));
        const fileSystem = yield* FileSystem.FileSystem;
        assert.strictEqual(yield* fileSystem.readFileString(selected!), workUuid);
        yield* fileSystem.remove(selected!);
        assert.isUndefined(yield* resolveCookieDatabase(safari, context, profiles[1]!.directory));
        assert.deepEqual(yield* listSourceProfiles(safari, context), profiles);
      }),
    ),
  );
});

const t3code = BROWSER_IMPORT_SOURCES.find((source) => source.id === "t3code")!;

const t3CodeContext = Effect.fnUntraced(function* (platform: NodeJS.Platform = "win32") {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fileSystem.makeTempDirectoryScoped({ prefix: "k3code-t3code-" });
  const appData = path.join(home, "AppData", "Roaming");
  const makeContext = sourcePathContext.pipe(
    Effect.provideService(HostProcess.Environment, { HOME: home, APPDATA: appData }),
    Effect.provideService(HostProcess.Platform, platform),
  );
  return { home, appData, makeContext };
});

describe("T3 Code", () => {
  it.effect("uses only the release user data on Windows", () =>
    run(
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const { appData, makeContext } = yield* t3CodeContext();
        const release = NodePath.join(appData, "t3code-v2");

        assert.deepEqual([...t3code.platforms], ["win32"]);
        assert.equal(t3code.engine, "chromium");
        assert.equal(t3code.userDataDirectory(yield* makeContext), release);

        yield* fileSystem.makeDirectory(NodePath.join(appData, "t3code-dev"), { recursive: true });
        assert.equal(t3code.userDataDirectory(yield* makeContext), release);
      }),
    ),
  );

  it.effect("is not offered outside Windows", () =>
    run(
      Effect.gen(function* () {
        const { makeContext } = yield* t3CodeContext("darwin");
        const context = yield* makeContext;
        assert.isUndefined(context.t3CodeUserData);
        assert.isUndefined(t3code.userDataDirectory(context));
      }),
    ),
  );

  it.effect("names the default, shared and custom profiles from their partitions", () =>
    run(
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const { home, appData, makeContext } = yield* t3CodeContext();
        const environmentId = "environment-fixture";
        const userdata = NodePath.join(home, ".t3", "userdata");
        yield* fileSystem.makeDirectory(userdata, { recursive: true });
        yield* fileSystem.writeFileString(
          NodePath.join(userdata, "environment-id"),
          `${environmentId}
`,
        );
        yield* fileSystem.writeFileString(
          NodePath.join(userdata, "client-settings.json"),
          JSON.stringify({ browserProfiles: [{ id: "profile-work", name: "Work" }] }),
        );

        const partitions = NodePath.join(appData, "t3code-v2", "Partitions");
        const partition = (name: string) => NodePath.join(partitions, name);
        const defaultPartition = `t3code-preview-${t3CodePartitionHash(environmentId)}`;
        const sharedPartition = "t3code-preview-a4d26868017c0ccffe2e";
        const workPartition = `t3code-preview-profile-${t3CodePartitionHash(
          JSON.stringify([environmentId, "profile-work"]),
        )}`;
        const unknownPartition = "t3code-preview-profile-0123456789abcdef0123";
        yield* fileSystem.makeDirectory(NodePath.join(partition(defaultPartition), "Network"), {
          recursive: true,
        });
        yield* writeCookieDatabase(
          NodePath.join(partition(defaultPartition), "Network", "Cookies"),
          2,
        );
        // 古い形のパーティションは Network/ を持たない。
        yield* fileSystem.makeDirectory(partition(sharedPartition), { recursive: true });
        yield* writeCookieDatabase(NodePath.join(partition(sharedPartition), "Cookies"), 1);
        for (const name of [workPartition, unknownPartition]) {
          yield* fileSystem.makeDirectory(NodePath.join(partition(name), "Network"), {
            recursive: true,
          });
          yield* writeCookieDatabase(NodePath.join(partition(name), "Network", "Cookies"), 1);
        }
        yield* fileSystem.makeDirectory(partition("t3code-preview-nocookies"), { recursive: true });
        yield* fileSystem.makeDirectory(NodePath.join(partition("other-app"), "Network"), {
          recursive: true,
        });
        yield* writeCookieDatabase(NodePath.join(partition("other-app"), "Network", "Cookies"), 1);

        const context = yield* makeContext;
        const profiles = yield* listSourceProfiles(t3code, context);
        const expectedOthers = [
          {
            directory: NodePath.join("Partitions", sharedPartition),
            name: "Shared",
            cookieCount: 1,
          },
          {
            directory: NodePath.join("Partitions", unknownPartition),
            name: "Profile 01234567",
            cookieCount: 1,
          },
          { directory: NodePath.join("Partitions", workPartition), name: "Work", cookieCount: 1 },
        ].sort((left, right) => (left.directory < right.directory ? -1 : 1));
        assert.deepEqual(profiles, [
          {
            directory: NodePath.join("Partitions", defaultPartition),
            name: "Default profile",
            cookieCount: 2,
          },
          ...expectedOthers,
        ]);
        assert.equal(
          yield* resolveCookieDatabase(t3code, context, profiles[0]!.directory),
          NodePath.join(partition(defaultPartition), "Network", "Cookies"),
        );
        assert.isTrue(yield* isSourceInstalled(t3code, context));
      }),
    ),
  );

  it.effect("lists partitions without names when T3 Code's environment id is missing", () =>
    run(
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const { appData, makeContext } = yield* t3CodeContext();
        const name = `t3code-preview-${t3CodePartitionHash("environment-fixture")}`;
        const directory = NodePath.join(appData, "t3code-v2", "Partitions", name);
        yield* fileSystem.makeDirectory(NodePath.join(directory, "Network"), { recursive: true });
        yield* writeCookieDatabase(NodePath.join(directory, "Network", "Cookies"), 1);

        const [profile] = yield* listSourceProfiles(t3code, yield* makeContext);
        assert.equal(profile?.directory, NodePath.join("Partitions", name));
        assert.notEqual(profile?.name, "Default profile");
      }),
    ),
  );
});
