import { K3_STORE_PRODUCT_ID, type DesktopRuntimeArch } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";

const decodeCatalog = Schema.decodeUnknownSync(
  Schema.Struct({
    Product: Schema.Struct({
      ProductId: Schema.Literal(K3_STORE_PRODUCT_ID),
      DisplaySkuAvailabilities: Schema.Array(
        Schema.Struct({
          Sku: Schema.Struct({
            Properties: Schema.Struct({
              Packages: Schema.optional(
                Schema.Array(Schema.Struct({ PackageFullName: Schema.String })),
              ),
            }),
          }),
        }),
      ),
    }),
  }),
);

function offeredStoreVersion(raw: unknown, installed: string, arch: DesktopRuntimeArch) {
  const { Product } = decodeCatalog(raw);
  if (!/^\d+\.\d+\.\d+(?:\.\d+)?$/.test(installed)) throw new Error("Invalid MSIX version");
  const compare = (left: string, right: string) => {
    const b = right.split(".");
    for (const [i, n] of left.split(".").entries()) {
      const delta = Number(n) - Number(b[i] ?? 0);
      if (delta !== 0) return delta;
    }
    return 0;
  };
  let latest: string | undefined;
  for (const { Sku } of Product.DisplaySkuAvailabilities) {
    for (const { PackageFullName } of Sku.Properties.Packages ?? []) {
      const match =
        /^kinocode\.jp\.K3Code_(\d+\.\d+\.\d+\.\d+)_(x64|arm64|neutral)__b1vat4ysc4k16$/i.exec(
          PackageFullName,
        );
      const version = match?.[1];
      if (!version || (match?.[2] !== arch && match?.[2] !== "neutral")) continue;
      if (!latest || compare(version, latest) > 0) latest = version;
    }
  }
  if (!latest) throw new Error("No matching MSIX package");
  if (compare(latest, installed) <= 0) return null;
  return latest.replace(/\.0$/, "");
}

export const checkStoreVersion = Effect.fn("MicrosoftStore.checkVersion")(function* (
  version: string,
  arch: DesktopRuntimeArch,
) {
  const locale = new Intl.Locale(Intl.DateTimeFormat().resolvedOptions().locale).maximize();
  const url = new URL(
    "https://displaycatalog.mp.microsoft.com/v7.0/products/" + K3_STORE_PRODUCT_ID,
  );
  url.searchParams.set("market", locale.region ?? "US");
  url.searchParams.set("languages", locale.language + "-" + (locale.region ?? "US") + ",en-US");
  return yield* HttpClient.get(url).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap((response) => response.json),
    Effect.flatMap((raw) =>
      Effect.try({
        try: () => offeredStoreVersion(raw, version, arch),
        catch: () => "invalid-store-catalog" as const,
      }),
    ),
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error", credentials: "omit" }),
    Effect.provide(FetchHttpClient.layer),
    Effect.timeout("12 seconds"),
    Effect.option,
  );
});

// Windows.Services.Store の StoreContext で、ストアが配っている自分の更新を確認なしで取り込む。
// 子プロセスはアプリのパッケージの身元を受け継ぐので、PowerShell からでもこのアプリの更新として扱われる。
// 取り込みが終わるとストアがアプリを閉じるため、最後の行は届かないことがある。
// 更新の一覧は System.__ComObject で届き、Count は常に 1、取り込みの引数にも渡せない。型付きの List に移して使う。
const STORE_INSTALL_SCRIPT = `
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Services.Store.StoreContext, Windows.Services.Store, ContentType = WindowsRuntime]
  $methods = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1
  }
  $op = $methods | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' } | Select-Object -First 1
  $progress = $methods | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperationWithProgress\`2' } | Select-Object -First 1
  $context = [Windows.Services.Store.StoreContext]::GetDefault()
  $task = $op.MakeGenericMethod([System.Collections.Generic.IReadOnlyList[Windows.Services.Store.StorePackageUpdate]]).Invoke($null, @($context.GetAppAndOptionalStorePackageUpdatesAsync()))
  $offered = $task.GetAwaiter().GetResult()
  $count = [System.Collections.Generic.IReadOnlyCollection[Windows.Services.Store.StorePackageUpdate]].GetProperty('Count').GetValue($offered)
  $item = [System.Collections.Generic.IReadOnlyList[Windows.Services.Store.StorePackageUpdate]].GetProperty('Item')
  $updates = New-Object 'System.Collections.Generic.List[Windows.Services.Store.StorePackageUpdate]'
  for ($i = 0; $i -lt $count; $i++) { $updates.Add($item.GetValue($offered, @($i))) }
  if ($updates.Count -eq 0) { [Console]::Out.WriteLine('none'); exit 0 }
  if (-not $context.CanSilentlyDownloadStorePackageUpdates) { [Console]::Out.WriteLine('blocked'); exit 0 }
  [Console]::Out.WriteLine('started')
  $task = $progress.MakeGenericMethod([Windows.Services.Store.StorePackageUpdateResult], [Windows.Services.Store.StorePackageUpdateStatus]).Invoke($null, @($context.TrySilentDownloadAndInstallStorePackageUpdatesAsync($updates)))
  $result = $task.GetAwaiter().GetResult()
  [Console]::Out.WriteLine('result:' + $result.OverallState)
} catch {
  [Console]::Out.WriteLine('failed')
  exit 1
}
`;

/**
 * none: ストアがまだこの端末に更新を配っていない。blocked: 確認なしの取り込みが許されていない。
 * started: 取り込みを始めた（終わればアプリは閉じられる）。failed: 取り込めなかった。
 */
export type StoreInstallOutcome = "none" | "blocked" | "started" | "failed";

export function parseStoreInstallOutput(stdout: string): StoreInstallOutcome {
  const lines = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const result = lines.find((line) => line.startsWith("result:"));
  if (result) {
    return /^result:(Completed|Downloading|Deploying|Pending)$/.test(result) ? "started" : "failed";
  }
  if (lines.includes("failed")) return "failed";
  if (lines.includes("started")) return "started";
  if (lines.includes("none")) return "none";
  if (lines.includes("blocked")) return "blocked";
  return "failed";
}

// 取り込みを待つあいだ止まるので、長めに待つ。終わらなければ失敗として扱い、ストアのページへ回す。
export const installStoreUpdates: Effect.Effect<
  StoreInstallOutcome,
  never,
  ChildProcessSpawner.ChildProcessSpawner
> = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const stdout = yield* spawner.string(
    ChildProcess.make(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-EncodedCommand",
        Buffer.from(STORE_INSTALL_SCRIPT, "utf16le").toString("base64"),
      ],
      { stdin: "ignore", stderr: "ignore" },
    ),
  );
  return parseStoreInstallOutput(stdout);
}).pipe(
  Effect.timeout("30 minutes"),
  Effect.orElseSucceed((): StoreInstallOutcome => "failed"),
  Effect.withSpan("MicrosoftStore.installUpdates"),
);
