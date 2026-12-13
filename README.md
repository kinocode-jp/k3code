# K3 Code

<p align="center">
  <a href="https://k3code.kinocode.jp">
    <img src="https://img.shields.io/badge/Official_Site-k3code.kinocode.jp-165EF0?style=for-the-badge" alt="Official Site" />
  </a>
  <a href="https://k3code.kinocode.jp/download">
    <img src="https://img.shields.io/badge/Download-macOS_%7C_Windows_%7C_Linux_%7C_Android-0f172a?style=for-the-badge" alt="Download" />
  </a>
  <a href="./LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-22c55e?style=for-the-badge" alt="MIT License" />
  </a>
  <a href="https://github.com/pingdotgg/t3code">
    <img src="https://img.shields.io/badge/Upstream-T3_Code_Compatible-475569?style=for-the-badge" alt="Based on T3 Code" />
  </a>
</p>

> **K3 Code** は [T3 Code](https://github.com/pingdotgg/t3code) をベースに [Kinocode](https://kinocode.jp) がメンテナンスしているフォークです。T3 Tools Inc. との提携・公式サポート関係はありません。T3 Code は MIT ライセンスで提供されており、元の著作権表示は [LICENSE](./LICENSE) に保持しています。

K3 Code は、手元のマシンで動く複数のコーディングエージェントを 1 つの高速な UI でまとめて操作できるオープンソースアプリです。T3 Code の最新機能（v0.1.15 相当）に継続追従しつつ、**日本語デフォルト UI・最大 8 ペインの画面分割・常駐ボット（`SOUL.md` / `MEMORY.md`）・`~/.t3` 非破壊の 1 クリック移行・完全 E2E 暗号化の「K3 Connect」リモート接続・外部エージェント向けコード操作 MCP & stdio MCP Hub・利用上限（Spend Limits）と 2 段階コードレビュー**を備えています。

- **公式サイト / ダウンロード**: https://k3code.kinocode.jp
- **実践ガイド（マルチペイン・スマホ連携・MCP）**: https://k3code.kinocode.jp/guides
- **T3 Code との比較 & 1クリック移行ガイド**: https://k3code.kinocode.jp/compare
- **常駐 Bot（`SOUL.md`）テンプレート集**: https://k3code.kinocode.jp/templates
- **リリース履歴**: https://k3code.kinocode.jp/changelog
- **コミュニティ / 要望・質問**: https://github.com/kinocode-jp/k3code/discussions

<p align="center">
  <img src="./apps/marketing/src/assets/k3-hero.webp" alt="K3 Code メイン画面" width="100%" />
</p>

| 項目                | T3 Code（本家）  | K3 Code                                                                                             |
| ------------------- | ---------------- | --------------------------------------------------------------------------------------------------- |
| 初期表示言語        | 英語             | **日本語デフォルト（アプリ 11 言語 / 公式サイト 10 言語対応）**                                     |
| マルチペイン分割    | 単一ペイン中心   | **最大 8 ペインの縦横ネスト分割・D&D 入替**                                                         |
| 常駐ボット（Bots）  | —                | **`SOUL.md` / `MEMORY.md`（20世代履歴復元）・スケジュール / Webhook 実行**                          |
| リモート接続        | T3 Connect       | **K3 Connect（Kinocode Cloud / 自前 `k3-relay` 両対応・E2E 暗号化・無人ホスト登録・作業状況通知）** |
| 外部 MCP 連携       | スレッド操作中心 | **External Code MCP（並列読取・自動ロールバック付編集）＋ stdio MCP Hub＋公開 `/mcp` 受け口**       |
| コスト・品質管理    | 基本表示         | **セッション/日別/月別 Spend Limits（+25% 延長）・補助モデル分離・2 段階対立コードレビュー**        |
| データ保存先        | `~/.t3`          | **`~/.k3code`（`~/.t3` に書き込みなし・安全共存）**                                                 |
| T3 Code からの移行  | —                | **設定から 1 クリック（読み取り専用コピー）**                                                       |
| セキュリティ / 課金 | MIT / BYO        | **完全オープンソース・テレメトリなし・トークン再販なし・無料**                                      |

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

### 自分のサブスクリプションで複数エージェントを統合・コスト管理

- **トークン再販なし**: すでに契約・サインイン済みの各エージェントをそのまま駆動します。
- **途中でのモデル切替・ハンドオフ・自動フォールバック**: スレッドの途中でプロバイダーやモデルを切り替えたり、障害時にあらかじめ設定したセカンダリプロバイダーへ手動（1 クリック）または自動で切り替えられます。
- **補助モデル（Auxiliary Model）ルーティング**: タイトル生成などの軽量タスクを低コストな補助モデルに振り分け、メインのトークン消費を抑えます。
- **利用上限（Spend Limits）と +25% 延長**: セッション単位・日次・月次の利用コスト上限を設定・強制でき、上限到達時には Web / モバイル UI から +25% 単位でセッションを延長できます。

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

### Git・ワークツリー・2 段階レビュー・PR 連携

- **スレッド単位の worktree と子 worktree 統合**: 各スレッドを独立した Git worktree で動かし、作業が衝突しないようにできます。並列タスク向けに子 worktree の統合・クリーンアップを行う MCP ツール（`t3_worktree_merge_back` 等）も備えています。
- **2 段階対立コードレビュー & ハンク単位リバート**: 検証済みの指摘だけを返す 2 段階コードレビュー（`t3_code_review`）、レビューガイドの注意マーカー検証、Diff ハンクチェックリストからの安全な逆適用リバートに対応しています。
- **コード構造マップ & 共有スクラッチパッド**: シンボル定義・参照・リポジトリマップ取得（`t3_code_repo_map` / `t3_code_find_symbol` / `t3_code_find_references`）や、スレッド間で情報をやり取りできる共有スクラッチパッドを利用できます。
- **レビューからマージまで完結**: 差分ビューアー、チェックポイントへの巻き戻し、コミット・プッシュ・PR 作成・レビュー返信・マージを UI から実行できます。複数リポジトリを束ねたプロジェクトにも対応しています。

### プレビュー・ターミナル・ファイル・デバイス

- **内蔵ブラウザ & セッション取り込み**: アプリ内プレビューで動作確認でき、既存ブラウザや T3 Code からのログインセッション取り込みにも対応しています。
- **内蔵ターミナル & ファイルプレビュー**: スレッドごとのターミナル、ファイルツリー、コード・Office 文書・SQLite などのプレビューを備えています。
- **モバイルデバイス操作**: iOS シミュレーターや Android エミュレーターを専用パネルから確認・操作できます。
- **ビジュアル返信**: エージェントが生成したグラフやモックアップなどの HTML をスレッド内にインライン表示できます。

### 入力支援・コンテキスト

- **音声入力**: ローカルモデルやクラウド経由の音声ディクテーションに対応しています。
- **リッチなコンテキスト添付**: `@` によるファイル参照、画像・ファイル添付、プロンプトの一時退避（Stash）、[SnapShot](./docs/user/snap-shot.md) 連携を利用できます。

### デスクトップ・Web・モバイル & K3 Connect（E2E リモート接続）

- **1 つのサーバーを全端末で共有**: デスクトップ（Electron）、Web、モバイル（iOS / Android）のすべてで同じスレッド・ボットをリアルタイムに操作できます。
- **Kinocode クラウド / セルフホスト（`k3-relay`）の 2 択**:
  - **Kinocode クラウド（かんたん・おすすめ）**: Kinocode アカウント等でログインするだけで PC・スマホ・サーバーを自動接続。
  - **セルフホスト（アカウント不要・完全自前）**: 自前の中継サーバー（`k3-relay`）の URL を指定するだけで、Kinocode アカウントを使わずに同等の機能を利用できます。
- **エンドツーエンド暗号化と透明性**: 普段の操作・チャット・コード・通知・ゲスト共有リンクはすべて端末間で E2E 暗号化され、中継サーバーからは読めません（メールアドレス等の個人情報も非保存）。
- **無人ホスト登録（`t3 connect --for <accountId>`）**: ヘッドレスサーバーや VPS 側にアカウント資格情報を保存せず、8 文字の確認コードを使って他の端末からワンタップで承認・接続できます。
- **拡張リモート機能**:
  - **モバイル作業状況通知**: E2E 暗号化プッシュ通知で Android / iOS のウィジェット・常時表示通知へ作業状況をリアルタイム配信。
  - **E2E ゲスト共有リンク & 公開 Webhook 受け口**: ブラウザ内完結の E2E [ゲストリンク](./docs/user/guest-links.md) や、自動化の公開 Webhook 受け口（既定オフ、オフライン時は未保存）に対応。
- **モバイルコンポーザーでの素早い操作**: 既存スレッド・新規スレッドのどちらでも、コンポーザーのモデルボタン横からキーボードを閉じずに推論エフォートを直接切り替えられます。

### 外部エージェント & MCP 連携（External Code MCP / stdio MCP Hub）

Gemini Web・ChatGPT・Claude Code などの外部クライアントから、OAuth 2.1 対応の公開 MCP エンドポイント（**K3 Connect 外部 MCP `/mcp`**、既定オフ・ログ非保存）やローカル HTTPS 経由で安全に K3 Code 環境を操作できます。詳細は [外部エージェントとの MCP 連携](./docs/user/outside-agents.md) を参照してください。

- **直接コード操作ツール群（`ext_*`）**:
  - `ext_workspace_snapshot`: ディレクトリツリー・Git 状態・スクリプトを 1 回で取得
  - `ext_files_read_batch` / `ext_files_search_batch`: 最大 20 ファイル並列読込（機密ファイルブロック＆シークレット自動マスク付き）と並列検索
  - `ext_code_map` / `ext_code_find_symbol` / `ext_code_find_references`: 構造マップ・シンボル定義・参照検索
  - `ext_files_patch` / `ext_run_command`: 複数ファイルのアトミック編集（検証失敗時は自動ロールバック）および出力自動圧縮付きのテスト・ビルド実行
- **ローカル stdio MCP Hub カタログモード**: `ext_mcp_list_servers` / `ext_mcp_search_tools` / `ext_mcp_call_tool` により、K3 Code 内で許可したローカル stdio MCP サーバーを外部クライアントからも遅延接続・シークレットマスク付きで利用できます。
- **4 段階プロファイル & 即時停止**: デスクトップ / Web（「設定 → Tools」、公開 `/mcp` 受け口は「設定 → 共有とアクセス → K3 Connect」）およびモバイル（「Settings → Threads」）から **`Off` / `Read-only` / `Standard` / `Power`** のプロファイル選択、プロジェクト単位の許可設定、ワンタップの **Writes paused（書き込み一時停止）** を行えます。

### 日本語デフォルト & T3 Code との安全な共存

- **日本語スタート**: 初回起動時から日本語 UI で使え、最初の画面や設定からいつでも表示言語を切り替えられます。
- **データ領域の分離**: K3 Code は `~/.k3code` にデータを保存し、T3 Code の `~/.t3` には一切書き込みません。初回起動時や「設定 → 一般」先頭のインポートメニューから、T3 Code の設定・プロバイダー・履歴・アプリ内ブラウザのログイン情報を安全に引き継げます。

---

## インストールと始め方

インストーラーは [公式ダウンロードページ](https://k3code.kinocode.jp/download) または [GitHub Releases](https://github.com/kinocode-jp/k3code/releases) から入手できます。ソースから直接ビルドする場合は [開発・ビルド手順](./docs/operations/00_development.md#first-checkout) を参照してください。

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
