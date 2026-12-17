# Secrets

Keep credentials in 1Password instead of storing raw values in K3 Code, and let agents request one-off secrets in a private card instead of chat history.

> Note: **Settings → Secrets** is in preview and may not appear in every build. In-thread secret request cards from agents work everywhere.

## Connect 1Password

Install and sign in to the [1Password CLI](https://developer.1password.com/docs/cli/) (`op`) on the **K3 Code server machine**. On headless or remote servers, use a [1Password service account](./secrets-1password-service-account.md) or [1Password Connect](./secrets-1password-connect.md) so `op` doesn't wait for desktop approval.

1. Open **Settings → Secrets → Add provider** (configured per environment).
2. Enter a name and the 1Password account shorthand, sign-in address (without `https://`), or ID from `op account list`.

## Use secret references

Credential fields in Settings (provider env vars, source control tokens, usage keys, device host tokens) include a source picker: choose **Value** for a literal value or select your 1Password provider and paste a reference like `op://vault/item/field`.

- Click the check button to verify a reference immediately.
- K3 Code reads secrets on demand (e.g. when starting a provider). If 1Password is locked, unlock it on the server and click **Refresh** in **Settings → Providers**.
- Removing a secret provider clears fields referencing it in K3 Code without touching 1Password.

## When an agent asks for a secret

When an agent calls `request_secret`, K3 Code displays a private card in the thread (web, desktop, and mobile) instead of asking you to paste into chat.

- Enter a value (or pick a 1Password reference if configured and permitted) and click **Save securely**, or **Decline**.
- 入力した値は会話履歴に表示されません。ツールに直接渡す場合、エージェントは値を受け取りません。
- コマンドで使う場合は、接続先に非公開ファイルとして保存されます。通常は約24時間で削除されます。**削除するまで保存** を選ぶと、ファイルは再起動後も残り、エージェントのコマンドから引き続き読み取れます。
- 不要になったら、元のカードの **保存ファイルを削除** を選び、削除を確定してください。複数の入力欄がある場合、そのカードのファイルをまとめて削除します。スレッドを削除する前にこの操作を済ませてください。
