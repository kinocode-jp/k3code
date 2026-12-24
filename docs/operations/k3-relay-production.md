# K3 Relay 本番運用（Kinocode Cloud）

公式リレーは `https://relay.k3.kinocode.jp`。OCI の専用 VM で Caddy が HTTPS を受け、Docker Compose の `relay` に転送する。**ビルド用の `shared-build` は配布先ではない。** セルフホストの構築は [K3 Relay README](../../infra/k3-relay/README.md) を参照。

## 最初に確認すること

管理端末から次を実行する。SSH は不要。`/health` だけでは、アカウント接続を使えるかどうかは判断できない。

```sh
curl -fsS https://relay.k3.kinocode.jp/health
curl -fsS https://relay.k3.kinocode.jp/.well-known/k3-relay | jq '{gitCommit, imageDigest, providers: .accounts.providers, push: .push.platforms, mcp: (.limits.mcp != null), hooks: (.limits.hooks != null)}'
curl -fsS https://api.kinocode.jp/api/oauth/jwks/k3 | jq -e 'any(.keys[]; .alg == "ES256" and .kty == "EC" and .crv == "P-256")'
```

2026-12-13 の確認時点では `/health` は HTTP 200、`providers` は `kinocode`、通知は `android`、MCP は有効、Webhook は無効（2026-12-24 の公開情報では有効）。公開鍵は ES256。以下は比較用の記録で、次回の配布先バージョンを指定するものではない。

- リリース：`v0.2.8`、コミット `3574a8dc316e9b6ad2bdb377110af1ec34da73e2`
- [検証済みビルド](https://github.com/kinocode-jp/k3code/actions/runs/48993542595)：`ghcr.io/kinocode-jp/k3-relay@sha256:7d6af57c5ac5370d8a7de3cd4a7dad080445a3d49f9e073ec195c0a64d19c615`

## 接続先とファイルの場所

[配布先の確認記録 #43](https://github.com/kinocode-jp/k3code/issues/43#issuecomment-7584373262) と OCI の管理情報を参照する。2026-12-12 の SSH 接続時のホスト名は `k3-relay-606334`、CPU は `x86_64`。固定 IP を転記して使い回さない。DNS の結果、管理対象の公開 IP、登録済みホスト鍵が一致しない場合は作業を止める。

```sh
dig +short relay.k3.kinocode.jp A
# 照合した IP を RELAY_IP に設定してから接続する。鍵名は例。
ssh -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -i ~/.ssh/k3relay_ed25519 "ubuntu@${RELAY_IP:?確認済みのIPを指定してください}"
```

| 用途                   | VM 上の場所・扱い                                                                                                                                                                      |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Git と作業ディレクトリ | `/opt/k3-relay/src` の `infra/k3-relay/`。以下の `deploy/` はここからの相対パス                                                                                                        |
| 本番 Compose           | [deploy/compose.sh](../../infra/k3-relay/deploy/compose.sh) が `docker-compose.example.yml` と `deploy/docker-compose.oci.yml` を重ねる。汎用の `.env` 配布手順とは別                  |
| 配布設定               | `/etc/k3-relay/compose.env`。`RELAY_IMAGE`、`GIT_COMMIT`、`IMAGE_DIGEST`、ドメイン。Webhook と外部 MCP の受け口は書かなくても開く（閉じるときだけ `HOOK_INGRESS=0` / `MCP_INGRESS=0`） |
| アプリ設定             | `/etc/k3-relay/relay.env`。認証と通知など。中身を表示・転記しない                                                                                                                      |
| 永続データ             | `k3-relay_relay-data` ボリュームを `/data` にマウント。コンテナ更新時も維持する                                                                                                        |
| バックアップ           | `/etc/k3-relay/backup.env`、ホストの `/var/lib/k3-relay/backup` → コンテナの `/backup`。`k3-relay-backup.timer` から OCI Object Storage へ保存                                         |

VM 上での読み取り専用確認。環境変数全体を出す `docker inspect` や、値を展開する `compose config` の出力をログに残さない。

```sh
cd /opt/k3-relay/src/infra/k3-relay
hostname
sudo git rev-parse HEAD
sudo git status --short
sudo deploy/compose.sh ps
sudo docker inspect k3-relay-relay-1 --format '{{.Config.Image}} {{.State.Health.Status}} {{range .Mounts}}{{.Source}} -> {{.Destination}} {{end}}'
sudo systemctl show k3-relay-backup.service -p Result -p ExecMainExitTimestamp
sudo systemctl list-timers k3-relay-backup.timer
```

## 更新と切り戻し

1. 本番反映の承認と一時切断の影響を確認する。前述の確認で旧コミット、イメージのダイジェスト、マウント、公開設定を記録する。作業ツリーに変更があれば上書きしない。
2. `sudo systemctl start k3-relay-backup.service` で DB を退避し、終了日時と `Result=success` を確認する。設定ファイルは DB バックアップとは別に、権限を保って保護された場所に退避する。秘密鍵や設定ファイルを Git・Issue に入れない。
3. イメージ更新時は GitHub Actions の対象コミットと配布用ダイジェストを照合する。管理端末で `gh attestation verify oci://ghcr.io/kinocode-jp/k3-relay@sha256:<digest> -R kinocode-jp/k3code --source-digest <commit>` を通す。`latest` ではなく検証したイメージを取得し、VM の Git と `compose.env` の配布設定3項目を同じ版にそろえる。
4. リレーだけの更新なら `sudo deploy/compose.sh config --quiet` の後に `sudo deploy/compose.sh up -d --no-deps --wait --wait-timeout 90 relay`。設定変更も再作成で反映する。Caddy や systemd の変更があるときは [設置スクリプト](../../infra/k3-relay/deploy/install.sh) と配布差分を別途確認する。
5. `healthy`、公開コミット・ダイジェスト、認証・通知・MCP・Webhook の設定を更新前の記録と比較する。失敗時は旧版と DB の互換性を確認し、旧コミット・配布設定を戻して同じ手順で再作成する。ボリュームは削除しない。共有シークレット変更時は片側だけ古い値に戻さない。

## Kinocode ログインが始まらない場合

- **公開鍵が 404 または ES256 がない**：Kinocode 側で `Deploy kinoco platform` の API 配布ジョブが成功したか確認する。ワークフロー全体が成功していても API がスキップされる場合がある。`476_k3_connect_codes.sql` の適用記録は別途確認する。`Content inventory contract` で止まった場合は `mcp` のルートと `config/content_inventory.json` の整合を確認する。
- **QR の案内だけが出る**：`accounts.providers` に `kinocode` があるか確認する。リレーは `RELAY_PUBLIC_URL=https://relay.k3.kinocode.jp`、`KINOCODE_CLIENT_ID=k3-connect` を使用する。戻り先は `https://relay.k3.kinocode.jp/v1/account/oauth/kinocode/callback`。
- **同意後に失敗する**：Kinocode の `K3_CONNECT_CLIENT_SECRET` とリレーの `KINOCODE_CLIENT_SECRET` は同じ値。更新する場合は両側を同じ世代に揃え、Kinocode 側は `restart-only`（保存済みの環境設定を再利用するため更新されない）ではなく、[通常配布の例](https://github.com/kinocode-jp/kinocode/actions/runs/48946946854) のように `deploy_api=true` と `Create runtime env files` が通る配布で反映してからリレーを再作成する。サイトの `K3_CONNECT_SIGNING_KEY`・`K3_CONNECT_SUBJECT_KEY`、リレーの `ACCOUNT_TOKEN_SEED`・`ACCOUNT_ID_HMAC_KEY` は別の鍵であり、共有値の変更時に再生成しない。
- **完了判定**：[アカウント設定](../../infra/k3-relay/docs/ACCOUNTS.md) と [#45](https://github.com/kinocode-jp/k3code/issues/45) を参照。PC とスマホの認証開始が成功しても、コード交換や接続成功の証明にはならない。PC のブラウザーが一度だけ開くこと、同じアカウントのスマホに PC が表示され、PC 承認後に接続できること、キャンセル後の再試行と従来の QR 接続を実機で確認する。
