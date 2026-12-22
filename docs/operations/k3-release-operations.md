# K3 Code リリース・運用ランブック

K3 Code の通常リリース、各ストア向けビルド自動化、および upstream（T3 Code）取り込みの運用手順をまとめています。

## 1. 通常リリース手順

1. 変更を `develop` にコミットし、検証（`vp run check`・関連テスト）を完了する。
2. 以下の 2 ファイルのバージョンを更新する（例: `0.2.13`）。
   - [`apps/marketing/src/lib/stats.ts`](../../apps/marketing/src/lib/stats.ts)（`DEFAULT_LATEST_VERSION`）
   - [`apps/mobile/app.config.ts`](../../apps/mobile/app.config.ts)（`appVersion`）
3. `develop` と `main` にプッシュし、リリースタグ（例: `v0.2.13`）をプッシュする。

```bash
git push origin develop
git push origin develop:main
git tag v0.2.13
git push origin v0.2.13
```

## 2. タグプッシュで自動実行されるワークフロー

`v*.*.*`（`-nightly.*` / `-preview.*` を除く）タグをプッシュすると、以下が自動起動します。

| 対象                                   | 自動処理内容                                                                                                                   | ワークフロー                                                                             |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| **Desktop（macOS / Windows / Linux）** | ビルド・署名・公証 → GitHub Releases 公開 → 既存ユーザーへ自動更新配信                                                         | [`.github/workflows/k3-release.yml`](../../.github/workflows/k3-release.yml)             |
| **Android**                            | リリース署名済み APK ビルド → GitHub Releases へ添付                                                                           | [`.github/workflows/k3-android-apk.yml`](../../.github/workflows/k3-android-apk.yml)     |
| **Windows Store (MSIX)**               | `.appx` 自動ビルド → Artifact 保存（`MS_STORE_*` 設定時は Partner Center へ自動提出）                                          | [`.github/workflows/k3-windows-store.yml`](../../.github/workflows/k3-windows-store.yml) |
| **iOS App Store / TestFlight**         | `macos-15` ランナーで `.ipa` ビルド → App Store Connect / TestFlight へ自動アップロード（Public リポジトリのため追加費用なし） | [`.github/workflows/k3-ios-appstore.yml`](../../.github/workflows/k3-ios-appstore.yml)   |
| **公式サイト**                         | `main` プッシュで Cloudflare Workers へ自動デプロイ                                                                            | [`.github/workflows/deploy-marketing.yml`](../../.github/workflows/deploy-marketing.yml) |

※ macOS デスクトップ版は App Sandbox 制約のため Mac App Store には出さず、公証済み DMG + アプリ内自動更新で運用します（upstream T3 Code と同一方針）。

## 3. 初回セットアップ（Secrets・リポジトリ権限）

### Google 連携のデスクトップ認証

Google Auth Platform のプロジェクト `k3-code` でデスクトップアプリ用クライアントを作成し、ダウンロードした JSON を GitHub Actions のリポジトリシークレット `K3CODE_GOOGLE_DESKTOP_OAUTH_JSON` に設定します。通常版と Microsoft Store 版のリリースでは必須です。Workspace、Colab、Drive への直接保存で共用します。ホスト管理者は secrets/google-oauth.json で上書きできます。一般利用者にクライアント登録を案内しないでください。各サービスの API の有効化、スコープの利用可否、公開設定と同意画面は配布管理者が確認します。

Gemini Web の残量照会には専用クライアントが必要です（共通クライアントは必要なスコープが許可されません）。ビルド時シークレット `K3CODE_GEMINI_OAUTH_JSON`、ホスト側の `secrets/gemini-oauth.json`、または環境変数 `GEMINI_OAUTH_CLIENT_ID` / `GEMINI_OAUTH_CLIENT_SECRET` で設定します。どれもないホストでは、残量確認のボタンを表示しません。リポジトリへ直接コミットしないでください。

デスクトップアプリのクライアント情報は配布物から取り出せます。ウェブアプリ用の秘密鍵、サービスアカウントや利用者のトークンは登録しないでください。一般配布前に、対象ユーザーと要求するスコープの審査状況を Google Auth Platform で確認します。テスト中は登録されたテストユーザーで接続を確認します。

### iOS App Store / TestFlight 自動化

`APPLE_API_KEY` / `APPLE_API_KEY_ID` / `APPLE_API_ISSUER` / `APPLE_TEAM_ID`（`D4JL5RA752`）は登録済みです。以下 2 つを **Settings → Secrets and variables → Actions** に登録すると有効になります（Mac での `.p12` 書き出し手順は Issue #47 参照）。

- `K3CODE_IOS_DIST_CERT_BASE64`: `Apple Distribution` 証明書（`.p12`）を `base64` 化した文字列
- `K3CODE_IOS_DIST_CERT_PASSWORD`: `.p12` 書き出し時のパスワード

※ 未登録の間はタグプッシュ時にエラーにせずスキップします。

### GitHub Releases 公開権限

- **Settings → Actions → General → Workflow permissions** を **`Read and write permissions`** に設定しておくと、`Publish GitHub Release` の `HTTP 403` を防げます。

### Windows Store Partner Center 自動提出（任意）

- Store App ID: `9MTZPJCPG7HJ`（詳細は [`04_microsoft-store.md`](04_microsoft-store.md) 参照）。
- 未設定のままでも `.appx` Artifact は自動生成されるため、Partner Center へ手動アップロード可能です。
- `msstore` CLI による自動提出まで有効化する場合は、Partner Center に Microsoft Entra ID テナントを関連付けてアプリ登録し、以下 5 つの Secrets を登録します。
  - `MS_STORE_TENANT_ID`
  - `MS_STORE_CLIENT_ID`
  - `MS_STORE_CLIENT_SECRET`
  - `MS_STORE_SELLER_ID`
  - `MS_STORE_APP_ID`（`9MTZPJCPG7HJ`）

## 4. upstream（T3 Code）取り込み運用

1. upstream 安定版タグ（例: `v0.1.17`）を fetch し、作業ブランチ（例: `chore/sync-upstream-v0.1.17`）で `git merge <tag> --no-commit` を実行する。
2. コンフリクト解消時に K3 独自実装（K3 ガイド Bot・Bot アイコン・カスタム Bot テンプレート・Quick Prompts 専用設定・K3 Relay・外部 MCP・`K3Migrations`・K3 ブランディング・Clerk / テレメトリ非導入）を保持する。
   - `apps/mobile-nitro` は K3 Code では未使用（[`AGENTS.md`](../../AGENTS.md) 参照）。
3. `pnpm install --no-frozen-lockfile`・`vp run i18n:generate`（Web / Mobile）・`vp run check`・主要単体テストを実行する。
4. 独立レビュー（別モデル含む）で指摘を解消してから `develop` / `main` へマージし、手順 1 の通りタグリリースする。
