# T3 Connect setup

Deployment and client configuration for T3 Connect. See [T3 Connect](../internals/06_t3-connect.md) for trust boundaries and [infra/relay/README.md](../../infra/relay/README.md#deployment) for relay provisioning.

## Public application configuration

T3 Connect is disabled in a fresh clone. Copy `.env.example` to `.env` for production, or set these public identifiers in `.env` / `.env.local` (process env > `.env.local` > `.env`):

```dotenv
K3CODE_CLERK_PUBLISHABLE_KEY=<publishable key>
K3CODE_CLERK_JWT_TEMPLATE=<JWT template name>
K3CODE_CLERK_CLI_OAUTH_CLIENT_ID=<public OAuth application client ID>
K3CODE_RELAY_URL=https://relay.example.com
```

`CLERK_SECRET_KEY` belongs only in relay secrets, never in client config. Client and bundled-server builds embed these values at build time; EAS preview/production environments need the publishable key, JWT template, and relay URL.

## Clerk setup

### CLI OAuth application

Create a public OAuth application in Clerk (authorization code + PKCE):

1. Redirect URI: `http://127.0.0.1:34338/callback`
2. Scopes: `openid`, `profile`, `email`, `offline_access`
3. Enable **Device authorization grant** (required for headless/SSH login; Clerk enables it per account on request).
4. Set `K3CODE_CLERK_CLI_OAUTH_CLIENT_ID` to its public client ID.

### JWT template

Create a Clerk JWT template named `t3-relay` with `{ "aud": "t3-code-relay" }`. Set `K3CODE_CLERK_JWT_TEMPLATE=t3-relay` on clients and `CLERK_JWT_AUDIENCE=t3-code-relay` on the relay.

### Desktop OAuth redirects

Enable Clerk's Native API, add `k3code-dev://app/` and `k3code://app/` to the SSO redirect allowlist, and add `k3code-dev://app` and `k3code://app` to `allowed_origins` via `PATCH https://api.clerk.com/v1/instance` (preserving existing entries).

### Android native sign-in redirects

In Clerk **Native applications > Allowlist for mobile SSO redirect**, allow each variant's callback:

| Variant     | Callback                                      |
| ----------- | --------------------------------------------- |
| Development | `clerk://jp.kinocode.k3code.dev.callback`     |
| Preview     | `clerk://jp.kinocode.k3code.preview.callback` |
| Production  | `clerk://jp.kinocode.k3code.callback`         |

### Restricting sign-ups

Use Clerk's allowlist or Restricted mode for new sign-ups (an enabled empty allowlist blocks all sign-ups). Ban the account in Clerk to revoke existing sessions.

### Account deletion webhook

Under Clerk **Webhooks**, add an endpoint at `https://<relay domain>/v1/webhooks/clerk` subscribed to `user.deleted`, and set its signing secret as `CLERK_WEBHOOK_SIGNING_SECRET` on the relay. Deleting a user in Clerk then records the deletion, and the relay's five-minute cron tears down their managed tunnels and deletes their relay rows, retrying until a pass succeeds after the user's relay tokens have expired. Each deletion is a row in `relay_account_deletions`: pending while `completed_at` is null (`attempts` climbing means it keeps failing), then kept as the record of which account was deleted and when. Before restoring the relay database from a backup, export `relay_account_deletions`: the backup may predate some requests. After the restore, insert the exported rows that are missing, then set `completed_at` back to null on every row so the restored data is deleted again. Without the secret the route answers 404.

Each deletion whose `user.deleted` event carries the user's primary email address gets a notice once it completes, saying the account's data will be gone within 30 days. The address is kept in `notify_email` only until then. The relay sends through Cloudflare Email Sending from `noreply@mail.<RELAY_API_ZONE_NAME>`. The `prod` stage creates that sending subdomain, and every other stage sends from it, so those stages can send only after `prod` has deployed it. A notice that keeps failing is retried on each sweep and given up after a day; `notify_email` is cleared either way.

## Android FCM push setup

The relay sends Android push notifications directly via FCM HTTP v1 (no Expo Push account required):

1. Register each Android package (`jp.kinocode.k3code.{dev,preview}` / `jp.kinocode.k3code`) in Firebase and download `google-services.json`.
2. Pass `K3CODE_ANDROID_GOOGLE_SERVICES_FILE=/abs/path/google-services.json` when prebuilding/building locally or as an EAS file variable (available to fingerprint generation as well).
3. Enable the FCM API and store the Firebase service-account JSON only in the relay's `FCM_SERVICE_ACCOUNT` secret (never in EAS app env or the repo). Set `APNS_ENABLED=false` for an Android-only relay stage.
4. For local smoke/watch verification without deploying a relay, use `vp run push:android:smoke` and `vp run push:android:watch` from `infra/relay`.

## Android release signing

`expo prebuild` signs release builds with the debug key. An app shipped with it can never be updated by a build signed with a real key, so the production variant (`APP_VARIANT=production`) refuses to build a release without one. Keep the keystore outside the repo and back it up: losing it ends updates for installed apps.

Set these when running `gradlew app:assembleRelease` (or `bundleRelease`): `K3CODE_ANDROID_KEYSTORE_FILE` (absolute path), `K3CODE_ANDROID_KEYSTORE_PASSWORD`, `K3CODE_ANDROID_KEY_ALIAS`, `K3CODE_ANDROID_KEY_PASSWORD`. `K3CODE_ALLOW_DEBUG_SIGNED_RELEASE=1` allows a throwaway build with the debug key. The plugin is `apps/mobile/plugins/withAndroidReleaseSigning.cjs`.

After changing the key, put its SHA-256 (`keytool -list -v -keystore <file>`) in `apps/web/public/.well-known/assetlinks.json` for that package, or Android App Links verification fails. With Play App Signing, add Google's app-signing certificate fingerprint as well.

## Desktop passkeys

For a signed macOS build (`jp.kinocode.k3code`):

1. Create an explicit macOS App ID with **Associated Domains** and a matching distribution provisioning profile.
2. In Clerk Native API settings, add an iOS app with the same Apple Team ID and bundle ID, and verify `https://<frontend-api>/.well-known/apple-app-site-association` includes `<TEAM_ID>.jp.kinocode.k3code`.
3. Configure signing per [Apple signing and notarization](./03_release.md#apple-signing-and-notarization-macos). Local signed builds use `K3CODE_APPLE_TEAM_ID`, `K3CODE_MACOS_PROVISIONING_PROFILE`, and optionally `K3CODE_CLERK_PASSKEY_RP_DOMAINS`. Bump the build version after changing Associated Domains so macOS refreshes cached Shared Web Credentials.

Unsigned `dev:desktop` cannot exercise passkeys. For renderer HMR with passkeys, launch an installed signed build against `vp run dev:web`:

```sh
VITE_DEV_SERVER_URL=http://127.0.0.1:5733 K3CODE_PORT=13773 \
  "/Applications/K3 Code (Alpha).app/Contents/MacOS/K3 Code (Alpha)"
```
