# Webhook の受け口

K3 のスケジュールのタスクやワークフローは、GitHub などの Webhook で動かせます。送り手は公開の URL にしか送れないので、NAT の内側のホストは、そのままでは受けられません。K3 Relay は、そのための公開の URL を出せます。

**この受け口だけは E2E の例外です。** ほかの通信はすべて、ホストと端末の間の暗号文をリレーが渡すだけですが、Webhook の送り手（GitHub など）は K3 の鍵を持たないので、リレーは送られた中身を平文で受け、ホストへ渡します。中身は、リレーのメモリを通るだけで、保存もログへの記録もしません。それでも、運営者がリレーを書き換えれば読めてしまう位置にあることは変わりません。

## 使い方

- **ホスト**: 既定はオフです。**Settings → Sharing & access → K3 Relay → Webhooks through the relay** をオンにします（Webhook の URL の表示のそばにも、オンにする入口と設定への近道があります）。オンにすると、タスクの URL が `https://<リレー>/h/<受け口の鍵>/<hookId>/<トークン>` になります。T3 Connect の URL があるときは、T3 Connect が優先されます。
- **リレーの運営者**: 既定は閉じています。`HOOK_INGRESS=1` で開きます。閉じているリレーは `/.well-known/k3-relay` の `limits.hooks` が `null` で、ホストは `hooks-open` を送りません（設定画面に「このリレーは Webhook を受け付けていません」と出ます）。

ホストの `remoteTransportPolicy` が `private-e2ee-only` のときは、平文を通す経路なので、受け口を開きません。

## URL と鍵

- 形は `https://<relay>/h/<ingressKey>/<hookId>/<token>` です。URL に hostId は出ません。
- `ingressKey = base32小文字(sha256(lp("k3relay-v1/hook-ingress") ‖ lp(Hk) ‖ lp(salt)))` の先頭 32 文字（`lp` は README の「プロトコル」と同じ、u32 ビッグエンディアンの長さ前置き）。
- `salt` は、ホストが状態ディレクトリ（`k3relay/hook-salt`）に保存する 16 バイトの乱数です。ホストは接続のたびに control で `{"type":"hooks-open","salt"}` を送り、リレーは、そのホストの `Hk` から鍵を計算し直して、`鍵 → hostId` を**メモリにだけ**持ちます（DB の表は足していません）。control が閉じるか `{"type":"hooks-close"}` で、登録は消えます。
- 鍵の計算は、リレー（`src/hooks.ts`）とホスト（`apps/server/src/relay/k3relay/RelayHookIngress.ts`）の両方にあり、同じテストの値で一致を検査しています。

## 流れ

1. リレーは `/h/...` を受けると、**本文を読む前に**、`/h/*` だけの IP ごとの枠、`content-length`、鍵の引き当てを確かめます。鍵が引けない（ホストがオフライン）ときは、`503` と `Retry-After: 60` を返します。**預かりません**。再送は送り手に任せます（GitHub なら **Recent Deliveries** から送り直せます）。
2. 鍵が引けたときだけ、全体・鍵ごと・URL ごとの件数の枠を数えます（でたらめな鍵の要求で、ほかのホストの枠を使い切らせないため）。引けない要求は、IP ごとの別の枠で数えます。
3. 本文を、上限と 1 分のバイト数の残りまで、締め切り（既定 5 秒）の中で読みます。`content-length` のない chunked の要求も、読みながら同じ上限で打ち切ります。読み終えたら、フック専用のセッションを作って、control で `{"type":"session-open","kind":"hook","sessionId","token"}` を送ります。
4. ホストは、いつもの data ソケット（`/v1/host/data/<sessionId>?t=<token>`）につなぎます。リレーはフレームを 1 つ送ります: u32 のヘッダー長、JSON のヘッダー `{v:1, method, rawHookId, rawToken, query, headers, receivedAt}`、本文。ヘッダーは絞ってあります（ホップごとのもの、`cookie`、接続元のアドレス、`x-forwarded-*`、`x-t3-*`、トレースの文脈は渡さない）。
5. ホストは、HTTP の受け口と同じ処理（トークンと署名の検査を含む）で配達し、`{status, outcome, contentType}` と 4 KiB までの本文を 1 フレームで返します。リレーはそれを送り手に返します。
6. 10 秒を超えたら、リレーは `504` を返します。ホストの control が切れるか、置き換わったときは、受け口の登録を消し、data を待っている配達を `503` で終えます。新しい control が `hooks-open` を送り直すまで、受け口は閉じたままです。

## 上限（既定）

| 変数                                                       | 既定値                  | 内容                                                           |
| ---------------------------------------------------------- | ----------------------- | -------------------------------------------------------------- |
| `HOOK_INGRESS`                                             | `0`                     | `1` で受け口を開く                                             |
| `HOOK_MAX_BODY_BYTES`                                      | `1048576`               | 本文（1 MiB。ホストの上限なので、これより大きくはできない）    |
| `HOOK_BODY_TIMEOUT_MS`                                     | `5000`                  | 本文を読み終えるまでの締め切り（超えたら `408`）               |
| `HOOK_TIMEOUT_MS`                                          | `10000`                 | ホストの返事を待つ時間（超えたら `504`）                       |
| `HOOK_MAX_CONCURRENT` / `HOOK_MAX_CONCURRENT_PER_HOST`     | `16` / `4`              | 同時に処理する数（超えたら `503`）                             |
| `HOOK_PER_MINUTE_PER_URL` / `_PER_KEY` / `HOOK_PER_MINUTE` | `60` / `300` / `600`    | 1 分の件数: URL ごと、受け口の鍵ごと、全体                     |
| `HOOK_BYTES_PER_MINUTE_PER_HOST` / `HOOK_BYTES_PER_MINUTE` | `16777216` / `67108864` | 1 分の本文のバイト数: ホストごと、全体                         |
| `HOOK_PER_MINUTE_PER_IP`                                   | `1200`                  | `/h/*` だけの、IP ごとの 1 分の件数                            |
| `HOOK_MISSES_PER_MINUTE_PER_IP`                            | `60`                    | 鍵が見つからない要求の、IP ごとの 1 分の件数（超えたら `429`） |

- 本文と返事のバイト数は、そのホストの月の転送量（`usage`）に数えます。リレー全体の送信量の予算にも入ります。
- 縮退運転（90% 以上）では、重みが 1 未満のホストへの Webhook に `503` を返します。
- `/h/*` の IP ごとの枠は、WebSocket やほかの HTTP の API の枠（`PREAUTH_PER_MINUTE_PER_IP`）と別で、緩くしてあります。GitHub などの大きな送り手は、少ない IP から全利用者の分を送るためです。乱用は、鍵ごと・URL ごとの枠と、見つからない要求の枠で抑えます。
- Caddy は `/h/*` だけ `request_body` を 1 MiB にし、ほかは 16 KB のままです（`src/ops.test.ts` が検査）。

## 記録しないもの

パス、トークン、本文、ヘッダー、クエリ、hostId、IP、受け口の鍵は、DB にも、ログにも、`/metrics` にも出しません。`/metrics` に出すのは、結果ごとの件数（`hooks.results`: `delivered`、`offline`、`rate-limited`、`too-large`、`busy`、`timeout`、`degraded`、`bad-request`、`error`）、ホストの結果ごとの件数（`hooks.hostOutcomes`: `accepted`、`not_found` など決まった語だけ）、受けた本文と返した本文のバイト数だけです。`src/privacy.test.ts` が、目印の文字列が DB のファイル、ログ、`/metrics` のどれにも出ないことを検査しています。

**Caddy のエラーログ**: 上流（リレー）がエラーを返したとき、Caddy は要求ごとのエラーの記録（`http.log.error`）に、要求の URI（`/h/<鍵>/<hookId>/<トークン>`）とヘッダー（署名を含む）を書きます（`caddy:2-alpine` で確かめました）。同梱の `Caddyfile` は、全体のログで `exclude http.log.error http.handlers.reverse_proxy` を指定して、これを捨てています（`src/ops.test.ts` が検査）。ACME と起動のエラーは残ります。Caddyfile を書き換えるときは、この行を消さないでください。トークンが漏れたと思ったら、タスクの **Rotate** で URL を替えられます。
