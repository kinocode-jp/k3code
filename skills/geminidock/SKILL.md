---
name: geminidock
description: GeminiDockでMacのGeminiアプリにレビュー、調査、テスト作成などを依頼し、結果を回収する。ユーザーがGeminiアプリへの委任、並行作業、進捗確認、同じ会話への追加依頼、またはK3 CodeのGeminiDock接続診断を求めたときに使う。
---

# GeminiDock を K3 Code から使う

## 実行先と範囲

- 実行先は Apple Silicon、macOS 15 以降、ログイン済みで Task が使える Gemini.app がある Mac。別端末からはその Mac に接続した K3 Code のスレッドで実行する。パスは Mac 側のものを使う。
- ユーザーが指定したリポジトリや作業ツリーの絶対パスを dir にする。複数リポジトリの親をまとめて渡さない。診断のみの依頼では送信しない。
- 指定された範囲、目的、編集可否、成果物を依頼文に明記する。レビュー・調査ではソースを変更せず、根拠となるファイル名と行番号を求める。秘密情報の読み取りや外部共有、公開、コミットは含めない。並行作業では編集ファイルが重ならないようにする。

## 依頼と回収

1. K3 Code の MCP サーバー gemini-app のツールを確認する。初回や接続変更時には下記の診断を行う。
2. 新規依頼は dispatch に dir と brief_text を渡す。並行作業は background=true にする。モデル指定がなければ model を省略する。タスクごとに dir、task_id、conv_id を対応付けて保持する。
3. running は継続中。独立した作業を進め、status に task_id を渡して完了を確認する。送信後のタイムアウトや MAYBE_SENT では再送せず既存の状態を調べる。空き枠がない場合は順番に実行する。
4. done の result を読み、必要に応じて result_path の内容と照合する。編集を依頼した場合は依頼前後の差分と対象テストを確認する。.gemini-task/ は受け渡し用なのでコミットに含めない。Gemini の回答と自分で検証した結果を区別して報告する。
5. 同じ案件の追加依頼には followup に同じ dir、conv_id と text を渡す。別案件に再利用された会話には追記しない。

## 接続診断

対象リポジトリのルートで次を実行する。

```sh
geminidock check
geminidock resolve-mount --dir "$(pwd -P)" --json
geminidock pool-status
```

- MCP が見つからない場合は実行先と gemini-app の有効状態を確認する。K3 Code のサーバー設定には t3_mcp_server_update を使う。コマンドは Mac 側の Python 3 の絶対パス、引数はホームから展開した ~/.local/share/geminidock/mcp_server.py の絶対パス。既存設定を無断で上書きしない。
- 権限エラーでは Mac の「プライバシーとセキュリティ → アクセシビリティ」で K3 Code と gemini-ax-helper を確認する。署名不一致のときは対象アプリの再登録が必要になる場合がある。
- 未接続なら Gemini の Settings → Tasks → Connected folders で対象範囲の許可を確認する。新たなアクセス権はユーザーの同意を得てから設定する。
- 接続済みで会話枠がない場合は、実行依頼があるときに resolve-mount が返した mount_dir を使って `geminidock prepare-pool --dir "$mount_dir" --count 1` を実行する。これは Gemini に準備用メッセージを送る。
- 画面ロック中は解除を待つ。失敗時はエラーと未完了の作業を伝え、別サービスに自動転送しない。

[GeminiDock の導入手順](https://github.com/hejingzhouai/geminidock)
