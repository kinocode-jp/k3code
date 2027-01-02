import {
  EnvironmentId,
  type K3RelayHostState,
  type K3RelayAccountProvider,
  type AuthPairingCredentialResult,
} from "@t3tools/contracts";
import * as Result from "effect/Result";
import * as DateTime from "effect/DateTime";
import type { ComponentProps } from "react";
import { ensureLocalApi } from "~/localApi";
import { K3RelayAccountPanel, type K3RelayAccountSettings } from "./K3RelayAccountSettings";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import "~/index.css";
import {
  ExternalMcpSpotlightView,
  type ExternalMcpSpotlightSection as Spotlight,
} from "./ExternalMcpSpotlightSection";
import {
  K3RelaySettingsPanel,
  type K3RelaySettings as Settings,
  type K3RelaySettingsActions,
  K3RelaySettingsView,
} from "./K3RelaySettings";

function setup() {
  const login = {
    interruptedAt: undefined as number | undefined,
    signInPending: false,
    host: null as K3RelayHostState | null,
    providers: [] as K3RelayAccountProvider[],
    createOffer: vi.fn(async () => ({ ok: false as const, error: null })),
    setEnabled: vi.fn(async () => ({ ok: true as const, value: undefined })),
    setMcp: vi.fn(async () => ({ ok: true as const, value: undefined })),
    signIn: vi.fn(async () => ({
      ok: true as const,
      value: { authorizeUrl: "https://example.test/login" },
    })),
    openExternal: vi.fn(async () => {}),
    mintCode: vi.fn(async (): Promise<Result.Result<AuthPairingCredentialResult, unknown>> =>
      Result.succeed({
        id: "code-1",
        credential: "ABCD1234EFGH",
        label: "ChatGPT",
        expiresAt: DateTime.makeUnsafe(NOW + 300_000),
      }),
    ),
  };

  function Account(props: ComponentProps<typeof K3RelayAccountSettings>) {
    return (
      <K3RelayAccountPanel
        {...props}
        session={{
          state: {
            availableProviders: login.providers,
            signedIn: !!login.interruptedAt,
            provider: login.interruptedAt ? "kinocode" : null,
            signedInAt: login.interruptedAt ?? null,
            accountId: null,
            approvalOptOutAt: null,
            ...(login.interruptedAt === undefined
              ? {}
              : { lastPairingInterruptedAt: login.interruptedAt }),
            signInPending: login.signInPending,
            requireApproval: true,
            pendingDevice: null,
            lastError: null,
          },
          error: null,
        }}
        account={{
          signIn: login.signIn,
          signOut: vi.fn(),
          setApproval: vi.fn(),
          getKinocodeUsage: vi.fn(),
        }}
        canSetUpApi={false}
      />
    );
  }

  function K3RelaySettings({
    state,
    ...props
  }: ComponentProps<typeof Settings> & { state: K3RelayHostState | null }) {
    return (
      <K3RelaySettingsPanel
        {...props}
        relay={{ state, error: null, loaded: true }}
        host={{
          ...makeActions(),
          createOffer: login.createOffer,
          setEnabled: login.setEnabled,
          setMcp: login.setMcp,
        }}
        Account={Account}
      />
    );
  }

  function ExternalMcpSpotlightSection({
    state,
    ...props
  }: ComponentProps<typeof Spotlight> & { state: K3RelayHostState | null }) {
    return (
      <ExternalMcpSpotlightView
        {...props}
        relay={{ state, error: null, loaded: true }}
        host={login}
        levels={new Map()}
        mintCode={login.mintCode}
      />
    );
  }

  return { login, K3RelaySettings, ExternalMcpSpotlightSection };
}

const NOW = 1_800_000_000_000;

const baseState: K3RelayHostState = {
  enabled: true,
  policyAllowed: true,
  transportPolicyAllowed: true,
  relayUrl: "wss://relay.k3.kinocode.jp",
  status: "connected",
  error: null,
  registered: true,
  hostId: "h".repeat(32),
  activeSessions: 0,
  connectedDevices: 0,
  maxSessions: 8,
  reachableWhenNetworkAccessOff: true,
  requireApproval: true,
  notifications: true,
  webhooks: false,
  hookIngress: { status: "off", baseUrl: null },
  mcp: false,
  mcpIngress: { status: "off", mcpUrl: null },
  pairing: { phase: "idle" },
  introduction: { phase: "idle" },
  devices: [],
};

const makeActions = () =>
  ({
    setEnabled: vi.fn(),
    setNotifications: vi.fn(),
    setWebhooks: vi.fn(),
    setMcp: vi.fn(),
    setRelayUrl: vi.fn(),
    createOffer: vi.fn(),
    cancelOffer: vi.fn(),
    approve: vi.fn(),
    reject: vi.fn(),
    revoke: vi.fn(),
    rename: vi.fn(),
    setInvite: vi.fn(),
  }) satisfies K3RelaySettingsActions;

describe("K3RelaySettingsView", () => {
  it("オフからQR接続を選んでもアカウント認証を開始しない", async () => {
    const { login, K3RelaySettings } = setup();
    login.host = { ...baseState, enabled: false, registered: false, status: "disabled" };
    const panel = () => (
      <K3RelaySettings
        state={login.host}
        environmentId={EnvironmentId.make("local")}
        localHost
        canWrite
        networkAccessEnabled
      />
    );
    await using screen = await render(panel());
    expect(screen.getByTestId("connected-phones").query()).toBeNull();
    await screen.getByRole("button", { name: "Pair with a QR code" }).click();
    await vi.waitFor(() => expect(login.createOffer).toHaveBeenCalledTimes(1));
    expect(login.setEnabled).toHaveBeenCalledWith(true);
    login.host = baseState;
    await screen.rerender(panel());
    expect(login.signIn).not.toHaveBeenCalled();
    expect(screen.getByRole("switch", { name: "Approve new devices" }).query()).toBeNull();
    await screen.getByRole("button", { name: "Advanced", exact: true }).click();
    await expect.element(screen.getByRole("switch", { name: "Approve new devices" })).toBeVisible();
  });
  it("オンにした端末で登録完了後に一度だけ Kinocode の認証を開く", async () => {
    const { login, K3RelaySettings } = setup();
    using _shell = vi
      .spyOn(ensureLocalApi().shell, "openExternal")
      .mockImplementation(login.openExternal);
    login.host = { ...baseState, enabled: false, registered: false, status: "disabled" };
    const panel = () => (
      <K3RelaySettings
        state={login.host}
        environmentId={EnvironmentId.make("local")}
        localHost
        canWrite
        networkAccessEnabled
      />
    );
    await using screen = await render(panel());
    await screen.getByRole("button", { name: "Sign in with Kinocode" }).click();
    expect(login.signIn).not.toHaveBeenCalled();
    login.providers = [];
    login.host = baseState;
    await screen.rerender(panel());
    await expect
      .element(screen.getByRole("button", { name: "Sign in with Kinocode" }))
      .toBeEnabled();
    expect(login.signIn).toHaveBeenCalledWith("kinocode");
    expect(login.openExternal).toHaveBeenCalledWith("https://example.test/login");
    await screen.rerender(panel());
    expect(login.openExternal).toHaveBeenCalledTimes(1);
  });
  it("承認前に切れた要求は理由を残し、承認操作を表示しない", async () => {
    const { login, K3RelaySettings } = setup();
    using _shell = vi
      .spyOn(ensureLocalApi().shell, "openExternal")
      .mockImplementation(login.openExternal);
    login.host = baseState;
    vi.setSystemTime(NOW);
    login.interruptedAt = NOW;
    try {
      await using screen = await render(
        <K3RelaySettings
          state={login.host}
          environmentId={EnvironmentId.make("local")}
          localHost
          canWrite={false}
          networkAccessEnabled
        />,
      );
      await expect.element(screen.getByText("Signed in with Kinocode")).toBeVisible();
      await expect.element(screen.getByText(/disconnected before approval/)).toBeVisible();
      expect(screen.getByTestId("k3relay-pending").query()).toBeNull();
    } finally {
      login.interruptedAt = undefined;
      vi.useRealTimers();
    }
  });
  it("同じアカウントの端末を許可するログインだけが自動接続を要求する", async () => {
    const { login, K3RelaySettings } = setup();
    using _shell = vi
      .spyOn(ensureLocalApi().shell, "openExternal")
      .mockImplementation(login.openExternal);
    login.host = baseState;
    login.providers = ["kinocode"];

    await using screen = await render(
      <K3RelaySettings
        state={login.host}
        environmentId={EnvironmentId.make("local")}
        localHost
        canWrite
        networkAccessEnabled
      />,
    );
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    try {
      await screen.getByRole("button", { name: "Advanced", exact: true }).click();
      await screen.getByRole("button", { name: "Sign in and allow my Kinocode devices" }).click();
      expect(login.signIn).toHaveBeenCalledWith("kinocode", expect.any(Boolean), true);
    } finally {
      open.mockRestore();
    }
  });
  it("公式リレーの認証方法が未取得でもログイン時に再確認できる", async () => {
    const { login, K3RelaySettings } = setup();
    using _shell = vi
      .spyOn(ensureLocalApi().shell, "openExternal")
      .mockImplementation(login.openExternal);
    login.host = baseState;
    login.providers = [];
    await using screen = await render(
      <K3RelaySettings
        state={login.host}
        environmentId={EnvironmentId.make("local")}
        localHost
        canWrite
        networkAccessEnabled
      />,
    );
    expect(screen.getByText(/This relay does not offer sign-in/).query()).toBeNull();

    const open = vi.spyOn(window, "open").mockReturnValue(null);
    try {
      await screen.getByRole("button", { name: "Sign in with Kinocode" }).click();
    } finally {
      open.mockRestore();
    }

    expect(login.signIn).toHaveBeenCalledWith("kinocode");
    expect(login.openExternal).toHaveBeenCalledWith("https://example.test/login");
  });
  it("ブラウザのログインタブを通信前に開いてから認証ページへ進む", async () => {
    const { login, K3RelaySettings } = setup();
    using _shell = vi
      .spyOn(ensureLocalApi().shell, "openExternal")
      .mockImplementation(login.openExternal);
    login.host = baseState;
    login.providers = ["kinocode"];

    const doc = document.implementation.createHTMLDocument();
    const navigate = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const open = vi
      .spyOn(window, "open")
      .mockReturnValue({ document: doc, opener: window } as Window);
    try {
      await using screen = await render(
        <K3RelaySettings
          state={login.host}
          environmentId={EnvironmentId.make("local")}
          localHost
          canWrite
          networkAccessEnabled
        />,
      );
      await screen.getByRole("button", { name: "Sign in with Kinocode" }).click();
      expect(open).toHaveBeenCalledBefore(login.signIn);
      expect(doc.querySelector("a")?.href).toBe("https://example.test/login");
      expect(navigate).toHaveBeenCalledTimes(1);
    } finally {
      open.mockRestore();
      navigate.mockRestore();
    }
  });

  it("ログイン待ちの案内を、横並びの枠の中でも読める幅で表示する", async () => {
    const { login, K3RelaySettings } = setup();
    login.providers = ["kinocode"];
    login.signInPending = true;
    await using screen = await render(
      <div style={{ width: 720 }}>
        <K3RelaySettings
          state={{ ...baseState, transportPolicyAllowed: false }}
          environmentId={EnvironmentId.make("local")}
          localHost
          canWrite
          networkAccessEnabled
        />
      </div>,
    );
    const title = screen.getByText("Finish signing in in your browser");
    await expect.element(title).toBeVisible();
    expect(title.element().getBoundingClientRect().height).toBeLessThan(40);
    await expect
      .element(screen.getByText("K3 Connect connections are being refused"))
      .toBeVisible();
  });

  it("既定のブラウザを開けないときは画面にエラーを残す", async () => {
    const { login, K3RelaySettings } = setup();
    using _shell = vi
      .spyOn(ensureLocalApi().shell, "openExternal")
      .mockImplementation(login.openExternal);
    login.host = baseState;
    login.providers = ["kinocode"];
    login.openExternal.mockRejectedValueOnce(new Error("blocked"));
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    try {
      await using screen = await render(
        <K3RelaySettings
          state={login.host}
          environmentId={EnvironmentId.make("local")}
          localHost
          canWrite
          networkAccessEnabled
        />,
      );
      await screen.getByRole("button", { name: "Sign in with Kinocode" }).click();
      await expect.element(screen.getByText("Unable to open link.")).toBeVisible();
    } finally {
      open.mockRestore();
    }
  });

  it("asks to compare the code before approving a pending device", async () => {
    const actions = makeActions();
    await using screen = await render(
      <K3RelaySettingsView
        canWrite
        busy={false}
        offer={null}
        networkAccessEnabled
        actions={actions}
        state={{
          ...baseState,
          pairing: {
            phase: "awaiting-approval",
            deviceId: "d".repeat(32),
            deviceName: "Kino's phone",
            alg: "ed25519",
            confirmationCode: "K7QM-2XFD",
            approvalDeadline: NOW + 600_000,
            approval: "compare-code",
          },
        }}
      />,
    );
    const pending = screen.getByTestId("k3relay-pending");
    await expect.element(pending.getByText(/Kino's phone wants to connect/)).toBeVisible();
    await expect.element(pending.getByText("K7QM-2XFD")).toBeVisible();
    await expect
      .element(pending.getByText(/is in your hands and shows this exact code/))
      .toBeVisible();
    await screen.getByRole("button", { name: "Approve" }).click();
    // The approval names the code the user compared; the host refuses one without it.
    expect(actions.approve).toHaveBeenCalledWith("d".repeat(32), "K7QM-2XFD");
    await screen.getByRole("button", { name: "Reject" }).click();
    expect(actions.reject).toHaveBeenCalled();
  });

  it("approves with one tap, and no code, when the host offers it", async () => {
    const actions = makeActions();
    await using screen = await render(
      <K3RelaySettingsView
        canWrite
        busy={false}
        offer={null}
        networkAccessEnabled
        actions={actions}
        state={{
          ...baseState,
          pairing: {
            phase: "awaiting-approval",
            deviceId: "e".repeat(32),
            deviceName: "Kino's tablet",
            alg: "p256",
            confirmationCode: "K7QM-2XFD",
            approvalDeadline: NOW + 600_000,
            approval: "one-tap",
          },
        }}
      />,
    );
    const pending = screen.getByTestId("k3relay-pending");
    await expect.element(pending).not.toHaveTextContent("K7QM-2XFD");
    await expect.element(pending.getByText(/new device is in your hands/)).toBeVisible();
    await screen.getByRole("button", { name: "Approve" }).click();
    expect(actions.approve).toHaveBeenCalledWith("e".repeat(32), undefined);
  });

  it("warns about hijacking before showing the offer as a link", async () => {
    await using screen = await render(
      <K3RelaySettingsView
        canWrite
        busy={false}
        offer={{
          link: "k3relay://pair?v=1#s=secret",
          relayUrl: "https://relay.k3.kinocode.jp",
          hostId: "h".repeat(32),
          hostIdentityKey: "k".repeat(43),
          expiresAt: NOW + 300_000,
        }}
        networkAccessEnabled
        actions={makeActions()}
        state={{ ...baseState, pairing: { phase: "open", expiresAt: NOW + 300_000 } }}
      />,
    );
    await expect.element(screen.getByTestId("k3relay-offer")).toBeVisible();
    expect(screen.getByText(/can try to pair in its place/).query()).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Show as a link instead" }));
    await expect.element(screen.getByText(/can try to pair in its place/)).toBeVisible();
    await expect
      .element(screen.getByRole("textbox", { name: "Relay pairing link" }))
      .toHaveValue("k3relay://pair?v=1#s=secret");
  });

  it("lists revoked devices without actions, and active ones with revoke and rename", async () => {
    const actions = makeActions();
    await using screen = await render(
      <K3RelaySettingsView
        canWrite
        busy={false}
        offer={null}
        networkAccessEnabled={false}
        actions={actions}
        state={{
          ...baseState,
          devices: [
            {
              deviceId: "a".repeat(32),
              name: "Old laptop",
              alg: "ed25519",
              createdAt: NOW - 86_400_000,
              lastSeenAt: null,
              status: "revoked",
              revokedAt: NOW,
              connectedSessions: 0,
              notifications: false,
              permissions: [],
              approvedVia: "qr",
              introducedBy: null,
            },
            {
              deviceId: "b".repeat(32),
              name: "Phone",
              alg: "p256",
              createdAt: NOW,
              lastSeenAt: null,
              status: "active",
              revokedAt: null,
              connectedSessions: 1,
              notifications: false,
              permissions: [],
              approvedVia: "qr",
              introducedBy: null,
            },
          ],
        }}
      />,
    );
    const connected = screen.getByTestId("connected-phones");
    await expect.element(connected.getByText("Phone")).toBeVisible();
    await expect.element(connected.getByText("Connected devices: 1")).toBeVisible();
    expect(screen.getByText("Old laptop").query()).toBeNull();
    await expect.element(screen.getByText("Network access is off")).toBeVisible();
    await screen.getByRole("button", { name: "Advanced", exact: true }).click();
    const rows = screen.getByTestId("k3relay-device");
    await expect.element(rows.nth(1).getByText("Old laptop")).toBeVisible();
    await expect.element(rows.nth(1).getByText(/^Revoked/)).toBeVisible();
    expect(rows.nth(1).getByRole("button").query()).toBeNull();
    await rows.nth(0).getByRole("button", { name: "Revoke" }).click();
    expect(actions.revoke).toHaveBeenCalledWith("b".repeat(32));
  });

  it("オフでもQR接続を選択でき、詳細に状態を表示する", async () => {
    await using screen = await render(
      <K3RelaySettingsView
        canWrite
        busy={false}
        offer={null}
        networkAccessEnabled={false}
        actions={makeActions()}
        state={{
          ...baseState,
          enabled: false,
          status: "disabled",
          reachableWhenNetworkAccessOff: false,
        }}
      />,
    );
    await screen.getByRole("button", { name: "Advanced", exact: true }).click();
    await expect.element(screen.getByTestId("k3relay-status")).toHaveTextContent("Off");
    await expect.element(screen.getByRole("button", { name: "Pair with a QR code" })).toBeEnabled();
    expect(screen.getByText("Network access is off").query()).toBeNull();
  });

  it("ペアリングした端末がなければネットワークの警告を出さない", async () => {
    await using screen = await render(
      <K3RelaySettingsView
        canWrite
        busy={false}
        offer={null}
        networkAccessEnabled={false}
        actions={makeActions()}
        state={baseState}
      />,
    );
    expect(screen.getByText("Network access is off").query()).toBeNull();
  });

  it("turns relay notifications off and shows which devices receive them", async () => {
    const actions = makeActions();
    await using screen = await render(
      <K3RelaySettingsView
        canWrite
        busy={false}
        offer={null}
        networkAccessEnabled
        actions={actions}
        state={{
          ...baseState,
          enabled: true,
          devices: [
            {
              deviceId: "c".repeat(32),
              name: "Phone",
              alg: "ed25519",
              createdAt: NOW,
              lastSeenAt: null,
              status: "active",
              revokedAt: null,
              connectedSessions: 0,
              notifications: true,
              permissions: [],
              approvedVia: null,
              introducedBy: null,
            },
          ],
        }}
      />,
    );
    await screen.getByRole("button", { name: "Advanced", exact: true }).click();
    await expect.element(screen.getByTestId("k3relay-device-notifications")).toBeVisible();
    await expect.element(screen.getByText(/end-to-end encrypted to its device/)).toBeVisible();
    await screen.getByRole("switch", { name: "Turn relay notifications on or off" }).click();
    expect(actions.setNotifications).toHaveBeenCalledWith(false);
  });

  it("lets the owner allow introductions per device, and shows who introduced whom", async () => {
    const actions = makeActions();
    const device = {
      alg: "ed25519",
      createdAt: NOW,
      lastSeenAt: null,
      status: "active",
      revokedAt: null,
      connectedSessions: 0,
      notifications: false,
    } as const;
    await using screen = await render(
      <K3RelaySettingsView
        canWrite
        busy={false}
        offer={null}
        networkAccessEnabled
        actions={actions}
        state={{
          ...baseState,
          introduction: {
            phase: "claimed",
            introducerDeviceId: "e".repeat(32),
            expiresAt: NOW + 300_000,
            deviceName: "New tablet",
          },
          devices: [
            {
              ...device,
              deviceId: "e".repeat(32),
              name: "Phone",
              permissions: ["devices:invite"],
              approvedVia: "qr",
              introducedBy: null,
            },
            {
              ...device,
              deviceId: "f".repeat(32),
              name: "Tablet",
              permissions: [],
              approvedVia: "introduction",
              introducedBy: "e".repeat(32),
            },
          ],
        }}
      />,
    );
    await expect
      .element(
        screen.getByTestId("k3relay-introduction").getByText(/Phone is introducing New tablet/),
      )
      .toBeVisible();
    await screen.getByRole("button", { name: "Advanced", exact: true }).click();
    await expect
      .element(screen.getByTestId("k3relay-device-introduced"))
      .toHaveTextContent("Added by introduction from Phone");
    // Only devices that were not introduced can be allowed to introduce.
    expect(screen.getByRole("switch", { name: "Let Tablet introduce devices" }).query()).toBeNull();
    await screen.getByRole("switch", { name: "Let Phone introduce devices" }).click();
    expect(actions.setInvite).toHaveBeenCalledWith("e".repeat(32), false);
  });

  it("renders K3 Connect 2-choice mode and lets user toggle to self-host input", async () => {
    const actions = makeActions();
    await using screen = await render(
      <K3RelaySettingsView
        canWrite
        busy={false}
        offer={null}
        networkAccessEnabled
        actions={actions}
        state={baseState}
      />,
    );
    await expect.element(screen.getByText("K3 Connect")).toBeVisible();
    await screen.getByRole("button", { name: "Advanced", exact: true }).click();
    await screen.getByRole("button", { name: "Self-host (k3-relay)" }).click();
    await expect
      .element(screen.getByRole("textbox", { name: "Relay server address" }))
      .toBeVisible();
  });
});

describe("ExternalMcpSpotlightSection", () => {
  it("enables K3 Connect and external MCP in one click, issues & copies a code inline, resets on environment switch, and offers a generic connection wizard", async () => {
    const { login, ExternalMcpSpotlightSection } = setup();
    using _shell = vi
      .spyOn(ensureLocalApi().shell, "openExternal")
      .mockImplementation(login.openExternal);

    login.host = { ...baseState, enabled: false, registered: false, status: "disabled" };
    vi.setSystemTime(NOW);

    try {
      await using screen = await render(
        <ExternalMcpSpotlightSection
          state={login.host}
          key="local"
          environmentId={EnvironmentId.make("local")}
          environmentLabel="My PC"
          canWrite
        />,
      );

      await screen.getByRole("button", { name: "Enable K3 Connect & MCP" }).click();
      expect(login.setEnabled).toHaveBeenCalledWith(true);
      expect(login.setMcp).toHaveBeenCalledWith(true);

      const mcpUrl = "https://relay.k3.kinocode.jp/m/testendpoint/mcp";
      login.host = {
        ...baseState,
        enabled: true,
        mcp: true,
        mcpIngress: { status: "open", mcpUrl },
      };
      using writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
      await screen.rerender(
        <ExternalMcpSpotlightSection
          state={login.host}
          key="local"
          environmentId={EnvironmentId.make("local")}
          environmentLabel="My PC"
          canWrite
        />,
      );
      await screen.getByRole("button", { name: "Issue & copy code" }).click();

      expect(login.mintCode).toHaveBeenCalledWith(EnvironmentId.make("local"), "auto");
      await expect
        .element(screen.getByRole("textbox", { name: "One-time approval code" }))
        .toHaveValue("ABCD1234EFGH");
      expect(writeText).toHaveBeenCalledTimes(1);
      expect(writeText).toHaveBeenCalledWith("ABCD1234EFGH");

      expect(screen.getByRole("button", { name: /Gemini Web/ }).query()).toBeNull();
      await expect
        .element(screen.getByRole("button", { name: "Open connection wizard" }))
        .toBeVisible();
      expect(login.openExternal).not.toHaveBeenCalled();

      // Switching environments remounts the spotlight section and clears the previous code.
      await screen.rerender(
        <ExternalMcpSpotlightSection
          state={login.host}
          key="remote"
          environmentId={EnvironmentId.make("remote")}
          environmentLabel="Remote PC"
          canWrite
        />,
      );
      expect(screen.getByRole("textbox", { name: "One-time approval code" }).query()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the reason instead of Waiting when external MCP is unsupported or blocked by transport policy", async () => {
    const { login, ExternalMcpSpotlightSection } = setup();
    using _shell = vi
      .spyOn(ensureLocalApi().shell, "openExternal")
      .mockImplementation(login.openExternal);
    login.host = {
      ...baseState,
      enabled: true,
      mcp: true,
      mcpIngress: { status: "unsupported", mcpUrl: null },
    };

    await using screen = await render(
      <ExternalMcpSpotlightSection
        state={login.host}
        key="local"
        environmentId={EnvironmentId.make("local")}
        environmentLabel="My PC"
        canWrite
      />,
    );

    await expect
      .element(screen.getByText("External MCP through the relay is closed"))
      .toBeVisible();
    expect(screen.getByText("Waiting").query()).toBeNull();
  });

  it("resets minting state and ignores stale results when MCP is turned off mid-request", async () => {
    const { login, ExternalMcpSpotlightSection } = setup();
    using _shell = vi
      .spyOn(ensureLocalApi().shell, "openExternal")
      .mockImplementation(login.openExternal);
    const deferred = Promise.withResolvers<Result.Result<AuthPairingCredentialResult, unknown>>();
    login.mintCode.mockImplementationOnce(() => deferred.promise);
    login.host = {
      ...baseState,
      enabled: true,
      mcp: true,
      mcpIngress: { status: "open", mcpUrl: "https://relay.k3.kinocode.jp/m/testendpoint/mcp" },
    };

    const section = () => (
      <ExternalMcpSpotlightSection
        state={login.host}
        key="local"
        environmentId={EnvironmentId.make("local")}
        environmentLabel="My PC"
        canWrite
      />
    );
    await using screen = await render(section());
    using writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);

    await screen.getByRole("button", { name: "Issue & copy code" }).click();
    await expect.element(screen.getByRole("button", { name: "Getting code…" })).toBeDisabled();

    // Toggling MCP off while minting cancels the in-flight code and clears mintingCode.
    await screen.getByRole("switch", { name: "Turn external MCP endpoint on or off" }).click();
    expect(login.setMcp).toHaveBeenCalledWith(false);

    login.host = {
      ...baseState,
      enabled: true,
      mcp: false,
      mcpIngress: { status: "off", mcpUrl: null },
    };
    await screen.rerender(section());

    deferred.resolve(
      Result.succeed({
        id: "stale",
        credential: "STALE1234567",
        label: "ChatGPT",
        expiresAt: DateTime.makeUnsafe(NOW + 300_000),
      }),
    );
    await deferred.promise;

    login.host = {
      ...baseState,
      enabled: true,
      mcp: true,
      mcpIngress: { status: "open", mcpUrl: "https://relay.k3.kinocode.jp/m/testendpoint/mcp" },
    };
    await screen.rerender(section());

    await expect.element(screen.getByRole("button", { name: "Issue & copy code" })).toBeEnabled();
    expect(screen.getByRole("textbox", { name: "One-time approval code" }).query()).toBeNull();
    expect(writeText).not.toHaveBeenCalled();
  });
});
