# Microsoft Store (Windows MSIX) 配信手順

Windows 版 K3 Code を Microsoft Store（MSIX / `.appx` 形式）で配布するための手順です。
MSIX 形式で提出すると Microsoft 側で自動再署名されるため、**個人開発者でもコード署名証明書なし（完全無料）で初回から Windows SmartScreen 警告をゼロ**にできます。

---

## 1. 事前準備（一度だけ・無料）

1. **個人開発者アカウント作成**
   - [Microsoft Store Developer Portal](https://storedeveloper.microsoft.com) で **Individual developer（無料）** を選択し、本人確認書類＋セルフィーで登録します（クレジットカード不要）。
2. **アプリ名の予約**
   - Partner Center → **Apps and games** → **New product** → **MSIX or PWA app** を選択し、アプリ名（例: `K3 Code`）を予約します。
3. **Package Identity の確認**
   - 作成したアプリの **Product management → Product Identity** 画面を開き、次の 3 つの値を控えます：
     - `Package/Identity/Name`（例: `12345Kinocode.K3Code`）
     - `Package/Identity/Publisher`（例: `CN=11111111-2222-3333-4444-555555555555`）
     - `Package/Properties/PublisherDisplayName`（Partner Center 上の表示名）

---

## 2. 登録済みの Store Identity（既定値としてコード・CI に反映済み）

| 項目                                      | 値                                               |
| ----------------------------------------- | ------------------------------------------------ |
| `Package/Identity/Name`                   | `kinocode.jp.K3Code`                             |
| `Package/Identity/Publisher`              | `CN=81C4E95C-3001-44B8-A896-3BCE988FEC96`        |
| `Package/Properties/PublisherDisplayName` | `kinocode.jp`                                    |
| `Store ID`                                | `9MTZPJCPG7HJ`                                   |
| `Store URL`                               | `https://apps.microsoft.com/detail/9MTZPJCPG7HJ` |

審査通過後に GitHub リポジトリ（`kinocode-jp/k3code` → **Settings → Secrets and variables → Actions → Variables**）へ次を設定します：

| Variable 名                  | タイミング | 設定する値                                       |
| ---------------------------- | ---------- | ------------------------------------------------ |
| `PUBLIC_MICROSOFT_STORE_URL` | 公開後     | `https://apps.microsoft.com/detail/9MTZPJCPG7HJ` |

> `PUBLIC_MICROSOFT_STORE_URL` を設定して `Deploy Marketing Site` を再実行すると、`https://k3code.kinocode.jp/` と `/download` の Windows メインボタンが自動的に Microsoft Store へ切り替わります（`.exe` 直リンクも補助リンクとして残ります）。

---

## 3. パッケージのビルド（GitHub Actions）

1. GitHub の **Actions → K3 Code Windows Store (MSIX) → Run workflow** を実行します。
   - `version`: 例 `0.2.10`（空欄なら最新安定タグを自動採用）
   - `require_store_identity`: 本番提出時は `true`（テストビルドだけ先に試したい場合は `false`）
2. 完了後、Artifacts（保管期限 3 日間）から `k3code-windows-store-<version>-x64`（`K3-Code-<version>-x64.appx`）をダウンロードします。期限を過ぎた場合は本ワークフローを再実行して再生成できます。

> **技術仕様**:
>
> - Store 用ビルドでは `app-update.yml` を同梱せず、アプリ起動時も `process.windowsStore === true` を検知して自前アップデーターを無効化します。アプリは Microsoft Store の公開カタログから端末に対応する新しいバージョンを検出して通知します。実際の配信対象の判定とインストールは Microsoft Store が行うため、段階配信中は通知後すぐに更新できない場合があります。
> - Store タイル用アイコンは `apps/desktop/resources/appx/` から自動同梱されます。

---

## 4. Partner Center への提出

1. Partner Center のアプリ提出画面（**Submission → Packages**）に `K3-Code-<version>-x64.appx` をアップロードします。
2. **Properties / Submission options** の審査担当者向けメモ（Notes for certification）に次を記載しておくとスムーズです：
   - K3 Code is an open-source desktop GUI for local coding agents (`claude`, `codex`, `git`, `wsl`, local terminal). It requires `runFullTrust` to spawn user-installed developer CLI tools and access local project folders chosen by the user.
3. 審査通過後、発行された Store URL を `PUBLIC_MICROSOFT_STORE_URL` に登録し、**Deploy Marketing Site** を実行します。
