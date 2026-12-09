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
- **Approvals**: Follows [permission modes](./permission-modes.md); **Auto** behaves like **Supervised**. Reading `.env` / `.env.local` asks for approval in restricted modes (`.env.example` is allowed). **Allow for workspace** applies across all OpenCode sessions sharing that workspace—use **Allow once** on shared servers.
- **Refreshing config**: Click **Refresh provider status** (web/desktop) or **Refresh models** (mobile) after auth/config changes. Local helper caches clear after 30 seconds of inactivity; external servers may need a restart. Project-specific models in `opencode.json` load when opening that project's model picker.

## API キーで使うサービス

OpenDesign、Mistral、キノコードなどの API サービスは、**設定 → プロバイダー**の**API サービスを追加**
から、サービスを選んでキーを貼るだけで使えます。モデル選択欄の下からも開けます。一覧にない OpenAI
互換のサービスは、接続先の URL を入力して追加します。OpenCode 2 が必要です。

- モデルは裏で OpenCode が動かします。手元の OpenCode の設定ファイルは書き換えません。
- キーは K3 Code のサーバーに保存し、表示した接続先にだけ送ります。接続先は登録後に変わりません。
  OpenCode や、エージェントが実行するコマンドには渡しません。
- モデル一覧はサービスから読みます。新しいモデルが出たら、設定のカードの**モデル一覧を更新**を押して
  ください。一覧を返さないサービスは、モデル名を手で追加します。
- 同じモデルの別名は 1 つにまとめて表示します。ほかの名前を使いたいときは、手で追加します。
- どのサービスでもエージェントが正しく動くとは限りません。ツールを呼び出せないモデルもあります。
