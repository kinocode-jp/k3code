@AGENTS.md

## 共有 Caddy（本番 VM の入口）を触るとき（2026-12-10 追加）

- 本番 VM `kinoco-prod` の `/etc/caddy/Caddyfile` は複数のサービスの共有物。**VM で直接書き換えない**（次の kinocode のデプロイで消えるか、デプロイが止まる）。
- 新しいページ・API の道を足したら、Caddy の振り分けに入っているかを中身（h1・タイトル）で確かめる（200 でも SPA の殻のことがある）。
- 持ち主・正しい変え方・過去の事例は [docs/operations/shared-caddy.md](docs/operations/shared-caddy.md) を読む。
