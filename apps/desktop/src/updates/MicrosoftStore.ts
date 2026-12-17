import { K3_STORE_PRODUCT_ID, type DesktopRuntimeArch } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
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
