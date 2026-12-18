# 共有 Caddy（本番 VM の入口）の扱い — k3code

> 2026-12-10 追加。同じ内容の資料を、共有 Caddy に関わる全リポジトリに置いている（先頭のこの節だけがリポジトリごとに違う）。
> 正本の手順は kinocode リポジトリの `docs/operations/shared-caddy-ownership-20261005.md`。食い違ったら、そちらと VM の台帳を正とする。

## このリポジトリの場合

- 持ち主（owner）: （共有 Caddy にホストを持っていない）
- ホスト: なし（2026-12-10 時点）。新しく公開するときは「C. 新しいホストを足す」に従う
- 変え方: 下の「正しい変え方」の 公開するときは A（新しい owner として足す）

## 共有 Caddy のしくみ（全リポジトリ共通）

本番 VM `kinoco-prod`（OCI）の入口の Caddy（`/etc/caddy/Caddyfile`）は、**十数個のサービスが 1 つのファイルを共有**している。
書き換えの入口は、root 所有のコントローラー `/usr/local/sbin/kinocode-caddy` だけ（実装の正本は kinocode リポジトリの `.github/scripts/shared_caddy_controller.py` と `shared_caddy_model.py`）。

- コントローラーは「持ち主（owner）ごとの block」を台帳（`/var/lib/kinocode-ingress/state.json`、root 0600、中身は表示・Git 保存しない）で管理し、そこから Caddyfile を組み立てる。
- 台帳と実際の Caddyfile が 1 バイトでも違うと、`snapshot` を含む全操作を拒否する（`Unauthorized/legacy file drift; do not overwrite`）。kinocode の本番デプロイは最初に `snapshot --owner platform` を行うため、**VM の Caddyfile を手で変えると、kinocode のデプロイが止まる**。
- **platform 所有の block の正本は、kinocode リポジトリの `.github/scripts/deploy_api_first_runtime.sh` の中の Caddyfile テンプレート**。kinocode のデプロイ（main に入るたび、1 回 2 時間ほど）が、platform 所有の block をこのテンプレートの内容で上書きする。

### 持ち主の一覧（2026-12-10 時点、台帳から読み取り）

| owner         | ホスト                                                         | 正本・書き換え方                                                | 担当リポジトリ     |
| ------------- | -------------------------------------------------------------- | --------------------------------------------------------------- | ------------------ |
| platform      | `kinocode.jp`・`www.kinocode.jp`・`api.kinocode.jp`            | kinocode のテンプレート                                         | kinocode           |
| platform      | `world.kinocode.jp`                                            | kinocode のテンプレート（`# BEGIN kinoworld managed`）          | kinoworld          |
| platform      | `school.kinocode.jp`                                           | kinocode のテンプレート（`# BEGIN kinoschool managed`）         | kinoschool         |
| platform      | `classroom.kinocode.jp`                                        | kinocode のテンプレート（`# BEGIN ai-classroom managed`）       | kinocode           |
| platform      | `portfolio.kinocode.jp`                                        | kinocode のテンプレート（`# BEGIN kinofolio managed`）          | kinofolio          |
| platform      | `relay.kinocode.jp`                                            | kinocode のテンプレート（`# BEGIN codex-mobile-relay managed`） | codex-mobile-relay |
| platform      | `majiben.kinocode.jp`                                          | kinocode のテンプレート（`# BEGIN majiben managed`）            | majiben            |
| platform      | `michikusa.kinocode.jp`                                        | kinocode のテンプレート（`# BEGIN michikusa managed`）          | michikusa          |
| kinoroom      | `room.kinocode.jp`・`livekit.kinocode.jp`                      | `kinocode-caddy apply --owner kinoroom`                         | kinoroom           |
| kinoco-hacker | `hacker.kinocode.jp`・`sandbox.hacker.kinocode.jp`             | `kinocode-caddy apply --owner kinoco-hacker`                    | kinoco-hacker      |
| ipa           | `ipa.kinocode.jp`・`api.ipa.kinocode.jp`                       | `kinocode-caddy apply --owner ipa`                              | ipa                |
| ipa-exams     | `ai`・`data`・`python`・`cloud`・`biz`・`it` の `.kinocode.jp` | `kinocode-caddy apply --owner ipa-exams`                        | ipa                |
| ai-runner     | `ai-runner.kinocode.jp`                                        | `kinocode-caddy apply --owner ai-runner`                        | kinocode-ai-runner |
| kinofolio     | `portfolio-services.kinocode.jp`                               | `kinocode-caddy apply --owner kinofolio`                        | kinofolio          |
| 46okunen      | `46okunen.kinocode.jp`                                         | `kinocode-caddy apply --owner 46okunen`                         | 46okunen-kiseki    |
| dsh-relay     | `dsh-relay.kinocode.jp`                                        | `kinocode-caddy apply --owner dsh-relay`                        | dsh-mobile-relay   |
| joho1         | `api.joho1.kinocode.jp`                                        | `kinocode-caddy apply --owner joho1`                            | joho1-kouryaku     |
| controller    | 全体の設定（global）                                           | 通常の apply では変えられない（レビュー付きの移行だけ）         | kinocode           |

最新の持ち主は、VM で次のコマンドを実行すれば確かめられる（block の名前と持ち主だけを出す。中身は出さない）。

```sh
sudo python3 -c "import json;d=json.load(open('/var/lib/kinocode-ingress/state.json'));[print(v,k) for k,v in sorted(d['ownership'].items(),key=lambda x:(x[1],x[0]))]"
```

### してはいけないこと

1. **VM の `/etc/caddy/Caddyfile` を `cp`・`sed`・`vi`・`install` などで直接書き換えない。`caddy reload` も直接しない。**
   - platform 所有の block なら、次の kinocode のデプロイで黙って元に戻る。
   - どの block でも、台帳とずれるので、次の kinocode のデプロイが `Shared Caddy preflight` で止まる。
2. 古い Caddyfile の控えを丸ごと戻さない（後から足されたほかのサービスの block が消える）。
3. ほかの owner の block を自分の apply に混ぜない（コントローラーが拒否する）。
4. 「VM で動いた」ことを「直った」とみなさない。platform 所有なら、kinocode のテンプレートに入って main に取り込まれるまでは、次のデプロイで消える。

### 正しい変え方

**A. 自分の owner を持っている場合（上の表で owner が platform 以外）**

```sh
sudo kinocode-caddy snapshot --owner <owner>          # ownerSha256 を控える
# 自分の owner の全ホストの block だけを書いた候補を、root 0600 の場所に用意する
sudo caddy validate --adapter caddyfile --config <候補>  # 候補が全体の一部なら、validate はコントローラーが全体で行う
sudo kinocode-caddy apply --owner <owner> --source <候補> \
  --expected-owner-sha <控えた ownerSha256> --release <一意の名前>
```

- 失敗したら、同じ owner の release に限り `restore --owner <owner> --restore-release <適用した名前> --expected-owner-sha <今の SHA> --release <一意の名前>` で戻す。
- 結果が分からないときは、やり直さずに `sudo kinocode-caddy reconcile --release <名前>`。

**B. platform 所有の block の場合（上の表で owner が platform）**

1. kinocode リポジトリの `.github/scripts/deploy_api_first_runtime.sh` のテンプレートの、自分の `# BEGIN <名前> managed` 〜 `# END <名前> managed` を直す。`docs/operations.md` の写しも同じ PR で直す。
2. 急ぐときは、main 起点で Caddy だけの PR を作って main へ出し（Caddy 限定の例外 release。理由を PR に書く）、同じ変更を develop にも PR で入れる。
3. デプロイを待たずに本番へ出すときは、**手で書き換えずに**、コントローラーの platform の apply を使う。候補は「今の Caddyfile の全体のうち、自分の block だけを差し替えたもの」（platform の apply は、ほかの owner の block が候補に混ざっていても無視する）。
   ```sh
   sudo kinocode-caddy inspect-drift                      # changes: [] を確かめる
   sudo kinocode-caddy snapshot --owner platform         # ownerSha256 を控える
   # 今の /etc/caddy/Caddyfile をもとに、自分の block だけを差し替えた候補を root 0600 で作る
   sudo caddy validate --adapter caddyfile --config <候補>
   sudo kinocode-caddy apply --owner platform --source <候補> \
     --expected-owner-sha <控えた ownerSha256> --release <一意の名前>
   sudo kinocode-caddy inspect-drift                      # もう一度 changes: [] を確かめる
   ```
   - **kinocode のデプロイが動いている間はしない**（デプロイが始めに控えた SHA と合わなくなり、デプロイの最後の反映が失敗する）。`gh run list -R kinocode-jp/kinocode --branch main` で動いていないことを確かめる。
   - テンプレートの PR を main に入れる前に、この apply だけをして終わりにしない（次のデプロイで戻る）。
4. Caddy の block の中にコメントを書くときは、`{` 〜 `}` の内側に書く（外側のコメントは台帳の block に含まれず、更新されない）。テンプレートは heredoc の中なので、`$` とバッククォートを書かない。

**C. 新しいホストを足す・消す**

- 新しいホスト: 先に DNS をこの VM へ向け、kinocode の `shared_caddy_model.py` の `ADDED_OWNER_HOSTS` にレビュー済みの owner として足してから `add-owner-site`（または、すでに手で足されて配信中なら `adopt-owner-site`）。手順と過去の例は kinocode の `docs/operations/shared-caddy-ownership-20261005.md`・`docs/operations/shared-caddy-joho1-adopt-20261122.md`。
- platform 所有のホストを消す: kinocode の同じ資料の「VM上でCaddyのブロックを消す・足すとき（platform 所有のホスト）」。テンプレートと `REQUIRED_HOSTS` も同じ PR で直す。

### 新しい道（パス）を足したときの確かめ方

アプリに新しいページ・API の道を足したら、Caddy の振り分けに入っているかを必ず確かめる。Caddy の最後の `handle { try_files {path} /index.html }` のような「全部アプリへ」の受け皿があると、**振り分けに入っていない道は 200 で中身のない SPA の殻を返す**ため、状態コードだけでは気づけない。

```sh
# 期待する中身（h1 やタイトル）が返るか。200 かどうかだけで判断しない。
curl -sS https://<ホスト>/<新しい道>/ | grep -o -E '<title>[^<]*</title>|<h1[^>]*>[^<]*' | head -n 2
# サーバーの中では返るのに外から返らないなら、Caddy の振り分け漏れ。
ssh kinoco-prod "curl -sS -o /dev/null -w '%{http_code} %{size_download}\n' http://127.0.0.1:<ポート>/<新しい道>/"
```

### 過去の事例（同じ形の事故が何度も起きている）

| 日付              | 何が起きたか                                                                      | 原因                                                                                                                                                                       |
| ----------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-07-07        | `michikusa.kinocode.jp` の HTTPS が `tlsv1 alert internal error`                  | テンプレートの再生成で michikusa の block が消えた                                                                                                                         |
| 2026-09-25        | `api.kinocode.jp` の会員向け AI Runner の道（`/v1/*`）が消えた                    | VM へ手で足していたものを、テンプレートで再生成                                                                                                                            |
| 2026-10-01        | みちくさが停止                                                                    | 別サービスのデプロイの `docker image prune -af` がイメージを消した（Caddy ではないが、共有 VM の同じ型の事故）                                                             |
| 2026-10-05        | `portfolio-services.kinocode.jp` が消え、502・TLS 失敗                            | API-first デプロイの全体の再生成                                                                                                                                           |
| 2026-10-14        | kinocode のデプロイが 3 回続けて最後の反映で停止                                  | VM から booking-king.net の block を手で消し、テンプレートに残っていた                                                                                                     |
| 2026-10-18        | kinocode のデプロイが停止                                                         | `dsh-relay.kinocode.jp` を VM へ手で足した（台帳にない）                                                                                                                   |
| 2026-11-22        | kinocode のデプロイが停止                                                         | `api.joho1.kinocode.jp` を VM へ手で足した                                                                                                                                 |
| 2026-12-03〜12-10 | みちくさの補助金ページ 29・道具 6・問い合わせが、中身のない SPA の殻（noindex）に | 12-03 に VM へ手で `/hojo*`・`/tools*` を足したが、テンプレートに入れず、次のデプロイで消えた。12-10 にテンプレートを直し（kinocode #918・#919）、platform の apply で復旧 |

### 作業の前に読むもの

- kinocode `docs/operations/shared-caddy-ownership-20261005.md`（しくみ・手順・ゲートの正本）
- kinocode `docs/operations.md`（platform 所有の block の写しと、同居サービスの注意）
- kinocode `.github/scripts/deploy_api_first_runtime.sh`（platform 所有の block の正本）
