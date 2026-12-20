# OpenCode

Run OpenCode **1.14.19+** or **OpenCode 2.0.18+** in K3 Code. Install and authenticate OpenCode on the server machine, then enable it in **Settings → Providers** (see [provider setup](./install.md#providers)).

## OpenCode 1.x vs. 2.x

K3 Code detects your installed version automatically. OpenCode 1.x has **Limited support**.

- OpenCode 2 ships as a separate package (`@opencode/cli`, e.g. `npm install -g @opencode/cli`). K3 Code's update button upgrades your installed package without switching 1.x to 2.x.
- Do not run 1.x and 2.x side by side on the same machine—OpenCode 2 converts the shared database on first run. Existing 1.x threads continue on 2.x.

## Local or external server

- **Managed local server** (default): Leave **Server URL** empty. Uses your configured password, `OPENCODE_SERVER_PASSWORD`, or a generated password.
- **External server**: Set **Server URL** and password in provider settings (does not forward local `OPENCODE_SERVER_PASSWORD`).
- **Updating a local service**: When **Server URL** points to a local OpenCode background service (using its exact host/port—`127.0.0.1` for `0.0.0.0`, `[::1]` for `[::]`, not `localhost`), K3 Code upgrades the CLI and restarts the service (interrupting active turns; configure service env vars with `opencode service set env <name> <value>`). Other external servers must be restarted manually.

## Compaction, approvals, and catalog refresh

- **Compaction**: Send `/compact` manually, or configure `compaction` (`auto`, `buffer`, `keep.tokens`) in `opencode.json` on OpenCode 2.
- **Background compaction**: Turn on **Settings → Labs → Background compaction** to prepare a summary before the context fills up. Preparing a summary uses tokens even if you never need it.
  - On OpenCode 1.x, T3 Code prepares the summary in a copy of the session.
  - On OpenCode 2.3.1+, OpenCode prepares the summary itself. The switch takes effect the next time T3 Code starts the OpenCode server. It leaves running sessions alone and respects `compaction.background: false` and `compaction.auto: false`. If you set **Server URL**, configure background compaction on that server instead.
    - If T3 Code can't parse `OPENCODE_CONFIG_CONTENT`, for example because it contains an unquoted `{env:CONFIG}` substitution, it passes the value to OpenCode unchanged. Background compaction can stay on even with Labs off. To disable it, set `compaction.background` to `false` in OpenCode's configuration.
  - On OpenCode 2.1.4 through 2.3.0, only OpenCode's experimental `background_compaction` flag controls this feature. Earlier 2.x versions lack it. Upgrade to 2.3.1 or later to use the Labs switch.
- **Approvals**: Follows [permission modes](./permission-modes.md); **Auto** behaves like **Supervised**. Reading `.env` / `.env.local` asks for approval in restricted modes (`.env.example` is allowed). **Allow for workspace** applies across all OpenCode sessions sharing that workspace—use **Allow once** on shared servers.
- **Refreshing config**: Click **Refresh provider status** (web/desktop) or **Refresh models** (mobile) after auth/config changes. Local helper caches clear after 30 seconds of inactivity; external servers may need a restart. Project-specific models in `opencode.json` load when opening that project's model picker.

## API キーで使うサービス

OpenDesign、Mistral、キノコードなどの API サービスは、**設定 → プロバイダー**の**API サービスを追加**
から、サービスを選んでキーを貼るだけで使えます。モデル選択欄の下からも開けます。一覧にない OpenAI
互換のサービスは、接続先の URL を入力して追加します。OpenCode 2 が必要です。

**OpenDesign のプロジェクトで作業する場合**は、K3 Code サーバーが動く PC に OpenDesign を導入し、
起動したままにします。K3 Code はインストール先から CLI を自分で解決するので、`od` コマンドを
PATH に用意する必要はありません（PATH 上の `od.cmd` があればそちらを使います）。
一覧にないときは **設定 → プロバイダー → プロバイダーを追加 → OpenDesign CLI** を選びます。
インストール先が標準と違う場合だけ、実行ファイルのパスを指定してください。

モデルは OpenDesign 側で設定したエージェントごとに並び、選んだモデルのエージェントで実行されます。
エージェント ID は、モデルでエージェントを選ばないときの既定として使われます。
OpenDesign を起動していないと「Open Design を起動してから更新してください」と表示され、
K3 Code の画面を開いたままにしておくと次回の確認がおよそ 30 秒後に行われます。

通常モードのフルアクセスでテキストを送ると、スレッドごとに OpenDesign にプロジェクトが作られます。
同じスレッドの続きは同じ会話に届きます。生成ファイルは OpenDesign 側に保存されます。
K3 Code で開いているフォルダーへの自動コピーはありません。

**OpenDesign Cloud のサブスクを使う場合**は、[Cloud Console で API キーを発行](https://open-design.ai/help/cloud-api/)し、
「OpenDesign」を選んで登録します。通常の API 利用はデスクトップ版とクレジットと利用枠を共有します。
ACP の設定は不要です。

**Command Code** は [Provider API](https://commandcode.ai/docs/provider) のキーで契約プランのモデルを使えます。
CLI 自体を動かす場合は [ACP 接続](https://commandcode.ai/docs/acp) を使います。

- モデルは裏で OpenCode が動かします。手元の OpenCode の設定ファイルは書き換えません。
- キーは K3 Code のサーバーに保存し、表示した接続先にだけ送ります。接続先は登録後に変わりません。
  OpenCode や、エージェントが実行するコマンドには渡しません。
- モデル一覧はサービスから読みます。新しいモデルが出たら、設定のカードの**モデル一覧を更新**を押して
  ください。一覧を返さないサービスは、モデル名を手で追加します。
- 同じモデルの別名は 1 つにまとめて表示します。ほかの名前を使いたいときは、手で追加します。
- どのサービスでもエージェントが正しく動くとは限りません。ツールを呼び出せないモデルもあります。
