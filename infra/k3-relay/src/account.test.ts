import * as NodeCrypto from "node:crypto";

import { describe, expect, it } from "vite-plus/test";

import {
  ACCOUNT_LABELS,
  AccountTokens,
  hostRequestConfirmationCode,
  isAllowedAppRedirect,
} from "./account.ts";
import {
  PUBLIC_URL,
  TEST_SEED,
  accountCall,
  accountConfig,
  accountRequestBody,
  hostTicket,
  redeemCode,
  relayCallback,
  signIn,
  startAppFlow,
  startFakeProvider,
  visitProvider,
  type AccountSession,
  type FakeProvider,
} from "./account.testkit.ts";
import { base64url, decodeBase64url } from "./bytes.ts";
import type { AccountProviderKind, RelayConfig } from "./config.ts";
import { loadConfig } from "./config.ts";
import { LABELS, deviceIdOf, signingInput } from "./crypto.ts";
import {
  connectControl,
  barrier,
  grantFor,
  newEd25519,
  newHost,
  newP256,
  open,
  registerHost,
  tryOpen,
  withRelay,
  type Signer,
  type TestHost,
  type TestRelay,
} from "./relay.testkit.ts";

async function withAccounts<T>(
  work: (relay: TestRelay, fake: FakeProvider) => Promise<T>,
  options: { kinds?: ReadonlyArray<AccountProviderKind>; extra?: Partial<RelayConfig> } = {},
): Promise<T> {
  const fake = await startFakeProvider();
  try {
    return await withRelay(accountConfig(fake, options.kinds, options.extra), (relay) => {
      fake.nowMs = () => relay.clock.now;
      return work(relay, fake);
    });
  } finally {
    await fake.close();
  }
}

/** A host that is registered with the relay and on the account of `session`'s person. */
async function hostOnAccount(relay: TestRelay, provider: AccountProviderKind = "github") {
  const host = newHost();
  await registerHost(relay, host);
  const hostSession = await signIn(relay, provider, host.signer, {
    use: "host",
    redirect: "http://127.0.0.1:3773/k3relay/account/callback",
  });
  const added = await accountCall(relay, hostSession, "/v1/account/hosts/add");
  expect(added.status).toBe(200);
  return { host, hostSession };
}

async function listHosts(relay: TestRelay, session: AccountSession) {
  const response = await accountCall(relay, session, "/v1/account/hosts");
  return response;
}

describe("accounts are off unless configured", () => {
  it("answers 404 on every account route, and the account knock, without a provider", () =>
    withRelay({}, async (relay) => {
      const host = newHost();
      await registerHost(relay, host);
      for (const [method, path] of [
        ["GET", "/v1/account/providers"],
        ["POST", "/v1/account/oauth/github/start"],
        ["GET", "/v1/account/oauth/github/callback?code=x&state=y"],
        ["POST", "/v1/account/token"],
        ["POST", "/v1/account/hosts"],
        ["POST", "/v1/account/hosts/token"],
        ["POST", "/v1/account/delete"],
      ] as const) {
        const response = await relay.http(method, path, method === "POST" ? {} : undefined);
        expect(response.status, `${method} ${path}`).toBe(404);
      }
      expect(await tryOpen(relay.wsUrl(`/v1/client/${host.hostId}?account=1`))).toEqual({
        status: 404,
      });
      const known = await relay.http("GET", "/.well-known/k3-relay");
      expect(known.json).not.toHaveProperty("accounts");
    }));

  it("turns on only the providers that are configured", () =>
    withAccounts(
      async (relay) => {
        expect((await relay.http("GET", "/v1/account/providers")).json).toEqual({
          providers: ["google"],
        });
        const github = await relay.http("POST", "/v1/account/oauth/github/start", {});
        expect(github.status).toBe(404);
        const apple = await relay.http("GET", "/v1/account/oauth/apple/callback?state=x");
        expect(apple.status).toBe(404);
      },
      { kinds: ["google"] },
    ));

  it("refuses to start with half a provider, or without the keys accounts need", () => {
    expect(() => loadConfig({ GITHUB_CLIENT_ID: "id" })).toThrow(/GITHUB_CLIENT_SECRET/u);
    const github = { GITHUB_CLIENT_ID: "id", GITHUB_CLIENT_SECRET: "secret" };
    expect(() => loadConfig(github)).toThrow(/RELAY_PUBLIC_URL/u);
    expect(() => loadConfig({ ...github, RELAY_PUBLIC_URL: "https://r.example" })).toThrow(
      /ACCOUNT_TOKEN_SEED/u,
    );
    expect(() =>
      loadConfig({
        ...github,
        RELAY_PUBLIC_URL: "https://r.example",
        ACCOUNT_TOKEN_SEED: TEST_SEED,
      }),
    ).toThrow(/ACCOUNT_ID_HMAC_KEY/u);
    expect(() =>
      loadConfig({
        ...github,
        RELAY_PUBLIC_URL: "http://r.example",
        ACCOUNT_TOKEN_SEED: TEST_SEED,
        ACCOUNT_ID_HMAC_KEY: "k".repeat(40),
      }),
    ).toThrow(/https/u);
    const config = loadConfig({
      ...github,
      RELAY_PUBLIC_URL: "https://r.example/",
      ACCOUNT_TOKEN_SEED: TEST_SEED,
      ACCOUNT_ID_HMAC_KEY: "k".repeat(40),
    });
    expect(config.accountProviders.map((p) => p.kind)).toEqual(["github"]);
    expect(config.publicUrl).toBe("https://r.example");
    expect(loadConfig({}).accountProviders).toEqual([]);
  });
});

describe("OAuth through the relay", () => {
  it.each(["google", "kinocode"])(
    "公式リレーで %s から先に登録しても会員のホスト一覧を共有する",
    (first) => {
      const official = loadConfig({
        RELAY_PUBLIC_URL: "https://relay.k3.kinocode.jp",
        ACCOUNT_TOKEN_SEED: TEST_SEED,
        ACCOUNT_ID_HMAC_KEY: "k".repeat(40),
        KINOCODE_CLIENT_ID: "k3-connect",
        KINOCODE_CLIENT_SECRET: "test-secret",
        GOOGLE_CLIENT_ID: "unused",
        GOOGLE_CLIENT_SECRET: "unused",
      });
      expect(official.accountProviders.map((p) => p.kind)).toEqual(["kinocode"]);
      return withAccounts(
        async (relay, fake) => {
          expect((await relay.http("GET", "/v1/account/providers")).json).toEqual({
            providers: ["kinocode", "google"],
          });
          const existing = first === "kinocode" ? await hostOnAccount(relay, "kinocode") : null;
          const signer = newEd25519();
          const flow = await startAppFlow(relay, "google", signer);
          const login = new URL(flow.authorizeUrl);
          expect(login.pathname).toBe("/sign_in");
          expect(login.searchParams.get("login_hint")).toBe("google");
          const next = new URL(login.searchParams.get("next")!, login);
          expect(next.origin).toBe(fake.origin);
          expect(next.pathname).toBe("/kinocode/authorize");
          const visit = await visitProvider(next.href);
          expect(visit.relayCallback).toMatch(/^\/v1\/account\/oauth\/kinocode\/callback\?/u);
          const back = await relayCallback(relay, visit.relayCallback);
          if (back.kind !== "app") throw new Error("認証に失敗しました");
          expect(back.url.searchParams.get("state")).toBe(flow.appState);
          const result = await redeemCode(relay, flow, back.url.searchParams.get("code")!);
          expect(result.status).toBe(200);
          const session = { token: String(result.json?.token), signer, use: flow.use };
          const { host } = existing ?? (await hostOnAccount(relay, "kinocode"));
          expect((await listHosts(relay, session)).json).toMatchObject({
            hosts: [{ hostId: host.hostId }],
          });
        },
        { kinds: ["kinocode"], extra: { googleViaKinocode: official.googleViaKinocode } },
      );
    },
  );

  it("signs a device in with GitHub and keeps the provider's secret to itself", () =>
    withAccounts(async (relay, fake) => {
      const device = newEd25519();
      const flow = await startAppFlow(relay, "github", device);
      const authorize = new URL(flow.authorizeUrl);
      expect(authorize.searchParams.get("redirect_uri")).toBe(
        `${PUBLIC_URL}/v1/account/oauth/github/callback`,
      );
      expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
      expect(authorize.searchParams.has("scope")).toBe(false);
      expect(flow.authorizeUrl).not.toContain("secret");
      const visit = await visitProvider(flow.authorizeUrl);
      const back = await relayCallback(relay, visit.relayCallback);
      expect(back.kind).toBe("app");
      if (back.kind !== "app") return;
      expect(`${back.url.protocol}//${back.url.host}${back.url.pathname}`).toBe(
        "k3relay://account/callback",
      );
      expect(back.url.searchParams.get("state")).toBe(flow.appState);
      // The provider's own code never reaches the app; the app gets a K3 code.
      expect(back.url.searchParams.get("code")).not.toBe(visit.query.get("code"));
      const redeemed = await redeemCode(relay, flow, back.url.searchParams.get("code") ?? "");
      expect(redeemed.status).toBe(200);
      expect(redeemed.json).toMatchObject({ use: "device" });
      expect(redeemed.text).not.toContain("gh-secret");
      // The relay checked the token was for this app, then revoked it.
      expect(fake.revokedTokens).toHaveLength(1);
      expect(fake.tokenRequests[0]?.get("client_secret")).toBe("gh-secret-DO-NOT-LOG");
    }));

  it("refuses a callback whose state it did not issue, or issued for another provider", () =>
    withAccounts(async (relay) => {
      const flow = await startAppFlow(relay, "google", newEd25519());
      const visit = await visitProvider(flow.authorizeUrl);
      const forged = visit.relayCallback.replace(/state=[^&]+/u, "state=forged-state-value-000000");
      expect((await relayCallback(relay, forged)).kind).toBe("failed");
      const crossed = visit.relayCallback.replace("/oauth/google/", "/oauth/github/");
      expect(await relayCallback(relay, crossed)).toMatchObject({ kind: "failed", status: 400 });
      // A state is single use: the crossed attempt spent it.
      expect((await relayCallback(relay, visit.relayCallback)).kind).toBe("failed");
    }));

  it("refuses a callback that names another issuer (RFC 9207)", () =>
    withAccounts(async (relay, fake) => {
      fake.redirectIss = "https://evil.example";
      const flow = await startAppFlow(relay, "google", newEd25519());
      const visit = await visitProvider(flow.authorizeUrl);
      expect((await relayCallback(relay, visit.relayCallback)).kind).toBe("failed");
      fake.redirectIss = `${fake.origin}/google`;
      const second = await startAppFlow(relay, "google", newEd25519());
      const ok = await relayCallback(
        relay,
        (await visitProvider(second.authorizeUrl)).relayCallback,
      );
      expect(ok.kind).toBe("app");
    }));

  it("uses its K3 code once, only with the app's PKCE verifier, redirect and key", () =>
    withAccounts(async (relay) => {
      const device = newEd25519();
      const pass = async () => {
        const flow = await startAppFlow(relay, "github", device);
        const back = await relayCallback(
          relay,
          (await visitProvider(flow.authorizeUrl)).relayCallback,
        );
        if (back.kind !== "app") throw new Error("no code");
        return { flow, code: back.url.searchParams.get("code") ?? "" };
      };
      const wrongVerifier = await pass();
      const bad = await redeemCode(relay, wrongVerifier.flow, wrongVerifier.code, {
        verifier: base64url(NodeCrypto.randomBytes(32)),
      });
      expect(bad).toMatchObject({ status: 400, json: { error: "invalid-grant" } });
      // The code was spent by the wrong attempt, even with the right verifier afterwards.
      expect((await redeemCode(relay, wrongVerifier.flow, wrongVerifier.code)).status).toBe(400);

      const wrongRedirect = await pass();
      expect(
        (
          await redeemCode(relay, wrongRedirect.flow, wrongRedirect.code, {
            redirect: "http://127.0.0.1:9/k3relay/account/callback",
          })
        ).status,
      ).toBe(400);

      // Someone who caught the code from `k3relay://` has neither the verifier nor the key.
      const stolen = await pass();
      const thief = newEd25519();
      const ts = relay.clock.now;
      const thiefSig = base64url(
        thief.sign(Buffer.concat([Buffer.from(stolen.code), Buffer.from(String(ts))])),
      );
      expect((await redeemCode(relay, stolen.flow, stolen.code, { sig: thiefSig })).status).toBe(
        400,
      );

      const good = await pass();
      expect((await redeemCode(relay, good.flow, good.code)).status).toBe(200);
      expect((await redeemCode(relay, good.flow, good.code)).status).toBe(400);
    }));

  it("lets the provider refuse a reused provider code, and a PKCE verifier that does not match", () =>
    withAccounts(async (relay, fake) => {
      const flow = await startAppFlow(relay, "github", newEd25519());
      const visit = await visitProvider(flow.authorizeUrl);
      expect((await relayCallback(relay, visit.relayCallback)).kind).toBe("app");
      // Replaying the provider's redirect: the relay's state is spent, so nothing is exchanged.
      const requests = fake.tokenRequests.length;
      expect((await relayCallback(relay, visit.relayCallback)).kind).toBe("failed");
      expect(fake.tokenRequests.length).toBe(requests);
      // The relay sends its own verifier; the fake checks it against the challenge.
      const sent = fake.tokenRequests.at(-1)?.get("code_verifier") ?? "";
      expect(sent).toMatch(/^[A-Za-z0-9_-]{43}$/u);
      expect(sent).not.toBe(flow.verifier);
    }));

  it("only sends codes back to the app's scheme, loopback, or listed web addresses", () => {
    const web = ["https://app.k3.example/k3relay/account/callback"];
    expect(isAllowedAppRedirect("k3relay://account/callback", "device", web)).toBe(true);
    expect(
      isAllowedAppRedirect("http://127.0.0.1:51234/k3relay/account/callback", "device", web),
    ).toBe(true);
    expect(isAllowedAppRedirect("http://[::1]:80/k3relay/account/callback", "host", web)).toBe(
      true,
    );
    expect(isAllowedAppRedirect(web[0]!, "device", web)).toBe(true);
    // A host's code must come back to the host's own machine.
    expect(isAllowedAppRedirect("k3relay://account/callback", "host", web)).toBe(false);
    expect(isAllowedAppRedirect(web[0]!, "host", web)).toBe(false);
    for (const bad of [
      "https://app.k3.example/k3relay/account/callback?x=1",
      "https://app.k3.example/k3relay/account/callback/",
      "https://evil.example/k3relay/account/callback",
      "http://127.0.0.1.evil.example:80/k3relay/account/callback",
      "http://127.0.0.1:80/other",
      "http://192.168.1.2:80/k3relay/account/callback",
      "k3relay://account/callback#x",
      "k3relayx://account/callback",
    ]) {
      expect(isAllowedAppRedirect(bad, "device", web), bad).toBe(false);
    }
  });

  it("refuses to start a flow toward a return address it does not allow", () =>
    withAccounts(async (relay) => {
      await expect(
        startAppFlow(relay, "github", newEd25519(), { redirect: "https://evil.example/cb" }),
      ).rejects.toThrow(/redirect-not-allowed/u);
      await expect(
        startAppFlow(relay, "github", newHost().signer, { use: "host" }),
      ).rejects.toThrow(/redirect-not-allowed/u);
    }));

  it("never redirects to an unregistered provider callback (the provider stops it)", async () => {
    const fake = await startFakeProvider();
    try {
      await withRelay(
        { ...accountConfig(fake, ["github"]), publicUrl: "https://relay.elsewhere" },
        async (relay) => {
          const flow = await startAppFlow(relay, "github", newEd25519());
          await expect(visitProvider(flow.authorizeUrl)).rejects.toThrow(/400/u);
        },
      );
    } finally {
      await fake.close();
    }
  });

  it("refuses a GitHub token that was issued to another app", () =>
    withAccounts(async (relay, fake) => {
      fake.githubAppClientId = "someone-elses-app";
      const flow = await startAppFlow(relay, "github", newEd25519());
      const back = await relayCallback(
        relay,
        (await visitProvider(flow.authorizeUrl)).relayCallback,
      );
      expect(back.kind).toBe("failed");
      // It is revoked all the same.
      expect(fake.revokedTokens).toHaveLength(1);
      expect(relay.logs.join("\n")).toContain("account-provider-failed");
    }));

  it("limits sign-in attempts per address", () =>
    withAccounts(
      async (relay) => {
        await startAppFlow(relay, "github", newEd25519());
        await startAppFlow(relay, "github", newEd25519());
        await expect(startAppFlow(relay, "github", newEd25519())).rejects.toThrow(/429/u);
      },
      { extra: { accountStartsPerMinutePerIp: 2 } },
    ));
});

describe("Google and Apple ID tokens", () => {
  const forged = async (
    kind: "google" | "apple",
    forge: (claims: Record<string, unknown>, header: Record<string, unknown>) => void,
    stranger = false,
  ) =>
    withAccounts(async (relay, fake) => {
      fake.forgeIdToken = forge;
      fake.signWithStrangerKey = stranger;
      const flow = await startAppFlow(relay, kind, newEd25519());
      return (await relayCallback(relay, (await visitProvider(flow.authorizeUrl)).relayCallback))
        .kind;
    });

  const kinds = ["google", "apple"] as const;

  it.each(kinds)("%s: accepts a correct ID token", async (kind) => {
    expect(await forged(kind, () => {})).toBe("app");
  });

  it.each(kinds)("%s: refuses a signature from a key outside the key set", async (kind) => {
    expect(await forged(kind, () => {}, true)).toBe("failed");
  });

  it.each(kinds)("%s: refuses the wrong aud, iss, exp, iat, nonce or sub", async (kind) => {
    expect(await forged(kind, (c) => void (c.aud = "another-client"))).toBe("failed");
    expect(
      await forged(kind, (c) => {
        c.aud = ["another-client", `${kind}-client-id`];
        c.azp = "another-client";
      }),
    ).toBe("failed");
    expect(await forged(kind, (c) => void (c.iss = "https://evil.example"))).toBe("failed");
    expect(await forged(kind, (c) => void (c.exp = (c.iat as number) - 3600))).toBe("failed");
    expect(await forged(kind, (c) => void (c.iat = (c.iat as number) + 3600))).toBe("failed");
    expect(await forged(kind, (c) => void (c.nonce = "replayed-nonce-from-another-flow"))).toBe(
      "failed",
    );
    expect(await forged(kind, (c) => void delete c.nonce)).toBe("failed");
    expect(await forged(kind, (c) => void delete c.sub)).toBe("failed");
  });

  it.each(kinds)("%s: refuses alg none, HMAC and an unknown kid", async (kind) => {
    expect(await forged(kind, (_c, h) => void (h.alg = "none"))).toBe("failed");
    expect(await forged(kind, (_c, h) => void (h.alg = "HS256"))).toBe("failed");
    expect(await forged(kind, (_c, h) => void (h.kid = "unknown-kid"))).toBe("failed");
  });

  it("asks Apple with a fresh ES256 client secret, never a stored one", () =>
    withAccounts(
      async (relay, fake) => {
        const flow = await startAppFlow(relay, "apple", newEd25519());
        await relayCallback(relay, (await visitProvider(flow.authorizeUrl)).relayCallback);
        const secret = fake.tokenRequests.at(-1)?.get("client_secret") ?? "";
        const [header = "", payload = ""] = secret.split(".");
        expect(JSON.parse(decodeBase64url(header)!.toString())).toMatchObject({ alg: "ES256" });
        expect(JSON.parse(decodeBase64url(payload)!.toString())).toMatchObject({
          iss: "TEAM123456",
          sub: "apple-client-id",
          aud: "https://appleid.apple.com",
        });
      },
      { kinds: ["apple"] },
    ));
});

describe("who an account is", () => {
  it("treats the same e-mail with a different sub as a different person", () =>
    withAccounts(async (relay, fake) => {
      fake.user = { ...fake.user, id: "google-sub-111" };
      const first = await signIn(relay, "google", newEd25519());
      fake.user = { ...fake.user, id: "google-sub-222" };
      const second = await signIn(relay, "google", newEd25519());
      const { host } = await hostOnAccount(relay, "google");
      // The host is on the second person's account (the host signed in last as sub-222).
      expect((await listHosts(relay, first)).json).toEqual({ hosts: [] });
      expect((await listHosts(relay, second)).json).toEqual({
        hosts: [
          {
            hostId: host.hostId,
            hk: base64url(host.signer.pub),
            online: false,
            hostName: null,
          },
        ],
      });
    }));

  it("keeps a GitHub person by numeric id when their login and e-mail change", () =>
    withAccounts(async (relay, fake) => {
      const { host } = await hostOnAccount(relay, "github");
      fake.user = { ...fake.user, login: "renamed-octo", email: "new@example.com", name: "New" };
      const later = await signIn(relay, "github", newEd25519());
      expect((await listHosts(relay, later)).json).toMatchObject({
        hosts: [{ hostId: host.hostId }],
      });
      // Someone who takes over the old login name has another id, and another account.
      fake.user = { ...fake.user, id: "999001", login: "kino-octo" };
      const squatter = await signIn(relay, "github", newEd25519());
      expect((await listHosts(relay, squatter)).json).toEqual({ hosts: [] });
    }));

  it("keeps the same sub at another provider apart (no linking by identifier)", () =>
    withAccounts(async (relay, fake) => {
      fake.user = { ...fake.user, id: "4242" };
      await hostOnAccount(relay, "github");
      const google = await signIn(relay, "google", newEd25519());
      expect((await listHosts(relay, google)).json).toEqual({ hosts: [] });
    }));
});

describe("account calls", () => {
  it("needs the bound key's signature: a stolen token alone does nothing", () =>
    withAccounts(async (relay) => {
      const session = await signIn(relay, "github", newEd25519());
      const thief: AccountSession = { ...session, signer: newEd25519() };
      expect((await listHosts(relay, thief)).status).toBe(401);
      expect((await listHosts(relay, session)).status).toBe(200);
    }));

  it("refuses a replayed request, a stale time and a token from another key", () =>
    withAccounts(async (relay) => {
      const session = await signIn(relay, "github", newEd25519());
      const body = accountRequestBody(relay, session, "/v1/account/hosts");
      expect((await relay.http("POST", "/v1/account/hosts", body)).status).toBe(200);
      expect((await relay.http("POST", "/v1/account/hosts", body)).status).toBe(401);
      const stale = accountRequestBody(relay, session, "/v1/account/hosts", {}, [], {});
      relay.clock.now += 5 * 60_000;
      expect((await relay.http("POST", "/v1/account/hosts", stale)).status).toBe(401);
      relay.clock.now -= 5 * 60_000;
      // Signed for one path, sent to another.
      const moved = accountRequestBody(relay, session, "/v1/account/hosts");
      expect((await relay.http("POST", "/v1/account/delete", moved)).status).toBe(401);
    }));

  it("refuses a token the relay did not sign, and an expired one", () =>
    withAccounts(async (relay) => {
      const session = await signIn(relay, "github", newEd25519());
      const other = new AccountTokens(Buffer.alloc(32, 9));
      const payload = JSON.parse(
        decodeBase64url(session.token.split(".")[1])!.toString(),
      ) as Record<string, unknown>;
      const forged = other.sign(payload as never);
      expect((await listHosts(relay, { ...session, token: forged })).status).toBe(401);
      relay.clock.now += 61 * 60_000;
      expect((await listHosts(relay, session)).status).toBe(401);
    }));

  it("keeps a device signed in by renewal while it comes back, never for a host", () =>
    withAccounts(
      async (relay) => {
        const session = await signIn(relay, "github", newEd25519());
        // A relay clock behind the issuer must not make the client discard a valid session.
        relay.clock.now -= 10 * 60_000;
        expect((await accountCall(relay, session, "/v1/account/token/renew")).json).toEqual({
          error: "unauthorized",
        });
        relay.clock.now += 10 * 60_000;
        // Expired overnight: the bound key still renews it.
        relay.clock.now += 10 * 60 * 60_000;
        expect((await listHosts(relay, session)).status).toBe(401);
        const renewed = await accountCall(relay, session, "/v1/account/token/renew");
        expect(renewed.status).toBe(200);
        const fresh: AccountSession = { ...session, token: String(renewed.json?.token) };
        expect((await listHosts(relay, fresh)).status).toBe(200);
        // A stolen token alone does not renew.
        const thief: AccountSession = { ...session, signer: newEd25519() };
        expect((await accountCall(relay, thief, "/v1/account/token/renew")).status).toBe(401);
        // Coming back within the window keeps it going, past a day since the sign-in.
        relay.clock.now += 20 * 60 * 60_000;
        const again = await accountCall(relay, fresh, "/v1/account/token/renew");
        expect(again.status).toBe(200);
        const latest: AccountSession = { ...session, token: String(again.json?.token) };
        // Away longer than the window: sign in again, and the relay says that is why.
        relay.clock.now += 26 * 60 * 60_000;
        const gone = await accountCall(relay, latest, "/v1/account/token/renew");
        expect(gone.status).toBe(401);
        expect(gone.json).toEqual({ error: "session-expired" });
        // A request the relay cannot check (here, a stale time) is not a reason to sign out.
        const current = await signIn(relay, "github", newEd25519());
        const stale = accountRequestBody(relay, current, "/v1/account/hosts", {}, [], {
          ts: relay.clock.now - 10 * 60_000,
        });
        expect((await relay.http("POST", "/v1/account/hosts", stale)).json).toEqual({
          error: "unauthorized",
        });
        const { hostSession } = await hostOnAccount(relay);
        expect((await accountCall(relay, hostSession, "/v1/account/token/renew")).status).toBe(403);
      },
      { extra: { accountRenewMaxAgeMs: 24 * 60 * 60_000 } },
    ));

  it("lets a host add itself, only once registered, and never list hosts", () =>
    withAccounts(async (relay) => {
      const host = newHost();
      const hostSession = await signIn(relay, "github", host.signer, {
        use: "host",
        redirect: "http://127.0.0.1:3773/k3relay/account/callback",
      });
      expect((await accountCall(relay, hostSession, "/v1/account/hosts/add")).status).toBe(409);
      await registerHost(relay, host);
      expect((await accountCall(relay, hostSession, "/v1/account/hosts/add")).json).toEqual({
        hostId: host.hostId,
      });
      expect((await listHosts(relay, hostSession)).status).toBe(403);
      expect((await hostTicket(relay, hostSession, host.hostId, newEd25519())).status).toBe(403);
      // A device session cannot add hosts.
      const device = await signIn(relay, "github", newEd25519());
      expect((await accountCall(relay, device, "/v1/account/hosts/add")).status).toBe(403);
    }));

  it("caps the hosts on one account", () =>
    withAccounts(
      async (relay) => {
        await hostOnAccount(relay);
        await hostOnAccount(relay);
        const host = newHost();
        await registerHost(relay, host);
        const session = await signIn(relay, "github", host.signer, {
          use: "host",
          redirect: "http://127.0.0.1:3773/k3relay/account/callback",
        });
        expect(await accountCall(relay, session, "/v1/account/hosts/add")).toMatchObject({
          status: 429,
          json: { error: "limit" },
        });
      },
      { extra: { maxHostsPerAccount: 2 } },
    ));

  it("never shows another person's hosts, nor hands out tickets for them", () =>
    withAccounts(async (relay, fake) => {
      fake.user = { ...fake.user, id: "100" };
      const { host: mine } = await hostOnAccount(relay);
      fake.user = { ...fake.user, id: "200" };
      const { host: theirs } = await hostOnAccount(relay);
      fake.user = { ...fake.user, id: "100" };
      const me = await signIn(relay, "github", newEd25519());
      expect((await listHosts(relay, me)).json).toEqual({
        hosts: [
          {
            hostId: mine.hostId,
            hk: base64url(mine.signer.pub),
            online: false,
            hostName: null,
          },
        ],
      });
      expect((await hostTicket(relay, me, theirs.hostId, newEd25519())).status).toBe(404);
      expect((await hostTicket(relay, me, mine.hostId, newEd25519())).status).toBe(200);
    }));

  it("binds a host ticket only to a device key that signed for it", () =>
    withAccounts(async (relay) => {
      const { host } = await hostOnAccount(relay);
      const session = await signIn(relay, "github", newEd25519());
      const deviceKey = newP256();
      const response = await accountCall(
        relay,
        session,
        "/v1/account/hosts/token",
        {
          hostId: host.hostId,
          dalg: deviceKey.alg,
          dk: base64url(deviceKey.pub),
          dsig: base64url(newP256().sign(Buffer.from("not this"))),
        },
        ["hostId", "dalg", "dk", "dsig"],
      );
      expect(response.status).toBe(401);
      const ok = await hostTicket(relay, session, host.hostId, deviceKey);
      expect(ok.status).toBe(200);
      const claims = JSON.parse(
        decodeBase64url(String(ok.json?.token).split(".")[1])!.toString(),
      ) as Record<string, unknown>;
      expect(claims).toMatchObject({
        typ: "host-access",
        aud: host.hostId,
        cnf: deviceIdOf(deviceKey.alg, deviceKey.pub),
      });
      expect(ok.json?.hk).toBe(base64url(host.signer.pub));
    }));

  it("deletes the account and everything on it, from a signed-in device", () =>
    withAccounts(async (relay) => {
      const { host } = await hostOnAccount(relay);
      const session = await signIn(relay, "github", newEd25519());
      expect((await accountCall(relay, session, "/v1/account/delete")).json).toEqual({ ok: true });
      expect((await listHosts(relay, session)).status).toBe(401);
      expect(relay.relay.store.accountHostIds("x".repeat(32))).toEqual([]);
      // The host itself stays registered; only the account's list is gone.
      expect(relay.relay.store.getHost(host.hostId)).toBeDefined();
      const again = await signIn(relay, "github", newEd25519());
      expect((await listHosts(relay, again)).json).toEqual({ hosts: [] });
    }));

  it("lets a device take a host off its list, and a host only itself", () =>
    withAccounts(async (relay) => {
      const { host, hostSession } = await hostOnAccount(relay);
      const { host: other } = await hostOnAccount(relay);
      expect(
        (
          await accountCall(relay, hostSession, "/v1/account/hosts/remove", {
            hostId: other.hostId,
          })
        ).status,
      ).toBe(403);
      const device = await signIn(relay, "github", newEd25519());
      expect(
        (await accountCall(relay, device, "/v1/account/hosts/remove", { hostId: host.hostId }))
          .json,
      ).toEqual({ ok: true });
      expect((await listHosts(relay, device)).json).toMatchObject({
        hosts: [{ hostId: other.hostId }],
      });
    }));
});

/** Knocks with `?account=1` and the ticket, as the client does. */
async function knock(
  relay: TestRelay,
  host: TestHost,
  deviceKey: Signer,
  token: string,
  options: { signWith?: Signer; hostIdInSig?: string } = {},
) {
  const peer = await open(relay.wsUrl(`/v1/client/${host.hostId}?account=1`));
  const challenge = await peer.json();
  const nonce = Buffer.from(String(challenge.nonce), "base64url");
  const deviceId = deviceIdOf(deviceKey.alg, deviceKey.pub);
  const sig = (options.signWith ?? deviceKey).sign(
    signingInput(ACCOUNT_LABELS.client, options.hostIdInSig ?? host.hostId, deviceId, nonce),
  );
  await peer.send(
    JSON.stringify({
      type: "auth",
      alg: deviceKey.alg,
      dk: base64url(deviceKey.pub),
      token,
      sig: base64url(sig),
    }),
  );
  return peer;
}

describe("the account knock", () => {
  it("opens an anonymous session to the host, which decides; no grant is involved", () =>
    withAccounts(async (relay) => {
      const { host } = await hostOnAccount(relay);
      const control = await connectControl(relay, host);
      const session = await signIn(relay, "github", newEd25519());
      const deviceKey = newEd25519();
      const ticket = await hostTicket(relay, session, host.hostId, deviceKey);
      const peer = await knock(relay, host, deviceKey, String(ticket.json?.token));
      const opened = await control.peer.json();
      expect(opened).toMatchObject({
        type: "session-open",
        kind: "account",
        deviceId: deviceIdOf(deviceKey.alg, deviceKey.pub),
      });
      const data = await open(
        relay.wsUrl(`/v1/host/data/${String(opened.sessionId)}?t=${String(opened.token)}`),
      );
      expect(await peer.json()).toEqual({ type: "accepted" });
      await peer.send(Buffer.from("e2e hello"));
      expect((await data.next()).data.toString()).toBe("e2e hello");
      // The ticket does not work as a grant on the normal entrance.
      const normal = await open(relay.wsUrl(`/v1/client/${host.hostId}`));
      await normal.json();
      await normal.send(
        JSON.stringify({
          type: "auth",
          alg: deviceKey.alg,
          dk: base64url(deviceKey.pub),
          grant: ticket.json?.token,
          sig: base64url(deviceKey.sign(signingInput(LABELS.client, host.hostId, "x", "y"))),
        }),
      );
      expect((await normal.closed).code).toBe(4401);
      peer.close();
      await data.closed;
      const ends = relay.relay.metrics.snapshot().accountDisconnects;
      expect(Object.keys(ends)).toEqual([expect.stringMatching(/^client\.peer-closed\./u)]);
      expect(Object.values(ends)).toEqual([1]);
    }));

  it("refuses a ticket for another host, another key, a wrong signature, or a removed host", () =>
    withAccounts(async (relay) => {
      const { host } = await hostOnAccount(relay);
      const { host: second } = await hostOnAccount(relay);
      await connectControl(relay, host);
      await connectControl(relay, second);
      const session = await signIn(relay, "github", newEd25519());
      const deviceKey = newEd25519();
      const ticket = String((await hostTicket(relay, session, host.hostId, deviceKey)).json?.token);
      const refused = async (peer: Awaited<ReturnType<typeof knock>>) => (await peer.closed).code;
      expect(await refused(await knock(relay, second, deviceKey, ticket))).toBe(4401);
      expect(await refused(await knock(relay, host, newEd25519(), ticket))).toBe(4401);
      expect(
        await refused(await knock(relay, host, deviceKey, ticket, { signWith: newEd25519() })),
      ).toBe(4401);
      expect(
        await refused(await knock(relay, host, deviceKey, ticket, { hostIdInSig: second.hostId })),
      ).toBe(4401);
      expect(await refused(await knock(relay, host, deviceKey, session.token))).toBe(4401);
      relay.clock.now += 6 * 60_000;
      expect(await refused(await knock(relay, host, deviceKey, ticket))).toBe(4401);
      relay.clock.now -= 6 * 60_000;
      await accountCall(relay, session, "/v1/account/hosts/remove", { hostId: host.hostId });
      expect(await refused(await knock(relay, host, deviceKey, ticket))).toBe(4401);
    }));

  it("limits knocks per host", () =>
    withAccounts(
      async (relay) => {
        const { host } = await hostOnAccount(relay);
        for (let i = 0; i < 2; i += 1) {
          const peer = await open(relay.wsUrl(`/v1/client/${host.hostId}?account=1`));
          peer.close();
          await peer.closed;
        }
        expect(await tryOpen(relay.wsUrl(`/v1/client/${host.hostId}?account=1`))).toEqual({
          status: 429,
        });
      },
      { extra: { accountAdmissionsPerHostPerHour: 2 } },
    ));

  it("answers an unknown host like a missing one", () =>
    withAccounts(async (relay) => {
      expect(await tryOpen(relay.wsUrl(`/v1/client/${"a".repeat(32)}?account=1`))).toEqual({
        status: 404,
      });
    }));
});

describe("the account key", () => {
  it("is published for hosts, and is not a K3 key", () =>
    withAccounts(async (relay) => {
      const known = await relay.http("GET", "/.well-known/k3-relay");
      const tokens = new AccountTokens(decodeBase64url(TEST_SEED, 32)!);
      expect(known.json?.accounts).toEqual({
        providers: ["kinocode", "github", "google", "apple"],
        issuer: PUBLIC_URL,
        key: base64url(tokens.publicKey),
      });
    }));

  it("キノコードの API 交換コードはログインを完了したホストだけに返す", () =>
    withAccounts(async (relay) => {
      for (const use of ["host", "device"] as const) {
        const flow = await startAppFlow(
          relay,
          "kinocode",
          newEd25519(),
          use === "host"
            ? { use, redirect: "http://127.0.0.1:3773/k3relay/account/callback" }
            : { use },
        );
        const visit = await visitProvider(flow.authorizeUrl);
        const callback = await relayCallback(relay, visit.relayCallback);
        if (callback.kind !== "app") throw new Error("ログイン失敗");
        expect(callback.url.searchParams.has("apiGrant")).toBe(false);
        const result = await redeemCode(relay, flow, callback.url.searchParams.get("code")!);
        expect(result.status).toBe(200);
        expect(result.json?.apiGrant).toBe(use === "host" ? "g".repeat(43) : undefined);
      }
    }));
  it("supports Kinocode OIDC sign-in", () =>
    withAccounts(async (relay) => {
      const device = newEd25519();
      const session = await signIn(relay, "kinocode", device);
      expect(session.use).toBe("device");
      expect((await listHosts(relay, session)).json).toEqual({ hosts: [] });
    }));
});

describe("unattended host enrollment requests", () => {
  const hostSigned = (
    relay: TestRelay,
    host: TestHost,
    path: string,
    params: Record<string, string>,
    order: ReadonlyArray<string>,
    extra: Record<string, unknown> = {},
  ) => {
    const ts = relay.clock.now;
    const nonce = base64url(NodeCrypto.randomBytes(16));
    const hk = base64url(host.signer.pub);
    const values = order.map((k) => params[k] ?? "");
    const sig = base64url(
      host.signer.sign(
        Buffer.concat(
          [ACCOUNT_LABELS.hostRequest, path, String(ts), nonce, ...values, host.hostId, hk].map(
            (part) => {
              const bytes = Buffer.from(part, "utf8");
              const prefix = Buffer.alloc(4);
              prefix.writeUInt32BE(bytes.length, 0);
              return Buffer.concat([prefix, bytes]);
            },
          ),
        ),
      ),
    );
    return relay.http("POST", path, {
      alg: "ed25519",
      hostId: host.hostId,
      hk,
      ts,
      nonce,
      sig,
      ...params,
      ...extra,
    });
  };

  const openPeer = async (
    relay: TestRelay,
    host: TestHost,
    other: TestHost,
    ownerId: string,
    control: Awaited<ReturnType<typeof connectControl>>,
  ) => {
    const session = await open(relay.wsUrl("/v1/client/" + host.hostId + "?peer=1"));
    const nonce = Buffer.from(String((await session.json()).nonce), "base64url");
    await session.send(
      JSON.stringify({
        type: "auth",
        alg: "ed25519",
        dk: base64url(other.signer.pub),
        token: ownerId,
        sig: base64url(
          other.signer.sign(signingInput("k3relay-v1/peer", host.hostId, ownerId, nonce)),
        ),
      }),
    );
    const opened = await control.peer.json();
    expect(opened.kind).toBe("peer");
    const data = await open(
      relay.wsUrl("/v1/host/data/" + String(opened.sessionId) + "?t=" + String(opened.token)),
    );
    expect(await session.json()).toEqual({ type: "accepted" });
    return { session, data };
  };

  it.each(["block", "delete", "relogin"] as const)(
    "接続中の端末間通信をすぐに取り消す %s",
    (reason) =>
      withAccounts(async (relay) => {
        const { host } = await hostOnAccount(relay);
        const { host: other, hostSession } = await hostOnAccount(relay);
        const device = await signIn(relay, "github", newEd25519());
        const { sub: ownerId } = JSON.parse(
          Buffer.from(device.token.split(".")[1]!, "base64url").toString(),
        ) as { sub: string };
        const control = await connectControl(relay, host);
        const { session, data } = await openPeer(relay, host, other, ownerId, control);
        if (reason === "relogin") {
          const before = relay.relay.store.accountHostMemberships(ownerId).get(other.hostId);
          expect((await accountCall(relay, hostSession, "/v1/account/hosts/add")).status).toBe(200);
          expect(relay.relay.store.accountHostMemberships(ownerId).get(other.hostId)).not.toBe(
            before,
          );
        } else if (reason === "block") {
          relay.relay.store.blockHost(other.hostId, relay.clock.now);
          relay.relay.syncBlocked();
        } else {
          expect((await accountCall(relay, device, "/v1/account/delete")).status).toBe(200);
        }
        expect((await session.closed).code).toBe(4403);
        await data.closed;
      }),
  );

  it("lists only the signed host's account and scopes device pairings to that host", () =>
    withAccounts(async (relay, fake) => {
      const { host } = await hostOnAccount(relay);
      const { host: other } = await hostOnAccount(relay);
      const device = await signIn(relay, "github", newEd25519());
      const { sub: ownerId } = JSON.parse(
        Buffer.from(device.token.split(".")[1]!, "base64url").toString(),
      ) as { sub: string };
      const list = (h: TestHost) =>
        hostSigned(relay, h, "/v1/account/directory", { ownerId }, ["ownerId"]);
      const key = newEd25519();
      await hostTicket(relay, device, host.hostId, key);
      expect((await list(host)).json?.devices).toEqual([
        { alias: expect.any(String), deviceId: null },
      ]);
      const control = await connectControl(relay, host);
      await control.peer.send(
        JSON.stringify({
          type: "grant-register",
          grant: grantFor(host, key, relay.clock.now),
          dk: base64url(key.pub),
        }),
      );
      await barrier(control);
      const revoked = newEd25519();
      await hostTicket(relay, device, host.hostId, revoked);
      relay.relay.store.upsertRevocation(
        host.hostId,
        deviceIdOf(revoked.alg, revoked.pub),
        relay.clock.now,
        "test",
        relay.clock.now,
      );
      await control.peer.send(
        JSON.stringify({
          type: "grant-register",
          grant: grantFor(host, revoked, relay.clock.now),
          dk: base64url(revoked.pub),
        }),
      );
      await barrier(control);
      await hostTicket(relay, device, host.hostId, newEd25519());
      fake.user = { ...fake.user, id: "99999" };
      const { host: stranger } = await hostOnAccount(relay);
      expect((await list(stranger)).status).toBe(403);
      const peers = (caller: TestHost) =>
        hostSigned(relay, caller, "/v1/account/peers", { ownerId }, ["ownerId"]);
      expect((await peers(stranger)).status).toBe(403);
      expect((await peers(other)).json?.hosts).toEqual([
        {
          hostId: host.hostId,
          hk: base64url(host.signer.pub),
          membership: expect.stringMatching(/^[A-F0-9]{64}$/u),
          hostName: null,
          online: true,
        },
      ]);
      const { session, data } = await openPeer(relay, host, other, ownerId, control);
      const result = await list(host);
      expect(result.json?.hosts).toHaveLength(2);
      expect(result.json?.devices).toEqual([
        { alias: expect.any(String), deviceId: deviceIdOf(key.alg, key.pub) },
      ]);
      expect((await list(other)).json?.devices).toEqual([
        { alias: expect.any(String), deviceId: null },
      ]);
      await accountCall(relay, device, "/v1/account/hosts/remove", { hostId: host.hostId });
      expect((await list(host)).status).toBe(403);
      expect((await session.closed).code).toBe(4403);
      await data.closed;
      expect((await peers(host)).status).toBe(403);
      expect((await peers(other)).json?.hosts).toEqual([]);
      const signedLeave = accountRequestBody(relay, device, "/v1/account/device/leave");
      relay.clock.now += 61 * 60_000;
      expect((await list(other)).json?.devices).toHaveLength(1);
      expect((await relay.http("POST", "/v1/account/device/leave", signedLeave)).status).toBe(200);
      expect((await list(other)).json?.devices).toEqual([]);
      expect((await accountCall(relay, device, "/v1/account/token/renew")).status).toBe(401);
      const leave = (h: TestHost) =>
        hostSigned(relay, h, "/v1/account/directory/leave", { ownerId }, ["ownerId"]);
      expect((await leave(stranger)).status).toBe(403);
      expect((await leave(other)).status).toBe(200);
      expect((await list(other)).status).toBe(403);
    }));

  it("completes create -> list -> approve (hk-bound) -> poll -> claim (single use) with zero PII persisted", async () => {
    await withAccounts(async (relay) => {
      const device = newEd25519();
      const deviceSession = await signIn(relay, "kinocode", device);
      const tokenPayload = JSON.parse(
        Buffer.from(deviceSession.token.split(".")[1]!, "base64url").toString("utf8"),
      ) as { sub: string };
      const ownerId = tokenPayload.sub;

      const host = newHost();
      await registerHost(relay, host);

      const created = await hostSigned(
        relay,
        host,
        "/v1/account/host-requests/create",
        { ownerId },
        ["ownerId"],
        { hint: { hostName: "gpu-box-01", platform: "linux", arch: "x64", version: "1.0.0" } },
      );
      expect(created.status).toBe(200);
      const requestId = String(created.json?.requestId);
      const hk = base64url(host.signer.pub);
      const expectedCode = hostRequestConfirmationCode(
        requestId,
        ownerId,
        host.hostId,
        host.signer.pub,
      );
      expect(created.json?.confirmationCode).toBe(expectedCode);

      const listed = await accountCall(relay, deviceSession, "/v1/account/host-requests");
      expect(listed.status).toBe(200);
      expect(listed.json?.requests).toEqual([
        expect.objectContaining({
          requestId,
          hostId: host.hostId,
          hk,
          status: "pending",
          confirmationCode: expectedCode,
          hostName: "gpu-box-01",
          platform: "linux",
          arch: "x64",
          version: "1.0.0",
        }),
      ]);

      // Wrong hk cannot approve.
      const wrongHk = base64url(newEd25519().pub);
      const mismatch = await accountCall(
        relay,
        deviceSession,
        "/v1/account/host-requests/approve",
        { requestId, hk: wrongHk },
        ["requestId", "hk"],
      );
      expect(mismatch.status).toBe(409);

      const approved = await accountCall(
        relay,
        deviceSession,
        "/v1/account/host-requests/approve",
        { requestId, hk },
        ["requestId", "hk"],
      );
      expect(approved.status).toBe(200);

      const polled = await hostSigned(
        relay,
        host,
        "/v1/account/host-requests/poll",
        { requestId },
        ["requestId"],
      );
      expect(polled.status).toBe(200);
      expect(polled.json?.status).toBe("approved");

      const claimed = await hostSigned(
        relay,
        host,
        "/v1/account/host-requests/claim",
        { requestId },
        ["requestId"],
      );
      expect(claimed.status).toBe(200);
      expect(claimed.json?.accountId).toBe(ownerId);
      expect("token" in (claimed.json ?? {})).toBe(false);

      // Even a signed-in host session (use: "host") cannot list/approve/reject host requests or delete accounts.
      const hostSession = await signIn(relay, "kinocode", host.signer, {
        use: "host",
        redirect: "http://127.0.0.1:3773/k3relay/account/callback",
      });
      for (const forbiddenPath of ["/v1/account/host-requests", "/v1/account/delete"] as const) {
        const res = await accountCall(relay, hostSession, forbiddenPath);
        expect(res.status).toBe(403);
      }
      const approveAsHost = await accountCall(
        relay,
        hostSession,
        "/v1/account/host-requests/approve",
        { requestId, hk },
        ["requestId", "hk"],
      );
      expect(approveAsHost.status).toBe(403);

      // Single-use: a second claim is rejected.
      const secondClaim = await hostSigned(
        relay,
        host,
        "/v1/account/host-requests/claim",
        { requestId },
        ["requestId"],
      );
      expect(secondClaim.status).toBe(409);

      // The host is now listed on the account.
      const hosts = await listHosts(relay, deviceSession);
      expect(hosts.json?.hosts).toEqual([
        { hostId: host.hostId, hk, online: false, hostName: null },
      ]);
    });
  });

  it("reports ephemeral online state and host label from live control connections only", () =>
    withAccounts(async (relay) => {
      const { host, hostSession } = await hostOnAccount(relay);
      const device = await signIn(relay, "github", newEd25519());
      expect((await listHosts(relay, device)).json).toEqual({
        hosts: [
          {
            hostId: host.hostId,
            hk: base64url(host.signer.pub),
            online: false,
            hostName: null,
          },
        ],
      });

      const control = await connectControl(relay, host);
      await control.peer.send(JSON.stringify({ type: "host-label", hostName: "  Studio Mac\n" }));
      // Wait for the control message to be processed by round-tripping an invalid control error.
      await control.peer.send(JSON.stringify({ type: "host-label", hostName: 123 }));
      expect(await control.peer.json()).toEqual({ type: "error", code: "invalid-host-label" });

      expect((await listHosts(relay, device)).json).toEqual({
        hosts: [
          {
            hostId: host.hostId,
            hk: base64url(host.signer.pub),
            online: true,
            hostName: "Studio Mac",
          },
        ],
      });

      // Removing the last account association clears the in-memory host label on the live control.
      expect(
        (await accountCall(relay, device, "/v1/account/hosts/remove", { hostId: host.hostId }))
          .status,
      ).toBe(200);
      expect((await accountCall(relay, hostSession, "/v1/account/hosts/add")).status).toBe(200);
      expect((await listHosts(relay, device)).json).toEqual({
        hosts: [
          {
            hostId: host.hostId,
            hk: base64url(host.signer.pub),
            online: true,
            hostName: null,
          },
        ],
      });

      control.peer.close();
      await control.peer.closed;
      expect((await listHosts(relay, device)).json).toEqual({
        hosts: [
          {
            hostId: host.hostId,
            hk: base64url(host.signer.pub),
            online: false,
            hostName: null,
          },
        ],
      });
    }));

  it("supports reject, cancel, and expiry enforcement", async () => {
    await withAccounts(async (relay) => {
      const deviceSession = await signIn(relay, "kinocode", newEd25519());
      const ownerId = (
        JSON.parse(
          Buffer.from(deviceSession.token.split(".")[1]!, "base64url").toString("utf8"),
        ) as { sub: string }
      ).sub;

      const host1 = newHost();
      await registerHost(relay, host1);
      const r1 = await hostSigned(relay, host1, "/v1/account/host-requests/create", { ownerId }, [
        "ownerId",
      ]);
      const req1 = String(r1.json?.requestId);
      const rejected = await accountCall(
        relay,
        deviceSession,
        "/v1/account/host-requests/reject",
        { requestId: req1 },
        ["requestId"],
      );
      expect(rejected.status).toBe(200);
      expect(
        (
          await hostSigned(relay, host1, "/v1/account/host-requests/poll", { requestId: req1 }, [
            "requestId",
          ])
        ).json?.status,
      ).toBe("rejected");

      const host2 = newHost();
      await registerHost(relay, host2);
      const r2 = await hostSigned(relay, host2, "/v1/account/host-requests/create", { ownerId }, [
        "ownerId",
      ]);
      const req2 = String(r2.json?.requestId);
      const cancelled = await hostSigned(
        relay,
        host2,
        "/v1/account/host-requests/cancel",
        { requestId: req2 },
        ["requestId"],
      );
      expect(cancelled.status).toBe(200);
      expect(cancelled.json?.status).toBe("cancelled");

      const host3 = newHost();
      await registerHost(relay, host3);
      const r3 = await hostSigned(relay, host3, "/v1/account/host-requests/create", { ownerId }, [
        "ownerId",
      ]);
      const req3 = String(r3.json?.requestId);
      relay.clock.now += 20 * 60_000;
      const pollExpired = await hostSigned(
        relay,
        host3,
        "/v1/account/host-requests/poll",
        { requestId: req3 },
        ["requestId"],
      );
      expect(pollExpired.json?.status).toBe("expired");
    });
  });
});
