import type { Messages } from "./en";

export const ja: Messages = {
  layout: {
    defaultTitle: "K3 Code",
    defaultDescription:
      "K3 Code は T3 Code の最新版に準拠した Kinocode 製のオープンソースフォーク。マルチペイン分割、記憶を持つ Bot 機能、ボタン 1 つの T3 設定移行、完全クリーンなセキュリティ設計を備えています。",
    socialImageAlt:
      "K3 Code：T3 Code 準拠・Bot 機能とマルチペイン分割、ボタン 1 つの T3 移行を備えたオープンソースのコーディングエージェント UI。",
    homeLabel: "K3 Code ホーム",
    navFeatures: "独自機能",
    navMigration: "T3 移行",
    navSecurity: "セキュリティ",
    download: "ダウンロード",
    starsLabel: "GitHub で K3 Code にスターを付ける（{stars} スター）",
    githubStars: "GitHub · {stars}",
    githubLabel: "GitHub",
    language: "言語",
    mitLicensed: "MIT ライセンス",
    basedOnT3:
      "T3 Code（MIT）をベースにした Kinocode 製フォーク · T3 Tools Inc. とは提携関係にありません",
    upstreamLink: "本家 T3 Code",
    shareOnX: "X でシェア",
    shareText:
      "K3 Code: T3 Code 最新準拠のオープンソースフォーク。最大8ペイン分割・記憶を持つ常駐Bot・ボタン1つのT3移行・完全クリーン設計。",
    keywords:
      "K3 Code, T3 Code フォーク, T3 Code クローン, T3 Code 日本語, コーディングエージェント UI, Claude Code GUI, Codex GUI, マルチペイン分割, 常駐 Bot, Kinocode, オープンソース MIT",
  },
  home: {
    title: "K3 Code | T3 Code 準拠・Bot とペイン分割を備えたエージェント UI",
    description:
      "T3 Code（v0.1.15 追従）に準拠しつつ、最大 8 ペイン分割、常駐 Bot、E2E リモート接続「K3 Connect」、External Code MCP & stdio MCP Hub、利用上限管理と 2 段階コードレビュー、ボタン 1 つの T3 設定移行を実現したオープンソース UI。",
    forkBadge: "T3 Code 最新準拠フォーク · MIT オープンソース · 日本語対応",
    heroTitle: ["T3 Code の最新に準拠。", "Bot とペイン分割を備えた", "次世代エージェント UI。"],
    heroSub:
      "K3 Code は T3 Code をベースに Kinocode が開発するオープンソースのクローン（フォーク）です。本家の最新機能に追従しながら、マルチペイン分割・常駐 Bot・ボタン 1 つの T3 設定移行・完全クリーンなセキュリティ設計を提供します。",
    downloadForMac: "macOS 版をダウンロード",
    downloadForWindows: "Windows 版をダウンロード",
    downloadForLinux: "Linux 版をダウンロード",
    downloadForAndroid: "Android 版をダウンロード",
    downloadDefault: "K3 Code をダウンロード",
    otherPlatforms: "全プラットフォーム一覧",
    sourceLink: "GitHub でソースを見る",
    forkNotice:
      "K3 Code は {t3}（MIT ライセンス）をベースに Kinocode がメンテナンスする独立フォークです（T3 Tools Inc. との提携はありません）。",
    screenshotAlt: "複数のコーディングエージェントをひとつの高速な画面で操作する K3 Code",

    exclusiveEyebrow: "K3 Code だけの独自機能",
    exclusiveTitle: "T3 Code の最新機能はそのまま。並列開発を加速する独自拡張。",
    exclusiveSub:
      "本家 T3 Code（v0.1.15 相当）のアップデートを継続的に取り込みつつ、マルチペイン分割・常駐 Bot・E2E の K3 Connect・External Code MCP・コスト上限と 2 段階レビューなどの独自機能を追加しています。",

    panesBadge: "デスクトップ / Web",
    panesTitle: "マルチペイン分割ワークスペース",
    panesBody:
      "タブを切り替える手間をなくし、複数のエージェント・Bot・差分・ターミナルを 1 画面に並べて同時進行。VS Code や tmux のように縦横ネストで自由に分割できます。",
    panesPoints: [
      "最大 8 ペインまでの縦横ネスト分割に対応",
      "ドラッグ＆ドロップで配置・入れ替え・リサイズ、サイドバーから Alt+クリックで即分割",
      "フォーカス・ショートカット・ターミナル・プレビューがペイン単位で独立動作",
    ],
    panesVisualActive: "実行中",
    panesVisualBot: "Bot",
    panesVisualDiff: "差分 & ターミナル",

    botsBadge: "デスクトップ / Web / モバイル",
    botsTitle: "目的と記憶を持つ常駐 Bot 機能",
    botsBody:
      "PR レビュアーや日報担当など、役割と専用ホームフォルダを持つ常駐エージェントを作成。定期スケジュールや Webhook で自動実行し、スマホからも管理・通知設定ができます。",
    botsPoints: [
      "Bot ごとに SOUL.md / MEMORY.md を保持（過去 20 世代の履歴復元付き）",
      "テンプレートから即作成、定期スケジュール・Webhook トリガーに対応",
      "PC だけでなくモバイルアプリからも作成・設定・Bot 単位の完了通知 ON/OFF が可能",
    ],
    botsVisualMemory: "記憶ファイル",
    botsVisualHistory: "20 世代の履歴を保存",
    botsVisualSchedule: "4 時間ごと · Webhook",

    connectBadge: "デスクトップ / Web / モバイル",
    connectTitle: "K3 Connect（E2E リモート接続 & 公開 /mcp）",
    connectBody:
      "自宅 PC や VPS の K3 Code にスマホ・外出先のブラウザから安全にアクセス。Kinocode クラウド（簡単ログイン）とセルフホスト（k3-relay / アカウント不要）の 2 択を選べ、普段の操作・会話・通知・ゲスト共有はすべて完全 E2E 暗号化されます。",
    connectPoints: [
      "Kinocode クラウド（ログインで自動接続）と自前 k3-relay（アカウント不要）が同等に使える 2 択 UX",
      "VPS 向け無人ホスト登録（k3 connect --for <accountId>）：サーバー側に資格情報を保存せず 8 文字コードで安全承認",
      "E2E モバイル作業状況通知・ブラウザ E2E ゲスト共有・公開 Webhook ＆ OAuth 2.1 外部 /mcp 受け口（既定オフ・ログ非保存）",
    ],
    connectVisualTitle: "K3 Connect",
    connectVisualE2E: "完全 E2E 暗号化 · メール等非保存",
    connectVisualCloudTitle: "Kinocode クラウド（おすすめ）",
    connectVisualCloudDesc: "ログインだけで PC・スマホ・VPS を自動接続",
    connectVisualSelfHostTitle: "セルフホスト（k3-relay）",
    connectVisualSelfHostDesc: "自前リレー URL を指定 · アカウント不要",
    connectVisualTags: ["k3 connect --for", "作業状況通知", "ゲスト共有", "公開 /mcp (OAuth 2.1)"],

    mcpBadge: "外部 AI 連携 & コスト・品質ガード",
    mcpTitle: "External Code MCP・Spend Limits・2 段階レビュー",
    mcpBody:
      "Gemini Web・ChatGPT・Claude Code などの外部クライアントから OAuth 2.1 経由でリポジトリ調査や自動ロールバック付き編集を安全に許可。同時に利用上限（Spend Limits）・補助モデル・2 段階対立レビューで予算とコード品質を守ります。",
    mcpPoints: [
      "External Code MCP（ext_*）＆ローカル stdio MCP Hub：4 段階プロファイル（Off / Read-only / Standard / Power）と即時書き込み停止",
      "セッション/日別/月別 Spend Limits（+25% 延長可）に加え、軽量タスク向け補助モデル分離と手動・自動フォールバックを搭載",
      "検証済み指摘だけを返す 2 段階対立レビュー（t3_code_review）、ハンク単位リバート、共有スクラッチパッド、子 worktree マージ MCP",
    ],
    mcpVisualTitle: "External Code MCP & ガードレール",
    mcpVisualProfile: "プロファイル: Standard（失敗時自動ロールバック）",
    mcpVisualCap: "利用上限: $25/日 · 補助モデルルーティング有効",
    mcpVisualGuard: "Writes paused 即時遮断 · 機密自動マスク有効",

    migrationEyebrow: "ワンクリック移行",
    migrationTitle: "ボタン 1 つで、T3 Code の設定をそのまま移行。",
    migrationBody:
      "すでに T3 Code をお使いなら、再設定は不要です。K3 Code のデータは ~/.k3code に完全分離され、T3 Code の ~/.t3 には一切書き込みません。安全に共存しながら、ワンクリックで引き継げます。",
    migrationPoints: [
      "読み取り専用インポート：~/.t3 を一切変更せず、T3 Code と安全に共存",
      "置き換え前に .before-import バックアップを自動作成",
      "作業中スレッドやスケジュールタスクは重複実行を防ぐため一時停止状態で移行",
      "初回起動ウィザード、または「設定 → 一般」からいつでも実行可能",
    ],
    migrationCardTitle: "T3 Code からインポート",
    migrationCardBadge: "読み取り専用 · ~/.t3 は無変更",
    migrationItems: [
      { label: "設定とキーボードショートカット", detail: "テーマ・各種設定・キー割り当て" },
      { label: "プロバイダー設定", detail: "構成済みのハーネスとデフォルト設定" },
      { label: "セッションと履歴", detail: "すべてのスレッドと添付ファイル" },
      { label: "アプリ内ブラウザのログイン", detail: "プロファイル取り込み（Windows）" },
    ],
    migrationCardButton: "T3 Code からインポート",

    securityEyebrow: "クリーンなセキュリティ設計",
    securityTitle: "セキュリティ的に、完全にクリーン。",
    securityBody:
      "隠れたテレメトリ、勝手なデータ送信、トークンの再販は一切ありません。K3 Code は MIT ライセンスの完全オープンソースとして全コードを公開しており、本家 T3 Code との差分を誰でも検証できます。",
    securityPillars: [
      {
        title: "100% オープンソース（MIT）",
        body: "すべてのソースコードを GitHub に公開。本家 T3 Code からの差分をコミット単位で確認できます。",
      },
      {
        title: "テレメトリ・不正通信ゼロ",
        body: "隠しトラッキングや広告・外部への無断送信は一切なし。ローカル完結で安心して利用できます。",
      },
      {
        title: "データ領域の完全分離（~/.k3code）",
        body: "T3 Code の ~/.t3 とは完全に独立して保存。既存環境や認証情報を壊す心配がありません。",
      },
      {
        title: "最新 T3 Code の修正に追従",
        body: "本家 T3 Code の最新アップデートとセキュリティパッチを継続的に取り込み、常に安全な状態を保ちます。",
      },
    ],

    harnessTitle: "自分のサブスクリプションをそのまま活用",
    harnessBody:
      "K3 Code はトークンの上乗せ販売を行いません。Claude Code、Codex、Antigravity、OpenCode、Cursor、Grok、Kiro、Pi、OpenAI 互換 API、さらに任意の ACP エージェントまで、すでに契約済みの認証情報でそのまま動かせます。",
    googleSignIn: "Google でサインイン",
    harnessPoints: [
      "トークン再販なし・独自の利用制限なし",
      "セッション/日別/月別 Spend Limits と軽量タスク用補助モデル分離",
      "スレッド途中でのモデル切替・手動/自動フォールバック・ACP 対応",
    ],

    gitVisualLabel:
      "K3 Code の Git ワークフローの図：diff を確認し、変更をコミットしてプッシュし、プルリクエストを作成する。",
    prReady: "準備完了",
    prCommits: "3 コミット",
    viewDiff: "diff を表示",
    openPullRequest: "プルリクエストを作成",
    commitPush: "コミット＆プッシュ",
    gitTitle: "スレッド別 worktree と、ボタン 1 つの PR 作成。",
    gitBody:
      "各スレッドを独立した Git worktree で動かすため、並列作業でも衝突しません。インライン差分レビュー、チェックポイントへの巻き戻し、PR の作成・マージまで UI だけで完結します。",
    gitPoints: [
      "スレッド単位の Git worktree & 子 worktree マージ MCP で安全に並列実行",
      "2 段階対立コードレビュー（t3_code_review）＆ Diff ハンク単位リバート",
      "PR のマージ／クローズ連動でスレッドを自動対応済み（Settle）",
      "共有スクラッチパッド・複数リポジトリ・既存の GitHub 認証に対応",
    ],

    openTitle: "すべて透明。自分でビルドもフォークも自由。",
    openPoints: [
      {
        lead: "すべての差分を検証可能。",
        rest: "GitHub 上で本家 T3 Code との違いをいつでも確認できます。",
      },
      {
        lead: "日本語デフォルト＆多言語対応。",
        rest: "初回から日本語 UI で使え、英語・中国語ほか 10 言語以上へいつでも切替できます。",
      },
      {
        lead: "ソースから即ビルド。",
        rest: "手元でクローンして動かしたり、自分の開発環境に合わせて拡張できます。",
      },
    ],
    stars: "{stars} スター",
    forkOnGithub: "GitHub リポジトリを見る",
    browseUpstream: "本家 T3 Code を見る",

    faqEyebrow: "よくある質問",
    faqTitle: "導入前の疑問をまとめて解決",
    faqItems: [
      {
        q: "K3 Code と本家 T3 Code の違いは何ですか？",
        a: "K3 Code は本家 T3 Code（MIT ライセンス）の最新版に継続追従しつつ、Kinocode が独自機能を追加したフォークです。最大 8 ペインの画面分割、SOUL.md / MEMORY.md（20 世代履歴復元付き）を持つ常駐 Bot、ボタン 1 つの T3 Code 移行、日本語デフォルト対応などを備えています。",
      },
      {
        q: "T3 Code から移行すると、元の T3 Code のデータは消えたり壊れたりしますか？",
        a: "いいえ。K3 Code のデータは ~/.k3code に完全分離されており、T3 Code の ~/.t3 には一切書き込みません（読み取り専用インポート）。両方のアプリを安全に共存でき、置き換え前には .before-import バックアップも自動作成されます。",
      },
      {
        q: "セキュリティ的に安全ですか？怪しい通信やテレメトリはありませんか？",
        a: "はい、完全にクリーンです。K3 Code は MIT ライセンスの 100% オープンソースとして GitHub に全コードを公開しており、隠れたテレメトリや無断データ送信、トークン再販は一切ありません。本家 T3 Code からの差分も誰でも検証できます。",
      },
      {
        q: "K3 Connect は Kinocode アカウントなしでもセルフホストできますか？",
        a: "はい。K3 Connect は「Kinocode クラウド（ログインだけで簡単接続）」と「セルフホスト（k3-relay Docker イメージ / アカウント不要）」の 2 択に対応しています。どちらを使っても通常の操作・会話・通知・ゲスト共有は E2E 暗号化され、サーバー側からは読めません。",
      },
      {
        q: "外部 MCP や利用コストが暴走しないための保護機能はありますか？",
        a: "はい。公開 /mcp 受け口は既定オフ・ログ非保存・OAuth 2.1 必須です。設定画面で Off / Read-only / Standard / Power を選び、対象プロジェクトや stdio MCP サーバーを制限したり、ワンクリックで書き込みを一時停止できます。セッション・日次・月次の Spend Limits によるコスト上限管理も備えています。",
      },
      {
        q: "K3 Code は無料で使えますか？",
        a: "はい、K3 Code 本体およびすべての機能は完全無料・MIT ライセンスです。すでにお持ちの Claude Code、Codex、Cursor、OpenCode、Grok、Antigravity などのサブスクリプションや認証情報をそのまま接続して利用できます。",
      },
    ],

    ctaTitle: "T3 Code の体験を、もう一段上へ。",
    ctaSub:
      "K3 Code は無料・オープンソース。今すぐダウンロードして、ボタン 1 つで T3 Code の設定を引き継ぎ、Bot とペイン分割を使い始めましょう。",
  },
  download: {
    title: "K3 Code をダウンロード（macOS / Windows / Linux）| K3 Code",
    description:
      "K3 Code デスクトップアプリ（macOS、Windows、Linux）を直接ダウンロード。T3 Code 準拠・MIT ライセンスのオープンソースフォーク。",
    breadcrumb: "ダウンロード",
    heading: "K3 Code をダウンロード",
    channelLabel: "リリースチャンネル",
    stable: "安定版",
    nightly: "Nightly",
    intelNote: "Intel Mac をお使いですか？ {link}。",
    intelLink: "x64 版をダウンロード",
    armNote: "ARM 環境をお使いですか？ arm64 版の {deb} または {appimage} をダウンロード。",
    linuxNote: "Linuxでは、アプリ内更新を利用するにはAppImageを展開せずに実行してください。",
    sourceTitle: "ソースからビルド",
    sourceNote: "GitHub からソースコードを取得し、ご自身でビルドして起動することもできます：",
    migrationHint:
      "T3 Code をお使いの方へ：K3 Code 起動後に「T3 Code からインポート」を押すだけで、~/.t3 を変更せずに設定・履歴を安全に引き継げます。",
    allBuilds: "すべてのビルドとチェックサムは {link} に公開されています",
    releasesPage: "GitHub Releases ページ",
    builtAgo: "{age}にビルド",
    releasesFallback: "GitHub Releases",
  },
};
