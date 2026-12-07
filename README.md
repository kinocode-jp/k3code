# K3 Code

<p align="center">
  <a href="https://k3code.kinocode.jp">
    <img src="https://img.shields.io/badge/Official_Site-k3code.kinocode.jp-165EF0?style=for-the-badge" alt="Official Site" />
  </a>
  <a href="https://k3code.kinocode.jp/download">
    <img src="https://img.shields.io/badge/Download-macOS_%7C_Windows_%7C_Linux-0f172a?style=for-the-badge" alt="Download" />
  </a>
  <a href="./LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-22c55e?style=for-the-badge" alt="MIT License" />
  </a>
  <a href="https://github.com/pingdotgg/t3code">
    <img src="https://img.shields.io/badge/Upstream-T3_Code_Compatible-475569?style=for-the-badge" alt="Based on T3 Code" />
  </a>
</p>

> **K3 Code** は [T3 Code](https://github.com/pingdotgg/t3code) をベースに [Kinocode](https://kinocode.jp) がメンテナンスしているフォークです。T3 Tools Inc. との提携・公式サポート関係はありません。T3 Code は MIT ライセンスで提供されており、元の著作権表示は [LICENSE](./LICENSE) に保持しています。

K3 Code は、手元のマシンで動く複数のコーディングエージェントを 1 つの高速な UI でまとめて操作できるオープンソースアプリです。T3 Code の最新機能に継続追従しつつ、**日本語デフォルト UI・最大 8 ペインの画面分割・常駐ボット（`SOUL.md` / `MEMORY.md`）・`~/.t3` 非破壊の 1 クリック移行**を備えています。

- **公式サイト / ダウンロード**: https://k3code.kinocode.jp
- **T3 Code との比較 & 1クリック移行ガイド**: https://k3code.kinocode.jp/compare
- **常駐 Bot（`SOUL.md`）テンプレート集**: https://k3code.kinocode.jp/templates
- **リリース履歴**: https://k3code.kinocode.jp/changelog
- **コミュニティ / 要望・質問**: https://github.com/kinocode-jp/k3code/discussions

<p align="center">
  <img src="./apps/marketing/src/assets/k3-hero.webp" alt="K3 Code メイン画面" width="100%" />
</p>

| 項目                | T3 Code（本家） | K3 Code                                                                    |
| ------------------- | --------------- | -------------------------------------------------------------------------- |
| 初期表示言語        | 英語            | **日本語デフォルト（9 言語対応）**                                         |
| マルチペイン分割    | 単一ペイン中心  | **最大 8 ペインの縦横ネスト分割・D&D 入替**                                |
| 常駐ボット（Bots）  | —               | **`SOUL.md` / `MEMORY.md`（20世代履歴復元）・スケジュール / Webhook 実行** |
| データ保存先        | `~/.t3`         | **`~/.k3code`（`~/.t3` に書き込みなし・安全共存）**                        |
| T3 Code からの移行  | —               | **設定から 1 クリック（読み取り専用コピー）**                              |
| セキュリティ / 課金 | MIT / BYO       | **完全オープンソース・テレメトリなし・トークン再販なし・無料**             |

<details>
<summary>実機スクリーンショットをもっと見る（マルチペイン分割 / 常駐 Bot / 1クリック移行）</summary>

#### 最大 8 ペインのマルチペイン分割

![K3 Code マルチペイン分割](./apps/marketing/src/assets/k3-split-panes.webp)

#### 記憶を持つ常駐ボット（Bots）

![K3 Code 常駐ボット](./apps/marketing/src/assets/k3-bots.webp)

#### T3 Code からの 1 クリック非破壊移行

![K3 Code 1クリック移行](./apps/marketing/src/assets/k3-t3-import.webp)

</details>

Claude Code、Codex、Cursor、OpenCode、Grok Build、Antigravity、Kiro、Pi、Muse Code、fx、OpenAI 互換 API、および任意の [ACP](./docs/user/providers-acp.md) エージェントに対応しています。PC にセットアップ済みのエージェントをそのまま呼び出せます。

---

## 主な機能

### 自分のサブスクリプションで複数エージェントを統合

- **トークン再販なし**: すでに契約・サインイン済みの各エージェントをそのまま駆動します。
- **途中でのモデル切替・ハンドオフ**: スレッドの途中でプロバイダーやモデルを切り替え、別エージェントへ作業を引き継げます。
- **自動フォールバック**: プライマリプロバイダーでエラーが起きた際、あらかじめ設定したセカンダリプロバイダーへ自動で切り替えられます。

### マルチペイン分割ワークスペース（デスクトップ / Web）

- **最大 8 ペインの縦横ネスト分割**: VS Code や tmux のように画面を自由に分割し、複数スレッドやボットを並べて同時進行できます。
- **直感的な操作**: ドラッグ＆ドロップによるペイン配置・入れ替え・再分割、リサイズハンドル、サイドバーからの `Alt+クリック` / 中クリック / 右クリックメニューでの分割開きに対応しています。
- **ペインごとの独立制御**: フォーカス、キーボードショートカット、ターミナル、プレビューがペイン単位で独立して動作します。

### ボット（Bots）

- **目的と記憶を持つ常駐エージェント**: ボットごとに専用のホームフォルダと記憶ファイル（`SOUL.md` / `MEMORY.md`、過去バージョンの履歴復元付き）を持ち、サイドバーの専用セクションにまとまります。
- **テンプレートと自動化**: PR レビュアーや日報ボットなどのテンプレートから作成でき、定期スケジュールや Webhook で自動実行できます。
- **PC・スマホ両対応**: デスクトップ / Web だけでなく、モバイルアプリからもボットの作成・設定変更・ボット単位の完了通知オン/オフが行えます。

### スレッド管理と作業フロー

- **整理・検索**: プロジェクト横断検索、ピン留め、スヌーズ、対応済み（Settle）管理、サイドチャット（`/side`）に対応しています。
- **PR 連動の自動対応済み**: 紐づいた PR が「マージされたとき」と「クローズされたとき」それぞれ独立して自動で対応済みにするスイッチを設定できます。
- **スケジュールタスク & Webhook**: 定期実行・ワンショット実行・Webhook トリガーでバックグラウンド作業を自動化できます。

### Git・ワークツリー・PR 連携

- **スレッド単位の worktree**: 各スレッドを独立した Git worktree で動かし、作業が衝突しないようにできます。
- **レビューからマージまで完結**: 差分ビューアー、チェックポイントへの巻き戻し、コミット・プッシュ・PR 作成・レビュー返信・マージを UI から実行できます。複数リポジトリを束ねたプロジェクトにも対応しています。

### プレビュー・ターミナル・ファイル・デバイス

- **内蔵ブラウザ & セッション取り込み**: アプリ内プレビューで動作確認でき、既存ブラウザや T3 Code からのログインセッション取り込みにも対応しています。
- **内蔵ターミナル & ファイルプレビュー**: スレッドごとのターミナル、ファイルツリー、コード・Office 文書・SQLite などのプレビューを備えています。
- **モバイルデバイス操作**: iOS シミュレーターや Android エミュレーターを専用パネルから確認・操作できます。
- **ビジュアル返信**: エージェントが生成したグラフやモックアップなどの HTML をスレッド内にインライン表示できます。

### 入力支援・コンテキスト

- **音声入力**: ローカルモデルやクラウド経由の音声ディクテーションに対応しています。
- **リッチなコンテキスト添付**: `@` によるファイル参照、画像・ファイル添付、プロンプトの一時退避（Stash）、[SnapShot](./docs/user/snap-shot.md) 連携を利用できます。

### デスクトップ・Web・モバイル & リモート接続

- **1 つのサーバーを全端末で共有**: デスクトップ（Electron）、Web、モバイル（iOS / Android）のすべてで同じスレッド・ボットをリアルタイムに操作できます。
- **モバイルコンポーザーでの素早い操作**: 既存スレッド・新規スレッドのどちらでも、コンポーザーのモデルボタン横からキーボードを閉じずに推論エフォートを直接切り替えられます。
- **リモートアクセス**: ローカルネットワーク、Tailscale、リモートリレー経由の接続（ペアリング・暗号化プッシュ通知対応）や、[ゲストリンク](./docs/user/guest-links.md) での共有に対応しています。設定画面の「モバイル・リモート接続」からすぐに構成できます。

### 日本語デフォルト & T3 Code との安全な共存

- **日本語スタート**: 初回起動時から日本語 UI で使え、最初の画面や設定からいつでも表示言語を切り替えられます。
- **データ領域の分離**: K3 Code は `~/.k3code` にデータを保存し、T3 Code の `~/.t3` には一切書き込みません。初回起動時や「設定 → 一般」先頭のインポートメニューから、T3 Code の設定・プロバイダー・履歴・アプリ内ブラウザのログイン情報を安全に引き継げます。

---

## インストールと始め方

現在パッケージ版の正式リリースは準備中のため、ソースからビルドして利用します。手順は [開発・ビルド手順](./docs/operations/00_development.md#first-checkout) を参照してください。パッケージ版は準備ができ次第 [GitHub Releases](https://github.com/kinocode-jp/k3code/releases) に公開されます。

利用には、サインイン済みのエージェントが最低 1 つ必要です（例: [Claude Code](https://claude.com/product/claude-code) をインストールして `claude auth login` を実行）。各エージェントの設定手順は [プロバイダー設定](./docs/user/install.md#providers) を参照してください。

## T3 Code からの移行

既存の T3 Code のデータはそのまま残ります。引き継ぎ対象や手順の詳細は [T3 Code から引き継ぐ](./docs/user/import-from-t3-code.md) を参照してください。

---

## ドキュメント

- [インストールと初回起動](./docs/user/install.md)
- [T3 Code から引き継ぐ](./docs/user/import-from-t3-code.md)
- [ボット（Bots）](./docs/user/bots.md)
- [スレッド管理とサイドバー](./docs/user/thread-sidebar.md)
- [メッセージとコンテキスト入力](./docs/user/composer.md)
- [権限モード](./docs/user/permission-modes.md)
- [ソース管理（Git / PR）](./docs/user/source-control.md)
- [リモートアクセス（スマホ・別マシン）](./docs/user/remote-access.md)
- [キーボードショートカット](./docs/user/keybindings.md)
- [音声入力](./docs/user/voice-input.md)
- [デバイス（iOS / Android シミュレーター）](./docs/user/devices.md)
- [外部エージェントとの MCP 連携](./docs/user/outside-agents.md)
- [FAQ](./docs/user/faq.md)

全ドキュメントは [ドキュメント一覧](./docs/README.md) を、内部設計は [アーキテクチャ概要](./docs/internals/01_architecture.md) を参照してください。

## コントリビューション

Issue や Pull Request は [kinocode-jp/k3code](https://github.com/kinocode-jp/k3code) へお寄せください。事前に [CONTRIBUTING.md](./CONTRIBUTING.md) をご確認ください。

## ライセンス

[MIT](./LICENSE) — K3 Code is based on T3 Code, © T3 Tools Inc.
