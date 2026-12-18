import { describe, expect, it } from "@effect/vitest";

import { K3RelayAccountClientError } from "./account.ts";
import {
  type K3RelayAccountScreenEvent,
  type K3RelayAccountScreenState,
  initialK3RelayAccountScreen,
  isK3RelayAccountCallback,
  automaticAccountHost,
  k3relayAccountCallbackMatches,
  k3relayAccountScreenError,
  k3relayAccountScreenErrorText,
  k3relayAccountSignInChoices,
  k3relayAccountWebRedirect,
  reduceK3RelayAccountScreen,
} from "./accountScreen.ts";
import { K3RelayPairingError } from "./pairing.ts";

interface Pending {
  readonly keyId: string;
  readonly appState: string;
}
interface Session {
  readonly keyId: string;
}
interface Host {
  readonly hostId: string;
}
type State = K3RelayAccountScreenState<Pending, Session, Host>;
type Event = K3RelayAccountScreenEvent<Pending, Session, Host>;

const RELAY = "wss://relay.example";
const run = (state: State, ...events: ReadonlyArray<Event>): State =>
  events.reduce<State>(reduceK3RelayAccountScreen, state);
const start = (): State => initialK3RelayAccountScreen<Pending, Session, Host>(RELAY);
const pending: Pending = { keyId: "k3relay-account:a", appState: "s1" };
const session: Session = { keyId: "k3relay-account:a" };

const signedIn = (): State =>
  run(
    start(),
    { type: "offer-loading" },
    { type: "offer-loaded", providers: ["github", "google"] },
    { type: "sign-in-requested", provider: "github" },
    { type: "sign-in-opened", pending },
    { type: "signed-in", session },
  );

describe("which sign-ins the device screen offers", () => {
  it("公式の Google ログインは再開後もキノコード会員として扱い、独自リレーは変更しない", () => {
    for (const relayUrl of ["wss://relay.k3.kinocode.jp", "https://relay.k3.kinocode.jp/", RELAY]) {
      const initial = run(start(), { type: "relay-url-changed", relayUrl });
      const provider = relayUrl === RELAY ? "google" : "kinocode";
      const connected = run(
        initial,
        { type: "offer-loaded", providers: ["kinocode", "google"] },
        { type: "sign-in-requested", provider: "google" },
        { type: "sign-in-opened", pending },
        { type: "signed-in", session },
      );
      expect(connected).toMatchObject({ kind: "signed-in", provider });
      expect(
        run(initial, { type: "session-restored", relayUrl, provider: "google", session }),
      ).toMatchObject({ kind: "signed-in", provider });
    }
  });

  it("shows only what the relay turned on, in a fixed order", () => {
    expect(k3relayAccountSignInChoices(["google", "github"], "web")).toEqual({
      providers: ["github", "google"],
      appleRequired: false,
    });
    expect(k3relayAccountSignInChoices(["apple", "google"], "android")).toEqual({
      providers: ["google", "apple"],
      appleRequired: false,
    });
    expect(k3relayAccountSignInChoices([], "web")).toEqual({
      providers: [],
      appleRequired: false,
    });
  });

  it("puts Sign in with Apple beside GitHub and Google on iOS", () => {
    expect(k3relayAccountSignInChoices(["github", "google", "apple"], "ios")).toEqual({
      providers: ["apple", "github", "google"],
      appleRequired: false,
    });
    expect(k3relayAccountSignInChoices(["apple"], "ios")).toEqual({
      providers: ["apple"],
      appleRequired: false,
    });
  });

  it("iOS で Apple が未設定でも Kinocode アカウントを選べる", () => {
    for (const offered of [["kinocode"], ["github", "kinocode", "google"]] as const) {
      expect(k3relayAccountSignInChoices(offered, "ios")).toEqual({
        providers: ["kinocode"],
        appleRequired: false,
      });
    }
    expect(k3relayAccountSignInChoices(["github", "google"], "ios")).toEqual({
      providers: [],
      appleRequired: true,
    });
  });
});

describe("the device sign-in screen", () => {
  it("loads the relay's offer, then signs in and lists the hosts", () => {
    let state = run(start(), { type: "offer-loading" });
    expect(state).toMatchObject({ kind: "signed-out", offer: { status: "loading" } });
    state = run(state, { type: "offer-loaded", providers: ["github"] });
    expect(state).toMatchObject({ offer: { status: "ready", providers: ["github"] } });
    state = run(state, { type: "sign-in-requested", provider: "github" });
    expect(state).toMatchObject({ signIn: { step: "starting", provider: "github" } });
    state = run(state, { type: "sign-in-opened", pending });
    expect(state).toMatchObject({ signIn: { step: "waiting", provider: "github", pending } });
    state = run(state, { type: "signed-in", session });
    expect(state).toEqual({
      kind: "signed-in",
      relayUrl: RELAY,
      provider: "github",
      session,
      hosts: { status: "loading" },
      connecting: null,
      error: null,
    });
    state = run(state, { type: "hosts-loaded", hosts: [{ hostId: "h1" }] });
    expect(state).toMatchObject({ hosts: { status: "ready", hosts: [{ hostId: "h1" }] } });
  });

  it("changes the relay only while signed out and idle, and forgets the old offer", () => {
    const loaded = run(start(), { type: "offer-loaded", providers: ["github"] });
    const moved = run(loaded, { type: "relay-url-changed", relayUrl: "wss://own.example" });
    expect(moved).toMatchObject({ relayUrl: "wss://own.example", offer: { status: "idle" } });
    const busy = run(loaded, { type: "sign-in-requested", provider: "github" });
    expect(run(busy, { type: "relay-url-changed", relayUrl: "wss://x.example" })).toBe(busy);
    expect(run(signedIn(), { type: "relay-url-changed", relayUrl: "wss://x.example" })).toEqual(
      signedIn(),
    );
  });

  it("keeps the reason when the relay offers no sign-in", () => {
    const error = { kind: "account", reason: "accounts-unavailable" } as const;
    expect(run(start(), { type: "offer-failed", error })).toMatchObject({
      offer: { status: "failed", error },
    });
  });

  it("ends a sign-in that failed or was cancelled, and starts no second one meanwhile", () => {
    const loaded = run(start(), { type: "offer-loaded", providers: ["github", "google"] });
    const starting = run(loaded, { type: "sign-in-requested", provider: "github" });
    expect(run(starting, { type: "sign-in-requested", provider: "google" })).toBe(starting);
    const error = { kind: "account", reason: "sign-in-failed" } as const;
    expect(run(starting, { type: "sign-in-failed", error })).toMatchObject({
      signIn: null,
      error,
    });
    const waiting = run(starting, { type: "sign-in-opened", pending });
    expect(run(waiting, { type: "sign-in-cancelled" })).toMatchObject({
      signIn: null,
      error: null,
    });
    // A session only lands for a sign-in that is waiting for the browser.
    expect(run(loaded, { type: "signed-in", session })).toBe(loaded);
    expect(run(loaded, { type: "sign-in-opened", pending })).toBe(loaded);
  });

  it("connects to a host through its approval, one host at a time", () => {
    let state = run(signedIn(), { type: "hosts-loaded", hosts: [{ hostId: "h1" }] });
    state = run(state, { type: "connect-requested", hostId: "h1" });
    expect(state).toMatchObject({ connecting: { hostId: "h1", step: "connecting" } });
    expect(run(state, { type: "connect-requested", hostId: "h2" })).toBe(state);
    state = run(state, {
      type: "connect-progress",
      progress: { phase: "awaiting-approval", confirmationCode: "K7QM-2XFD" },
    });
    expect(state).toMatchObject({
      connecting: { hostId: "h1", step: "awaiting-approval", confirmationCode: "K7QM-2XFD" },
    });
    state = run(state, { type: "connect-progress", progress: { phase: "redeeming" } });
    expect(state).toMatchObject({ connecting: { hostId: "h1", step: "redeeming" } });
    state = run(state, { type: "connect-ended", error: null });
    expect(state).toMatchObject({ kind: "signed-in", connecting: null, error: null });
  });

  it("shows why a host did not let the device in, and stays signed in", () => {
    const error = { kind: "account", reason: "rejected" } as const;
    const state = run(
      signedIn(),
      { type: "connect-requested", hostId: "h1" },
      { type: "connect-ended", error },
    );
    expect(state).toMatchObject({ kind: "signed-in", connecting: null, error });
    // Starting again clears it.
    expect(run(state, { type: "connect-requested", hostId: "h1" })).toMatchObject({ error: null });
  });

  it("returns to signed out, with the reason, when the session expired", () => {
    const expired = { kind: "account", reason: "session-expired" } as const;
    for (const event of [
      { type: "hosts-failed", error: expired },
      { type: "connect-ended", error: expired },
    ] as const) {
      expect(run(signedIn(), { type: "connect-requested", hostId: "h1" }, event)).toEqual({
        kind: "signed-out",
        relayUrl: RELAY,
        offer: { status: "idle" },
        signIn: null,
        error: expired,
      });
    }
  });

  it("keeps the session when the host list fails for another reason", () => {
    const error = { kind: "account", reason: "relay-unreachable" } as const;
    expect(run(signedIn(), { type: "hosts-failed", error })).toMatchObject({
      kind: "signed-in",
      hosts: { status: "failed", error },
    });
    expect(
      run(signedIn(), { type: "hosts-failed", error }, { type: "hosts-requested" }),
    ).toMatchObject({ hosts: { status: "loading" } });
  });

  it("signs out to the same relay, ready to load its offer again", () => {
    expect(run(signedIn(), { type: "signed-out" })).toEqual(start());
    expect(run(start(), { type: "signed-out" })).toEqual(start());
  });

  it("keeps sign-out available when storage fails before invalidation", () => {
    const error = { kind: "account", reason: "device-key-unavailable" } as const;
    expect(run(signedIn(), { type: "sign-out-failed", error })).toEqual({ ...signedIn(), error });
  });

  it("shows cleanup failure without keeping the invalidated session on screen", () => {
    const error = { kind: "account", reason: "cleanup-failed" } as const;
    expect(run(signedIn(), { type: "sign-out-failed", error })).toEqual({ ...start(), error });
  });

  it("drops a removed host from the loaded list", () => {
    const loaded = run(signedIn(), {
      type: "hosts-loaded",
      hosts: [{ hostId: "h1" }, { hostId: "h2" }],
    });
    expect(run(loaded, { type: "host-removed", hostId: "h1" })).toMatchObject({
      kind: "signed-in",
      hosts: { status: "ready", hosts: [{ hostId: "h2" }] },
    });
  });

  it("keeps the loaded host list when removing a host fails, and signs out if session expired", () => {
    const loaded = run(signedIn(), {
      type: "hosts-loaded",
      hosts: [{ hostId: "h1" }, { hostId: "h2" }],
    });
    const transient = { kind: "account", reason: "relay-unreachable" } as const;
    expect(run(loaded, { type: "host-remove-failed", error: transient })).toMatchObject({
      kind: "signed-in",
      hosts: { status: "ready", hosts: [{ hostId: "h1" }, { hostId: "h2" }] },
      error: transient,
    });
    const expired = { kind: "account", reason: "session-expired" } as const;
    expect(run(loaded, { type: "host-remove-failed", error: expired })).toEqual({
      kind: "signed-out",
      relayUrl: RELAY,
      offer: { status: "idle" },
      signIn: null,
      error: expired,
    });
  });
});

describe("the sign-in's way back", () => {
  it("recognizes the app link and the web page that carry the code", () => {
    expect(isK3RelayAccountCallback("k3relay://account/callback?code=c&state=s")).toBe(true);
    expect(isK3RelayAccountCallback("K3RELAY://account/callback?error=access_denied")).toBe(true);
    expect(isK3RelayAccountCallback("http://localhost:3773/k3relay/account/callback?code=c")).toBe(
      true,
    );
    expect(isK3RelayAccountCallback("https://app.example/k3relay/account/callback?code=c")).toBe(
      true,
    );
    expect(isK3RelayAccountCallback("k3relay://pair?v=2#s=secret")).toBe(false);
    expect(isK3RelayAccountCallback("k3relay://account/elsewhere")).toBe(false);
    expect(isK3RelayAccountCallback("not a url")).toBe(false);
  });

  it("matches a callback to its own sign-in only", () => {
    expect(
      k3relayAccountCallbackMatches(pending, "k3relay://account/callback?code=c&state=s1"),
    ).toBe(true);
    expect(
      k3relayAccountCallbackMatches(pending, "k3relay://account/callback?code=c&state=s2"),
    ).toBe(false);
    expect(k3relayAccountCallbackMatches(pending, "k3relay://account/callback?code=c")).toBe(false);
  });

  it("returns a web page only to an address the relay can allow", () => {
    expect(k3relayAccountWebRedirect("https://app.example")).toBe(
      "https://app.example/k3relay/account/callback",
    );
    expect(k3relayAccountWebRedirect("http://localhost:3773")).toBe(
      "http://localhost:3773/k3relay/account/callback",
    );
    expect(k3relayAccountWebRedirect("http://127.0.0.1:5733")).toBe(
      "http://127.0.0.1:5733/k3relay/account/callback",
    );
    expect(k3relayAccountWebRedirect("http://[::1]:5733")).toBe(
      "http://[::1]:5733/k3relay/account/callback",
    );
    // Plain HTTP elsewhere, a loopback without a port, and app origins have no allowed return.
    expect(k3relayAccountWebRedirect("http://100.64.0.1:3773")).toBeNull();
    expect(k3relayAccountWebRedirect("http://localhost")).toBeNull();
    expect(k3relayAccountWebRedirect("k3code://app")).toBeNull();
    expect(k3relayAccountWebRedirect("null")).toBeNull();
  });
});

describe("what the screen says when something did not finish", () => {
  it("names the reason from either kind of failure", () => {
    expect(
      k3relayAccountScreenError(
        new K3RelayAccountClientError({ reason: "host-offline", detail: "x" }),
      ),
    ).toEqual({ kind: "account", reason: "host-offline" });
    expect(
      k3relayAccountScreenError(new K3RelayPairingError({ reason: "redeem-failed", detail: "x" })),
    ).toEqual({ kind: "pairing", reason: "redeem-failed" });
    expect(k3relayAccountScreenError(new Error("boom"))).toBeNull();
  });

  it("診断表示には通信段階と終了コードを残し、エラーの生データは含めない", () => {
    const error = k3relayAccountScreenError(
      new K3RelayAccountClientError({
        reason: "approval-interrupted",
        detail: "not-for-display",
        diagnostic: {
          stage: "approval",
          at: 1_800_000_000_000,
          elapsedMs: 9014,
          transport: "close",
          closeCode: 1006,
        },
      }),
    );
    if (!error) throw new Error("診断情報がありません");
    const text = k3relayAccountScreenErrorText(error);
    expect(text).toContain("approval · approval-interrupted · WS-1006 · 9014ms");
    expect(text).not.toContain("not-for-display");
  });
  it("uses the sentences the account and pairing flows already have", () => {
    expect(k3relayAccountScreenErrorText({ kind: "account", reason: "rejected" })).toBe(
      "The host did not let this device in.",
    );
    expect(k3relayAccountScreenErrorText({ kind: "pairing", reason: "redeem-failed" })).toBe(
      "The host approved this device, but signing in failed. Pair again.",
    );
    expect(k3relayAccountScreenErrorText({ kind: "message", message: "Disk full." })).toBe(
      "Disk full.",
    );
  });
});

it("アカウントの未登録ホストを1台ずつ自動接続する", () => {
  const host = { hostId: "pc" };
  const ready = {
    kind: "signed-in",
    provider: "kinocode",
    relayUrl: "wss://relay.k3.kinocode.jp",
    session: { keyId: "phone" },
    connecting: null,
    error: null,
    hosts: { status: "ready", hosts: [host] },
  } as const;
  const saved = new Set<string>();
  expect(automaticAccountHost(ready, saved)?.host).toBe(host);
  expect(automaticAccountHost(ready, new Set(["pc"]))).toBeNull();
  // Every provider and relay, like T3 Connect.
  expect(automaticAccountHost({ ...ready, provider: "github" }, saved)?.host).toBe(host);
  expect(automaticAccountHost({ ...ready, relayUrl: RELAY }, saved)?.host).toBe(host);
  expect(
    automaticAccountHost(
      { ...ready, hosts: { status: "ready", hosts: [host, { hostId: "pc2" }] } },
      new Set(["pc"]),
    )?.host.hostId,
  ).toBe("pc2");
  expect(
    automaticAccountHost(ready, saved, new Set([automaticAccountHost(ready, saved)!.key])),
  ).toBeNull();
  expect(
    automaticAccountHost(
      { ...ready, hosts: { status: "ready", hosts: [{ hostId: "pc", online: false }] } },
      saved,
    ),
  ).toBeNull();
  // Removed or declined on this device earlier: signing in again does not bring it back.
  expect(
    automaticAccountHost(
      { ...ready, hosts: { status: "ready", hosts: [{ hostId: "pc", handled: true }] } },
      saved,
    ),
  ).toBeNull();
});

it("a kept session shows as signed in but never connects from the screen", () => {
  const restored = reduceK3RelayAccountScreen<Pending, Session, Host>(
    initialK3RelayAccountScreen("wss://relay.k3.kinocode.jp"),
    {
      type: "session-restored",
      relayUrl: "wss://relay.k3.kinocode.jp",
      session: { keyId: "k" },
      provider: "kinocode",
    },
  );
  expect(restored.kind).toBe("signed-in");
  const ready = reduceK3RelayAccountScreen(restored, {
    type: "hosts-loaded",
    hosts: [{ hostId: "pc" }],
  });
  expect(automaticAccountHost(ready, new Set())).toBeNull();
});
