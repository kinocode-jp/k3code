# Environment authentication

The environment issues its own sessions and enforces their capabilities. Cloud identity and relay
credentials belong to a separate trust boundary, described in [T3 Connect](./06_t3-connect.md). A relay
token is never an environment login. See [SECURITY.md](../../SECURITY.md) for the overall threat
model.

## Scoped sessions and delegation

- **Narrowing only.** Pairing delegates a set of scopes. Exchanging a bootstrap credential can
  narrow a grant, never widen it. Creating another pairing link requires both `access:write` and
  every scope being delegated. Client labels and device metadata have no authorization role.
- **Why the default grant includes management scopes.** `terminal:operate` and
  `orchestration:operate` already grant OS-user execution (which can invoke `t3 auth session issue`),
  so withholding access or relay management from the default grant would not be a real boundary.
  Narrower clients receive explicit scopes.
- **No recoverable secrets in read models.** Only the creation response returns a raw pairing
  credential; access listings expose metadata only.
- **DPoP binding.** Browser cookies, bearer tokens, and DPoP tokens share the scoped session model.
  DPoP binds tokens to a client proof key; an invalid proof must fail rather than fall back to
  bearer auth. Plain paired DPoP sessions renew in place so live sockets and Sharing & access rows
  stay stable; T3 Connect, CLI, and desktop sessions never self-renew so revoking/unlinking cuts
  them off.
- **WebSocket tickets and per-RPC authorization.** Bearer and DPoP clients mint short-lived tickets
  over authenticated HTTP so long-lived tokens never appear in socket URLs. DPoP RPC tickets stay
  proof-key bound at upgrade. A successful handshake grants no extra authority: every RPC declares
  and checks its required scope in [`RpcAuthorization.ts`](../../apps/server/src/auth/RpcAuthorization.ts).
- **Backward-compatible scope evolution.** Token exchange intersects requested scopes with the
  pairing grant, dropping retired/unknown names and failing before consuming a link if none remain.
  Stored grants are never expanded when scopes split. Auth responses preserve legacy `scopes`
  alongside exact `permissions` so older clients and servers stay compatible.

## Non-standard principals

- **Guest links are not sessions.** [GuestShareService](../../apps/server/src/guest/GuestShareService.ts)
  issues HMAC tokens bound to one share in the thread projection—never `SessionStore` rows—so no
  RPC, WebSocket, or MCP route can accept one. Closing, replacing, or archiving the share revokes
  every token. `share.host` は経路で、ゲストの経路は、その経路が今も答えるときだけ通す（要求の
  `Host` ヘッダーには頼らない）。T3 Connect ならトンネルのホスト名、K3 Relay なら
  `k3relay:<host id>`。
- **K3 Relay のゲストは、共有から導いた使い捨ての端末。** 端末鍵は共有の id から HMAC で導くので、
  秘密を何も保存しない。ホストはその公開鍵に共有の期限で切れる grant を出し、鍵・grant・招待を
  リンクの `#` に入れて、静的なゲストのページ（GitHub Pages）に渡す。ページはブラウザーの中で E2E
  を張るので、リレーにもページの置き場にも中身は見えない。
  [RelayConnector](../../apps/server/src/relay/k3relay/RelayConnector.ts) は、台帳にない端末が
  今有効な共有の鍵のときだけ受け、ゲストの経路しか通さない受け口（`makeGuestRelayMuxHandler`）に
  回す。数は普段の端末の上限とは別に、共有ごとに数える。mux の上では Cookie が効かないので、
  relay から来た要求に限って、redeem が本文でトークンを返し、`authorization: K3Guest` を受ける。
  ゲストの経路は毎回、セッションの共有から導いた端末が E2E の端末（`relayDeviceIdOf`）と同じことを
  確かめる。だから、ほかの端末がトークンを手に入れても使えず、K3 Relay の共有は relay の外から、
  Connect の共有は relay からは開けない。共有が終わると、ホストはリレーに取り消しを送る（リレーの
  記録は助言で、ホストの確認が正）。grant を出せてから共有を開くので、出せなければ前のリンクは
  残る。ゲストのページは `kinocode-jp.github.io` に置くが、このオリジンは同じアカウントの
  ほかの Pages と共有なので、タブに覚えるリンクとセッション（sessionStorage）は、そこから読まれ
  うる。共有が終わったと確かなとき（ストリームの `ended`、リレーの取り消しや grant の期限切れ）
  だけ消す。招待は一回限りなので、消すと有効なリンクにも戻れない。だからホストは、止まっている
  だけ（ゲストのリンクのオフ、経路がない、共有が読めない）の端末を `unknown-device` ではなく
  `host-policy` で断り、ページはどちらでも覚えたものを残してやり直させる。`deploy-pages` はこのリポジトリの Pages のサイト全体を置き換える
  ので、`/guest/` 以外を Pages に置くなら、同じワークフローで組み立てる。
- **MCP clients (`mcp-client`) are a separate audience.** Outside agents authenticate on `/mcp` via
  PKCE OAuth ([McpOAuth](../../apps/server/src/auth/McpOAuth.ts)), with stateless client
  registration so unauthenticated callers cannot grow server state. Users grant read-only access or
  a runtime-mode ceiling rather than raw scopes. Every non-`/mcp` HTTP and WebSocket route rejects
  `mcp-client` sessions (except the read-only thread relay and client-pairing routes restricted to
  [peer links](./05_remote.md#peer-links)). Every MCP tool must statically declare its access level in
  [`McpToolAccess.ts`](../../apps/server/src/mcp/McpToolAccess.ts), and thread-only tools must still
  refuse outside callers in handlers—hiding from tool listings is only discovery.
- **Peer-link client pairing.** Only a full-access peer link may mint a one-time client pairing on
  the linked environment (since full-access agents can already run `t3 auth pairing create`). The
  linked side enforces this itself, and the operation stays a human-triggered RPC/HTTP route rather
  than an MCP tool.

### Reusable dev credential

Web development servers can accept a fixed `K3CODE_DEV_AUTH_TOKEN` across worktrees and ports on one
hostname (see the [development runbook](../operations/00_development.md#reusable-dev-credential)). It
grants administrative access and is ignored by desktop and non-development servers.

Each environment hashes the value into its own database record and keeps independent SQLite state,
signing keys, and revocation state. Normal credentials always take precedence: a rejected normal
credential never falls back to the reusable dev credential.

## The environment is the filesystem boundary

Projects are organizational boundaries, not filesystem sandboxes. `filesystem:read` permits reading
any file the server's OS user can read (for example, artifacts an agent writes in a temp directory);
relative paths and writes remain constrained by
[`WorkspaceFileSystem.ts`](../../apps/server/src/workspace/WorkspaceFileSystem.ts).

Signed asset URLs are bearer credentials for a single canonical file, rechecked by device/inode
identity on serve ([`AssetAccess.ts`](../../apps/server/src/assets/AssetAccess.ts)). They never
grant access to sibling files, and because `filesystem:read` is checked only at mint time, an issued
URL remains valid until it expires even if the session or grant is revoked.
