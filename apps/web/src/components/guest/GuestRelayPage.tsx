import {
  decodeGuestRelayLinkFragment,
  K3RelayAdmissionError,
  k3relayNeedsRepair,
  openK3RelayGuestTunnel,
  type K3RelayGuestTunnel,
} from "@t3tools/client-runtime/k3relay";
import type { GuestRelayLinkFragment } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useEffect, useState } from "react";
import { useGT } from "gt-react";

import { Button } from "../ui/button";
import { GuestPage } from "./GuestPage";
import { inviteShareId } from "./guestStream.logic";
import {
  type GuestTransport,
  GuestTransportContext,
  makeGuestRelayTransport,
} from "./guestTransport";

/**
 * K3 Relay のゲストのリンクが開く、静的なページ。断片から鍵と招待を読み、アドレス欄から消して、
 * リレーを通ってホストまで E2E の通り道を開く。その上で、T3 Connect のゲストと同じ画面を出す。
 */

// タブを読み直しても入り直せるよう、このタブの間だけ覚える（ほかのタブとは分けない）。
const SAVED_LINK_KEY = "k3:guest-relay-link";

const isAdmissionError = Schema.is(K3RelayAdmissionError);

interface SavedLink {
  readonly fragment: string;
  readonly session: string | null;
}

function readSavedLink(): SavedLink | null {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(SAVED_LINK_KEY) ?? "null");
    if (typeof saved !== "object" || saved === null) return null;
    const { fragment, session } = saved as Record<string, unknown>;
    return typeof fragment === "string"
      ? { fragment, session: typeof session === "string" ? session : null }
      : null;
  } catch {
    return null;
  }
}

function writeSavedLink(link: SavedLink) {
  try {
    sessionStorage.setItem(SAVED_LINK_KEY, JSON.stringify(link));
  } catch {}
}

function clearSavedLink() {
  try {
    sessionStorage.removeItem(SAVED_LINK_KEY);
  } catch {}
}

/** アドレス欄の断片を一度だけ読み、すぐ消す。新しいリンクなら、前のセッションは使わない。 */
function takeRelayLink(): (SavedLink & { readonly link: GuestRelayLinkFragment }) | null {
  let fromHash = "";
  try {
    fromHash = decodeURIComponent(window.location.hash.slice(1)).trim();
  } catch {}
  if (fromHash !== "") {
    window.history.replaceState(window.history.state, "", window.location.pathname);
  }
  const saved = readSavedLink();
  const chosen: SavedLink | null =
    fromHash === ""
      ? saved
      : { fragment: fromHash, session: saved?.fragment === fromHash ? saved.session : null };
  if (chosen === null) return null;
  const link = decodeGuestRelayLinkFragment(chosen.fragment);
  if (link === null) return null;
  writeSavedLink(chosen);
  return { ...chosen, link };
}

type RelayState =
  | { readonly phase: "invalid" }
  | { readonly phase: "connecting" }
  | { readonly phase: "failed" }
  | { readonly phase: "unavailable" }
  | { readonly phase: "lost" }
  | { readonly phase: "ready"; readonly transport: GuestTransport };

export function GuestRelayPage() {
  const gt = useGT();
  const [taken] = useState(takeRelayLink);
  const [state, setState] = useState<RelayState>(
    taken === null ? { phase: "invalid" } : { phase: "connecting" },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens the relay tunnel for this page and closes it on cleanup
  useEffect(() => {
    if (taken === null) return;
    let live = true;
    let tunnel: K3RelayGuestTunnel | undefined;
    openK3RelayGuestTunnel(taken.link).then(
      (opened) => {
        if (!live) return void opened.close();
        tunnel = opened;
        void opened.closed.then(() => {
          if (live) setState({ phase: "lost" });
        });
        setState({
          phase: "ready",
          transport: makeGuestRelayTransport({
            tunnel: opened.transport,
            session: taken.session,
            onSession: (session) => writeSavedLink({ fragment: taken.fragment, session }),
            onEnded: clearSavedLink,
          }),
        });
      },
      (error: unknown) => {
        if (!live) return;
        // ホストが断っただけなら、持ち主が共有を止めているだけかもしれない。覚えたセッションは残す
        // （招待は一回限りなので、捨てると、まだ有効なリンクにも二度と入れない）。
        if (
          isAdmissionError(error) &&
          (error.reason === "unknown-device" || error.reason === "host-policy")
        ) {
          setState({ phase: "unavailable" });
          return;
        }
        // リレーが鍵や grant を認めない・取り消したなら、読み直しても入れない。覚えた鍵も捨てる。
        if (isAdmissionError(error) && k3relayNeedsRepair(error.reason)) {
          clearSavedLink();
          setState({ phase: "invalid" });
          return;
        }
        setState({ phase: "failed" });
      },
    );
    return () => {
      live = false;
      void tunnel?.close();
    };
  }, [taken]);

  if (state.phase === "ready" && taken !== null) {
    return (
      <GuestTransportContext value={state.transport}>
        <GuestPage
          entry={{ credential: taken.link.invite, shareId: inviteShareId(taken.link.invite) }}
        />
      </GuestTransportContext>
    );
  }
  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <div className="m-auto flex max-w-sm flex-col items-center gap-2 p-6 text-center">
        {state.phase === "connecting" ? (
          <p className="text-sm font-medium">{gt("Opening an encrypted connection...")}</p>
        ) : state.phase === "invalid" ? (
          <>
            <p className="text-sm font-medium">{gt("This link has ended or is not valid")}</p>
            <p className="text-xs text-muted-foreground">
              {gt("Ask the owner for a new link. Each link works in one browser.")}
            </p>
          </>
        ) : (
          <>
            <p className="text-sm font-medium">
              {state.phase === "unavailable"
                ? gt("You can't open this link right now")
                : state.phase === "lost"
                  ? gt("The connection to the owner's computer was lost")
                  : gt("Could not reach the owner's computer")}
            </p>
            <p className="text-xs text-muted-foreground">
              {state.phase === "unavailable"
                ? gt(
                    "The owner may have paused sharing, or the link may have ended. Try again later.",
                  )
                : gt("The owner's computer may be offline or the link may have ended.")}
            </p>
            <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
              {gt("Try again")}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
