import { blobRelayAssetStore, makeRelayAssetCache } from "@t3tools/client-runtime/k3relay";
import type { ConnectionTransport } from "@t3tools/client-runtime/connection";
import { GUEST_RELAY_AUTHORIZATION_SCHEME, GuestRelayRedeemResponse } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { createContext } from "react";

/**
 * ゲストのページの通信。ふだんはページと同じオリジンの相対 URL（T3 Connect のトンネル）を
 * 使う。K3 Relay のリンクでは、同じ道を E2E の mux の上で通し、画像やファイルは `blob:` の
 * URL にして渡す。ページの部品は、この差を知らない。
 */
export interface GuestTransport {
  readonly fetch: (path: string, init?: RequestInit) => Promise<Response>;
  /** サーバーから送られる出来事を受ける。`onError` は、もうつなぎ直さないとき `closed` が真。 */
  readonly openEvents: (
    path: string,
    handlers: {
      readonly onMessage: (data: string) => void;
      readonly onError: (closed: boolean) => void;
    },
  ) => { readonly close: () => void };
  /** 画像の URL。K3 Relay では、読み込みが済むまで undefined で、済んだら知らせる。 */
  readonly assetUrl: (path: string) => string | undefined;
  readonly subscribeAssets: (listener: () => void) => () => void;
  readonly assetsVersion: () => number;
  /** ファイルや画像を、ブラウザーの別のタブで開くか保存する。 */
  readonly openAsset: (path: string, name: string) => void;
  /** ファイルを保存するリンクの URL。リンクにできないとき（K3 Relay）は undefined。 */
  readonly fileHref: ((path: string) => string) | undefined;
  /** HTML の描画を iframe に入れる URL。読み込みが終わったら `release` する。 */
  readonly loadRender: (
    path: string,
  ) => Promise<{ readonly url: string; readonly release: () => void }>;
  /** redeem に成功した答え。K3 Relay では本文のトークンを覚える。 */
  readonly acceptRedeem: (response: Response) => Promise<void>;
}

export const directGuestTransport: GuestTransport = {
  fetch: (path, init) => fetch(path, init),
  openEvents: (path, { onMessage, onError }) => {
    const source = new EventSource(path);
    source.addEventListener("message", (message) => onMessage(message.data));
    source.addEventListener("error", () => onError(source.readyState === EventSource.CLOSED));
    return { close: () => source.close() };
  },
  assetUrl: (path) => path,
  subscribeAssets: () => () => {},
  assetsVersion: () => 0,
  openAsset: (path) => {
    window.open(path, "_blank", "noopener,noreferrer");
  },
  fileHref: (path) => path,
  loadRender: (path) => Promise.resolve({ url: path, release: () => {} }),
  acceptRedeem: () => Promise.resolve(),
};

export const GuestTransportContext = createContext<GuestTransport>(directGuestTransport);

/** 読み込みが済むまで画像の代わりに置く、透明な 1 ピクセルの画像。 */
export const GUEST_ASSET_PLACEHOLDER =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

const decodeRedeem = Schema.decodeUnknownOption(GuestRelayRedeemResponse);
// 型のない blob は、ブラウザーが中身から種類を推し量らないよう、ダウンロードとして扱わせる。
const SAFE_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

const withSession = (init: RequestInit | undefined, token: string | null): RequestInit => {
  if (token === null) return init ?? {};
  const headers = new Headers(init?.headers);
  headers.set("authorization", `${GUEST_RELAY_AUTHORIZATION_SCHEME} ${token}`);
  return { ...init, headers };
};

const saveBlob = (url: string, name: string) => {
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.rel = "noopener";
  anchor.click();
};

/**
 * K3 Relay の通り道の上のゲストの通信。セッションのトークンは Cookie の代わりに覚えて、
 * ヘッダーで送る。`onSession` は、ページを読み直しても入り直せるよう、呼ぶ側が保存する。
 */
export const makeGuestRelayTransport = (input: {
  readonly tunnel: Pick<ConnectionTransport, "fetch" | "eventSourceConstructor">;
  readonly session: string | null;
  readonly onSession: (token: string) => void;
}): GuestTransport => {
  let token = input.session;
  const relayFetch = (request: RequestInfo | URL, init?: RequestInit) =>
    input.tunnel.fetch(request, withSession(init, token));
  const cache = makeRelayAssetCache(blobRelayAssetStore);
  const loaded = new Map<string, string>();
  const loading = new Set<string>();
  const listeners = new Set<() => void>();
  let version = 0;
  const load = (path: string) => {
    if (loading.has(path)) return;
    loading.add(path);
    void Effect.runPromise(
      cache.resolve({ key: path, url: path, fetch: relayFetch }).pipe(Effect.option),
    ).then((url) => {
      loading.delete(path);
      if (Option.isNone(url)) return;
      loaded.set(path, url.value);
      version += 1;
      for (const listener of listeners) listener();
    });
  };
  return {
    fetch: relayFetch,
    openEvents: (path, { onMessage, onError }) => {
      const EventSourceOverRelay = input.tunnel.eventSourceConstructor;
      if (EventSourceOverRelay === undefined) {
        onError(true);
        return { close: () => {} };
      }
      const source = new EventSourceOverRelay(path, {
        headers:
          token === null ? {} : { authorization: `${GUEST_RELAY_AUTHORIZATION_SCHEME} ${token}` },
      });
      source.addEventListener("message", (message) => {
        if ("data" in message) onMessage(message.data);
      });
      source.addEventListener("error", () =>
        onError(source.readyState === EventSourceOverRelay.CLOSED),
      );
      return { close: () => source.close() };
    },
    assetUrl: (path) => {
      const url = loaded.get(path);
      if (url === undefined) load(path);
      return url;
    },
    subscribeAssets: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    assetsVersion: () => version,
    fileHref: undefined,
    openAsset: (path, name) => {
      const cached = loaded.get(path);
      if (cached !== undefined) {
        saveBlob(cached, name);
        return;
      }
      void relayFetch(path)
        .then(async (response) => {
          if (!response.ok) return;
          const type = response.headers.get("content-type") ?? "";
          const blob = new Blob([await response.arrayBuffer()], {
            type: SAFE_IMAGE_TYPES.has(type) ? type : "application/octet-stream",
          });
          const url = URL.createObjectURL(blob);
          saveBlob(url, name);
          // クリックで保存が始まってから、少し置いて手放す。
          window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
        })
        .catch(() => {});
    },
    loadRender: async (path) => {
      const response = await relayFetch(path);
      if (!response.ok) throw new Error(`The render request failed with ${response.status}.`);
      const url = URL.createObjectURL(
        new Blob([await response.arrayBuffer()], { type: "text/html" }),
      );
      return { url, release: () => URL.revokeObjectURL(url) };
    },
    acceptRedeem: async (response) => {
      const body = decodeRedeem(await response.json().catch(() => null));
      if (Option.isNone(body)) throw new Error("The host did not return a guest session.");
      token = body.value.token;
      input.onSession(token);
    },
  };
};
