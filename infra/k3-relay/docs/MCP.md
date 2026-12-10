# 外部 MCP（`/mcp` + OAuth 2.1）の受け口

Gemini Web や Claude Web などのクラウド AI クライアントからローカルの K3 Code（`/mcp`）へ接続するための、K3 Relay 上の公開 HTTPS 受け口です。

**この受け口は E2E の例外です。** リレーは TLS 終端として OAuth 2.1 メタデータ・トークン交換・MCP Streamable HTTP / SSE をホストへ中継します。本文・トークン・クッキー・IP アドレスは DB にもログにも `/metrics` にも保存・記録しません。

## 使い方

- **ホスト**: 既定はオフです。**設定 → K3 Connect → 外部 MCP エンドポイント（`/mcp`）**（またはアプリ連携ウィザード内の有効化ボタン）でオンにします。`remoteTransportPolicy` が `private-e2ee-only` のときは開きません。
- **リレーの運営者**: 既定は閉じています。`MCP_INGRESS=1` で開きます。`docker-compose.example.yml` を使う運営者は、置き場所の `.env` に `MCP_INGRESS=1` と書いて `docker compose up -d` をやり直します（compose がこの変数をコンテナへ渡します）。公式リレーのデプロイ（`scripts/docker-compose.deploy.yml` を重ねる構成）は既定で開きます。閉じたいときは `.env` に `MCP_INGRESS=0` と書きます。閉じているときは `/.well-known/k3-relay` の `limits.mcp` が `null` になり、ホストは `mcp-open` を送りません。
- **セルフホスト同等性**: 自前 `k3-relay`（`MCP_INGRESS=1`）でも公式サーバーでも、Tailscale Funnel や独自リバースプロキシ経由でも、まったく同じ OAuth 2.1 + `/mcp` プロトコルが動作します。

## URL と許可パス

- MCP エンドポイント URL: `https://<relay>/m/<ingressKey>/mcp`
- 許可パス（ホワイトリスト制）:
  - `/m/<key>/mcp`（POST / GET / DELETE / OPTIONS、SSE ストリーミング対応）
  - `/.well-known/oauth-protected-resource/m/<key>` / `.../mcp` および `/m/<key>/.well-known/oauth-protected-resource*`
  - `/.well-known/oauth-authorization-server/m/<key>` / `openid-configuration/m/<key>` および `/m/<key>/.well-known/oauth-authorization-server`
  - `/m/<key>/oauth/mcp/{register,authorize,consent,approval,decision,token,revoke}`
- 認可同意ページ（`/m/<key>/oauth/mcp/consent`）は JavaScript を使わない静的 HTML フォーム（厳格な CSP: `default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'`）として返され、リレー側オリジン上の XSS や Cookie 露出を防ぎます。
