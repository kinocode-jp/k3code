## 2026-12-19 v0.2.29 のテスト修正

87f221624e を develop にローカルコミット。Web 223 件、モバイルと OpenCode 32 件、サーバー 102 件が成功。GitManager は 101 件成功後に Windows のリンク作成で失敗した 1 件を修正して単独再実行で成功。計 459 件成功、環境条件により 5 件スキップ。録画テストは指定の Node.js 26.14.0 で確認。Linux 専用の Antigravity テストと GitHub CI の再確認は未実施。main 反映・配布なし。

## 2026-12-19 キノコード接続のモデル選択

K3 Code の provider-opencode で、キノコード接続だけ AI Runner の公開一覧と apiService.ts の固定候補を照合し、Astra 6.3、Sol 6.2、Luna 6、Sonnet・Haiku・Opus 5.5、Gemini 4 Carbon・Neon・Hydrogen、DeepSeek V4.1 Flash の最大 10 件に制限。手動追加分は保存したまま候補から除外。該当なしの場合は接続エラー。API サービスと利用量のテスト 20 件、変更コードの型・書式・静的検査に合格。関連検査では Windows パスの比較、OpenCode 1 のプロジェクト別一覧のタイムアウト、バイナリ更新時の HTTP 検査の 3 件が失敗。実アカウントでの確認は未実施。v0.2.29（c76fd22c25）を main・develop に反映。配布処理 50344257079 成功。デスクトップ正式版と更新情報の公開、公式サイトの反映、Microsoft Partner Center への提出を確認。全体 CI 50344256372 とローカル check:changed は失敗。Android 50344257221 と iOS 50344256872 は公開確認時点で処理中。

## 2026-12-17 v0.2.23 統合・配布

利用者によるリレー更新完了の連絡後に再確認。公式リレーは HTTP 200、v0.2.23 のコミットと検証済みイメージのダイジェストが一致。Kinocode 認証、Android・iOS・iOS Sandbox 通知、MCP 有効、Webhook 無効を公開情報で確認。Issue #49 はオープン。更新時の DB・設定の退避と切り戻し準備はこの端末からは未確認。

同日、公式リレーで Android 15 エミュレーターから Kinocode 認証を実施。登録済み PC 1 台が自動で追加され、再起動とバックグラウンド復帰後も K3 Connect 経由で接続済み。更新の開始だけを一度早めて、新しいトークンの検証・有効期限の延長・端末への保存・更新後の一覧取得を確認。サインアウト後は再起動と再度の前面復帰でも未ログインを維持し、元の直接接続 1 台だけが残った。配布 APK は x86_64 で起動できず、v0.2.23 のコードを開発版で確認。iOS の実機検証は未実施。

本番の専用テストホストはペアリング後、切断前後の RPC が成功し、検証用の接続許可を解除。隔離環境は PC 1 台から 2 台への自動追加、並行同期で重複なし、両方への再接続、サインアウト時の両端末の許可失効と再同期 2 回でアカウント通信 0 件を確認。検証用コードは撤去済み。

配布4ジョブすべて成功。iOS は 3.0.0 (17) を App Store Connect にアップロード。Apple のログはエラーなし、2027年4月以降の iOS 27 SDK 要件に関する警告1件。App Store の一般公開・Microsoft Store の審査完了は未確認。

GitHub Releases でデスクトップ版と Android APK を公開し、公式ダウンロードページの6リンクと更新用 YAML 4件を確認。APK は公開 SHA-256、v0.2.22 と同じ署名、versionCode 223、通知設定4項目を確認。Microsoft Partner Center への提出は成功。ゲストページも公開成功。リレー更新は依頼により https://github.com/kinocode-jp/k3code/issues/49 に記録。認証とリレー等の関連テスト139件は成功、別の ServerBrowser のテストと全体 CI には失敗が残る。

通知返信 e10d73081c、残りの変更 75ce6e9c05、版更新 90e278236b、origin/develop の11コミットを 3638100931 で統合。main・develop・v0.2.23 をリモートで照合。旧リレー2ブランチのパッチは反映済み。運用資料のみの共有 Caddy ブランチは対象外。Android 通知147件、変更テスト319件、競合解消後の6ファイルの型・lint、翻訳・React Compiler 等に成功。全体検査では既存 lint、ドキュメント用依存の不一致、Windows の symlink 権限エラーが残る。GitHub Pages をワークフロー方式で有効化し、ゲストページ公開と HTTP 200 を確認。
リレー 50006271274 の sha256:32e71d66f0a458439ed09965928bdfbb460c37c3516d6a0de1460866e9ec4176 は 363810093106b698f6a332bfc968d58dd7ceb9f8 と gh attestation verify で照合。初回確認時は Windows 標準鍵で接続できず、旧版 0094322688 が稼働。配布ジョブはデスクトップ 50006682211、Android 50006681841、Windows Store 50006681938、iOS 50006681949。

## 2026-12-17 通知返信の独立レビュー（第12回で中程度以上ゼロ）

- 第1〜5回で通知からのバックグラウンド起動、接続復旧時の再送、操作IDと返信先の永続化、質問の照合、未送信本文の復元、端末認証を修正。
- 継続指示後の第6〜8回でiOSのロック解除後の再開、通信の割り込みと応答待ちの期限、通常返信の実行順、ペアリング失効や旧通知の下書き復元を修正。
- 第9〜11回で承認・秘密情報の通常返信を無効化。iOSの保存ファイルの読み取り失敗、再購読時の古い質問、同一スレッドの質問の差し替え、集約1件の質問文の欠落も修正。
- 第12回の独立判定は VERDICT: CLEAN。Low 1件のAndroid返信表示を既存の10言語の表に統合し、簡体字中国語のテストを追加。関連28ファイル301件、静的検査28ファイル、Android通知モジュール147件、Android開発版ビルド、iOSの3構成の識別子検査が成功。
- 第1回修正後に専用Android 15エミュレーターでアプリのプロセスを終了し、約1分ホストを切断。接続復旧から約16秒後、アプリを開かずに1件だけ送信・実行完了。専用の端末、サーバーデータとビルド用の一時ジャンクションは片付け済み。最終版での端末再確認、iOSビルド・実機、外部リレー経由の動作は未確認。ホスト・リレー・アプリは未配布。

## 2026-12-17 Colab とモバイルの残り％をプッシュ

対象の34ファイルに絞った `09018c3925` を `origin/main` にプッシュし、リモートの一致を確認。ほかの作業は手元に残した。Colab の未使用の公開宣言を削除し、対象18ファイルの検査と `knip:check` が通過。全体の `check:changed` は対象外のドキュメント用依存関係と静的解析で失敗。詳細はローカルの `.t3/colab-quota-push-check.log` に記録。

全体検査の完了後、翻訳・React Compiler・GraphQL の通過を確認。テストは設定初期値のダイジェストやワークツリーのシンボリックリンク判定で失敗した。対象外の編集は変更していない。

## 2026-12-17 再レビューの5件を修正して再検証

Colab の転送失敗時に CLI の生のエラーを保存しないよう変更し、過去の状態を返す際も認証情報を含む行を除外。実行失敗時も指定済み成果物を回収し、残り時間を後続ファイルに配分する。無効化後の確認と停止は再有効化から分離した。モバイルは下書き中も残り％を維持し、表示中のパネルとコマンド候補の重なりを解消した。

再確認で Google の URL を出力してから失敗したジョブのエラー誤判定も修正。模擬 CLI による回収・再停止、時間切れやキャンセル等7条件、既存103件、Chromium の一時テスト3件、Python 14件、8ファイルの静的検査が通過。Android 開発版で下書き・フォーカスと開閉前後の座標を確認し、検証用コード、一時接続、サーバーを撤去。今回の範囲で未解決の指摘なし。実 GPU、iOS、ソフトキーボード表示中の挙動は未検証。配布版は未更新。

## 2026-12-17 モバイルと Colab の再レビュー

既存の関連テスト103件、Python 10件、8ファイルの静的検査が通過。別途、模擬通信で一時トークンが転送エラーに残る経路、実行エラーや認証文字列の誤検出で成果物を回収しない経路、1件目の時間切れで後続の回収とエラー記録が抜ける経路を再現。無効化後のジョブ停止操作と、モバイルで入力開始後に残り％ボタンが消える点も要確認。今回はレビューのみで修正は未実施。実 GPU と実際の認証情報は使っていない。

## 2026-12-17 モバイルの利用上限表示と Colab レビューの修正

モバイルの残り％から開くパネルを、チャットの下余白に影響しない右寄せ・幅80％の重ね表示に変更。同じボタンと閉じるボタンで閉じられる。Android 開発版で Replay と検証用の残量データを使い、開閉前後の本文とボタンの座標が一致することを確認。検証用データの差し込みと端末の一時接続は撤去した。iOS は未確認。

Colab の成果物ごとの再試行、稼働中・解放未確認ジョブの全件表示、予約名の他 OS 対応、保存先の環境別分離、割り当て拒否と通信障害の区別、破損した履歴の分離、設定画面と登録済み MCP の照合を実施。既存の手動登録は変更していない。切り替え手順は [Colab 連携](integrations/colab/README.md) に記載。関連テスト103件、Chromium の一時テスト2件、Python 10件、変更箇所の静的検査が通過。Google 認証後の実 GPU 動作と配布版への反映は未確認。

## 2026-12-17 Colab GPU の設定画面

Web・デスクトップ共通の設定に「Google Colab GPU」を追加。設定検索とコマンドパレットから開ける。ホスト上の uv で同梱スクリプトを準備し、既存の MCP 設定経由で有効化。実際の CLI で初回認証待ちを確認。認証後の残高と停止操作は Chromium 上で模擬データを使って検証した。実 GPU の検証と配布版への反映は未実施。

## 2026-12-17 Colab GPU 連携

Google 公式 CLI 0.8.1 を導入し、ホストの外部 MCP として `colab-gpu` を有効化。使い方は [Colab 連携](integrations/colab/README.md) を参照。保存先は `D:\_heavy_cache\k3code-colab`。単体テスト5件と静的検査に成功。模擬 CLI を使った MCP 経由の入力転送、回収、途中中止、解放を Windows で確認。初回認証待ちのため契約残高と実 GPU の動作は未確認。利用者が PowerShell で `colab usage` の認証を完了したら、まず残高を確認する。

## 2026-12-17 通知からのバックグラウンド返信

Androidは通知からの返信を受信時に端末へ記録し、画面を開かずにReact Nativeのヘッドレス処理を開始。iOSはExpoの通知コールバックで返信用の実行時間を取り、宛先を取得できる返信を保護ファイルに保存。接続先へ再接続を要求し、質問への回答または次のメッセージとして送信する。送信成功後にだけ待ち行列から削除。同一返信の再試行には同じコマンドID・メッセージIDを使用。

関連8ファイル95テスト、TypeScript変更7ファイルの静的検査、Android 15相当のRobolectricテスト1件に成功。復号後のリレー通知からサービス起動までと、返信の保留・確認後の削除・後続通知の保持を検証。ユーザー承認後にAndroid開発版を再ビルドし、Android 15エミュレーターに上書きインストール。APKのハッシュ一致を確認。

通知の返信だけで起動したときは、画面の初期化をアプリが開くまで延期。開発版の通知欄から専用のローカルサーバーに直接接続してReplayで確認した。バックグラウンド時は送信から約2.4秒で受け付け、約4秒で完了。プロセス終了後は変更前が約44秒、変更後が約24.5秒で受け付け、約26秒で完了（Metro読み込み込みの各1回の実測）。先行処理の承認待ち時は順番待ち。全4返信が各1件だけ記録され、アプリ再起動後も重複なし。検証用接続と一時コードを削除し、通知権限は検証前のオフに復元。実際のリレー経由での往復とiOS端末での動作は未確認。

## 2026-12-17 PCの入力候補とスマホのプロバイダ選択試作

PCの候補表示を「クリックで採用」に変更。Tabキーでも引き続き採用できる。ブラウザ操作テストでスマホ幅・タブレット幅のタップとPC幅のTabキー・クリックを検証。キー操作14件、静的検査、翻訳整合性も成功。スマホのプロバイダ選択は .t3/provider-picker-demo.html で操作できる試作のみ。プロバイダの横スクロール、モデル・オプション・モードの選択と適用・キャンセルを確認。実アプリの接続設定は変更していない。

## 2026-12-17 秘密情報の保存期間・候補・スレッド操作

スマホとPCのファイル受け渡し用カードで通常の約24時間と削除までの保存を選択できる。対応ホストが必要。非公開ファイルは元のカードで確認後に削除できる。スレッド自体を削除する前に保存ファイルを削除する。候補の右に下書き保存操作を表示し、スレッドメニューを一列化。「新しいスレッドで続行」は履歴を複製せず、元IDと末尾から必要な情報だけ確認する指示で開始。スマホの一覧で右スワイプすると設定へ移動。

対象8ファイル152テスト、変更27ファイルの静的検査、翻訳整合性、Chromiumのスマホ幅・PC幅での候補操作とPCの秘密情報カード確認に成功。Android 15開発版で一覧の長押し・右スワイプと検証用の複数入力カードを確認。テスト用の一時コードは除去。MCP評価はリクエスト生成のみ。iOS・実プロバイダーは未確認、未配布。通知返信は別途9時40分に調査・修正を予約。

## 2026-12-17 スマホのリレー添付とAndroid端末確認

リレーから端末に保存済みの添付を再ダウンロードせず、ZIPの展開・長押し共有・テキスト表示に使用。EPUBは端末のビューアーで開き、未対応なら保存・共有に進める。対象15ファイル133テスト、変更7ファイルの静的検査成功。Android 15の既存開発版にMetroで今回のコードを読み込み、検証用データで画像、日本語テキスト、ZIP内のテキスト、長押し共有、EPUBの代替操作、WebViewの映像とタップ・スクロール送信を確認。共有用ZIPのSHA-256一致。端末パネルで画面取得できず、ユーザー指定でADBを使用。検証用コードは除去済み。本番リレー経由の端末接続とiOSは未確認、未配布。

## 2026-12-17 スマホのリレー経由ブラウザ表示とチャット画像

K3 Relay の画面配信を端末署名付き WebSocket で接続し、モバイルの WebView と画面・操作を受け渡すよう変更。React Native のストリームなし応答でチャット画像が空になる問題も修正。対象 12 ファイルの 122 テストと変更コードの静的検査が成功。生成した WebView を Chromium で検証。Android は同じ AVD が使用中のため端末での確認は未実施。ホスト・アプリとも未配布。

## 2026-12-17 Windows ホストの画像アップロード修正

v0.2.21 の Windows ホストで attachments.createUploadUrl の応答エンコード失敗を確認。aa1a49d19a で relay- 形式の発行と旧形式の受理、実際の応答スキーマによるテストを追加。本番リレーとテストホストで 1 MiB のバイト列の往復成功。通常タグ v0.2.22 から Microsoft Store 提出成功（49857311436）、デスクトップ公開成功（49857311527）。インストール済み版は 0.2.21.0。審査後の上書き更新と実機での添付確認が残る。対象 lint とテストは合格、全変更の検査はメモリ不足と pnpm のバージョン取得失敗。

## 2026-12-17 02:11 JST 本番リレー更新確認

Mac からの更新後、Windows から本番の公開情報を再照合。ビルド 49841729057 のコミットとイメージダイジェストが完全一致。ヘルスチェック HTTP 200、Android・iOS・iOS Sandbox、Kinocode 認証と公開鍵、MCP の設定を確認。実機受信・複数ホストへの同時接続は未検証。

## 2026-12-17 本番リレー更新準備

ビルド 49841729057、0094322688099180d4f9ff74130b6300684f788e、sha256:e5702aebff8664d86df2a33891f35f554bbfda72dcf4f00b868bea59bf6ee482 の gh attestation verify 成功。Android 公開コミットまでリレー差分なし。現行 3574a8dc は正常応答。登録済みホスト鍵に一致、SSH 公開鍵認証で拒否。VM の変更なし。専用鍵の場所を確認後、本番運用手順に従って VM 照合、バックアップ、更新、検証を行う。

## 2026-12-17 Android 専用配布

通知、ホスト選択、画像添付、チャット操作を 0094322688、329b6de897 で main に反映。React 最適化検査3件を修正、共有辞書の Nitro 用キーを復元。最初のビルドは公開前に中止。https://github.com/kinocode-jp/k3code/actions/runs/49843101362 成功。Android 専用タグ android-v0.2.22 で公開。再取得した APK の署名が v0.2.21 と一致し、versionCode 222、SHA-256、Firebase 4項目を確認。実機受信と本番リレーの更新は未実施。

## 2026-12-17 通知の再レビュー

通知設定保存後に未接続・一部失敗を表示。登録のキャッシュは60秒経過後の次回同期で再登録。APKの4項目を配布元と照合。リレー更新前にGoogle認証とFCMの送信権限を実送信なしで確認し、更新後に公開情報のAndroid対応を検査。関連15件、モバイルとクライアントの型検査、APK6ケース、模擬FCM4ケース、公開情報3ケースと本番の読み取りに成功。Windowsでの模擬FCMはテスト鍵の入力をファイルに置き換えた。Linux本番の更新処理と実機受信は未確認。未配布。

## 2026-12-17 Android 通知の再発防止

配布済み v0.2.21 の APK を aapt2 で確認。受信サービスは存在するが google_app_id、gcm_defaultSenderId、project_id、google_api_key が全欠落。本番の公開情報では android 有効。公式 OCI は VM の relay.env を使い、GitHub Secrets とは別管理。既存の本番鍵は置換していない。GitHub の汎用配布手順は直近 K3_RELAY_DEPLOY_DIR 検査で停止。APK の完成品検査、汎用配布時の鍵検証、公式 OCI の再作成前検査を追加。模擬設定とテスト APK で正常・欠落時を検証し、実際の v0.2.21 も検査で拒否。修正の公開、公式 VM への検査反映、新 APK の実機受信確認は未実施。

## スマホのホスト切り替えと Android 通知の修正

ホスト選択画面の離脱で遅延結果を無効化。同一リポジトリの PR・新規作業ツリーのベースを引き継ぎ、未接続の保存済みホストは K3 Connect から再ペアリング可能。端末トークン取得の確認と復帰・更新時の通知再同期を追加。Android 配布用とリレーの設定受け渡しを追加。モバイル96件、リレー関連49件、模擬配信を含む結合16件、モバイル型検査、YAML・シェル構文確認に成功。Firebase の登録済みアプリを確認。GitHub の K3CODE_ANDROID_GOOGLE_SERVICES_BASE64 と k3-relay-prod の K3_RELAY_FCM_SERVICE_ACCOUNT_BASE64 は承認後に登録済み。k3-code の k3-relay-fcm に送信権限のみ付与。FCM validate_only は HTTP 200、実送信なし。リレー反映、APK 再配布と実機確認が残る。

## 2026-12-16 スマホの新規チャットでのホスト選択

設定と同じ保存済みホストを表示し、タップでプロジェクトを展開。未接続時は接続詳細を表示。関連5ファイル42件成功。実機の接続状態と配布は未確認。

## 2026-12-16 スマホのモデル横のオプション

エフォートは丸、速度は角丸四角に選択値の略称を表示。Minimal・Medium・MaxはMin・M・Maxで区別。メニューと読み上げは維持。関連テスト23件成功。実機確認・配布は未実施。

# J3 Code ハンドオフ & 実装状況

## 2026-12-16 スマホ版のチャット状態別件数

- 失敗件数は一覧行と同じ既読判定を使い、利用上限を除外。通常はピン留め・対応中・作業中、検索時は一致行を集計。関連6ファイル63件成功。実機確認・配布は未実施。

ホームとサイドバーの作業中・要対応・失敗の集計は初期非表示。「設定 → 言語とサイドバー → チャットの状態別件数」で端末ごとに切り替える。集計を長押しすると同じ設定画面が開く。「作業中」セクションの設定とは独立。関連テスト10件と11言語の辞書・Android/iOS向け変換を確認。実機確認と配布は未実施。

## 2026-12-16 スマホ版の入力候補

チャットの空欄に出ていた「Space to use」を、入力欄の上でタップできる候補に変更。日本語は「タップで入力」。タップで全文を下書きに入れ、カーソルを末尾へ移す。自動送信なし。11言語の辞書を更新。関連テスト44件とAndroid向けの変換・タップ処理の単体確認が通過。実機確認と配布は未実施。

## 2026-12-16 スマホ版の画像添付

Android の PNG 添付失敗を調査。K3 Relay の発行する `upload/relay/<handle>` が本番の `AttachmentCreateUploadUrlResult` に合わず、サーバーの応答エンコード時に失敗することをローカルの実ホストで再現。ホストは既存アプリでも通る `upload/relay-<handle>` を発行し、従来形式も受理する。端末ごとの照合と期限は維持。チャット経由の回避策と画像選択の暫定変更は撤回した。

本番と同じ応答検証を中継テストにも適用。契約4件、モバイル27件、クライアント10件、サーバー34件が通過。別途、ローカル中継とホストで実際の PNG（228,921 バイト）を送受信しバイト一致。反映には接続先の K3 Code ホスト更新が必要。配布、利用中ホストの更新、Android 実機確認は未実施。

`pingdotgg/t3code` をベースにした **J3 Code（J3コード）** のフォークリポジトリ。

## リポジトリ・ブランチ

- **GitHub（Public）**: `https://github.com/0809android/j3code`（`origin`）
- **本家リモート**: `upstream` = `https://github.com/pingdotgg/t3code.git`（push は `DISABLED`）
- **ブランチ**:
  - `main`: 本家 `upstream/main`（`7182abeeaa`）追従専用
  - `develop`: J3 Code 実装ブランチ

## 実装済み機能一覧

### 1. 既存ローカル資産の取り込み（`b01ad962ba`）

- **OpenDesign Cloud 統合**: `packages/provider-opencode/src/server/openDesign.ts` + 認証・使用量表示（Web / Mobile / Server / Contracts / Shared）を取り込み済み。
- **Antigravity OAuth 使用量不一致修正**: `apps/server/src/provider/antigravityUsageLimits.ts` にて `antigravity-oauth-token` を旧 `acp_token.json` より優先し、期限切れ時は旧 client 資格情報＋最新 `refresh_token` で更新するように修正済み（上流の keyring 経路も維持）。

### 2. J3 Code ブランディング・多言語（i18n）・モバイル PWA 対応

- `apps/web/src/branding.ts`・`apps/web/vite.config.ts`・`apps/web/index.html`・`apps/web/public/manifest.webmanifest` を **J3 Code** 化。
- モバイル PWA 向けメタタグ（`apple-mobile-web-app-capable`, `apple-mobile-web-app-title`, `orientation: "any"`）を整備。
- 既存の `gt-i18n`（`en` / `ja` / `zh` ほか全9言語）を活かし、新規追加した設定 UI 文言も多言語カタログへ登録・`vp run i18n:check` で検証。
- スマホからはネイティブアプリの再ビルド不要で、`vp run dev --share`（Tailscale）経由で PWA / ブラウザから操作可能。

### 3. プロバイダエラー時のセカンダリ自動フォールバック

- **設定スキーマ** (`packages/contracts/src/settings.ts`, `packages/client-runtime/src/state/sharedSettings.ts`):
  - `providerFallbackOnError`: 自動フォールバック ON/OFF
  - `providerFallbackChain`: 優先順位付きセカンダリプロバイダ＋モデル配列（最大5件）
  - `providerFallbackErrorClasses`: 対象エラー分類（`usage_limit` / `provider_error` / `transport_error` / `unknown`。`validation_error` と `permission_error` は安全のため常に除外）
  - `providerFallbackMaxAttempts`: 連続フォールバック上限（1〜5、既定2）
- **サーバー自動実行ワーカー** (`apps/server/src/orchestration-v2/ProviderFallbackWorker.ts`, `ProjectionStore.ts`, `runtimeLayer.ts`):
  - 失敗ランを検知し、有効かつ未失敗の次候補へ `message.dispatch`（`modelSelection` 指定・冪等 `commandId`）を発行。
  - T3 Code 既存の `ProviderSwitchService` + `ContextHandoffService` により会話コンテキストを自動引き継ぎ。
  - 10分以上前の古い失敗や連続上限到達時は発火しないループ防止ガード付き。
- **設定 UI** (`apps/web/src/components/settings/ProviderFallbackSettings.tsx`, `SettingsPanels.tsx`, `settingsSearch.ts`):
  - Settings → Threads 内の「Provider fallback」セクションから ON/OFF、優先順位チェーンの追加・並替・削除、対象エラー分類、最大試行回数を設定可能。

### 4. 未対応プロバイダ・直接 API 対応（`packages/provider-openai-compatible`）

> 2026-12 に削除済み。API キーで使うサービスは「API サービスを追加」（裏で OpenCode 2 が動く）に一本化した。以下は当時の記録。

- 新規組み込みドライバ `openai-compatible`（複数インスタンス対応）を実装し、`builtInDrivers.ts` / `managedProviders.ts` / `providerClients.ts` へ登録。
- **内蔵プリセット**:
  - **Mistral AI** (`https://api.mistral.ai/v1`, `MISTRAL_API_KEY`, Devstral / Codestral / Mistral Large)
  - **OpenDesign Cloud** (`https://amr-api.open-design.ai/v1`, `OPENDESIGN_API_KEY`)
  - **OpenRouter** (`https://openrouter.ai/api/v1`, `OPENROUTER_API_KEY`)
  - **DeepSeek** (`https://api.deepseek.com/v1`, `DEEPSEEK_API_KEY`)
  - **Ollama (Local)** (`http://127.0.0.1:11434/v1`)
  - **Custom OpenAI-Compatible API**（任意の Base URL + API キー）
- `/models` 自動検出、SSE ストリーミング + ツール呼び出し（`read_file`, `list_directory`, `write_file`, `edit_file`, `run_command`）、`injectHistory`（フォールバック引き継ぎ対応）、HTTP ステータス→エラー分類（429→`usage_limit`, 5xx→`provider_error`, 401/403→`permission_error`, 400/422→`validation_error`）、`ProviderTextGeneration` 実装済み。

### 5. ネイティブスマホアプリ（`apps/mobile`：iOS / Android Expo アプリ）

- **J3 Code ブランディング・識別子更新** (`apps/mobile/app.config.ts`, `apps/mobile/app.config.test.ts`, `apps/mobile/src/App.tsx`, `apps/mobile/src/components/BrandMark.tsx`, `apps/mobile/src/components/CompactBrandTitle.tsx`, `apps/mobile/src/features/layout/workspace/ListSearchToolbar.android.tsx`, `apps/mobile/src/features/layout/workspace/WorkspaceListHeader.android.tsx`, `apps/mobile/package.json`):
  - アプリ名: `J3 Code` / `J3 Code Dev` / `J3 Code Preview`
  - バンドル ID / パッケージ名: `com.j3tools.j3code` / `.dev` / `.preview`
  - ディープリンク: `j3code://`, `j3code-dev://`, `j3code-preview://`（旧 `t3code*` スキームとの互換性も維持）
  - Universal Links / App Links (`apps/web/public/.well-known/apple-app-site-association.json`, `assetlinks.json`) へ `com.j3tools.j3code*` を追加。
- **モバイル設定 UI & プロバイダ対応 & J3 独自拡張（`apps/mobile/src/features/j3/`）**:
  - `apps/mobile/src/features/settings/MobileProviderFallbackSection.tsx` を新設し、Settings → Threads から自動フォールバック ON/OFF、セカンダリプロバイダチェーンの追加・並替・削除、対象エラー分類、最大試行回数をネイティブ操作可能に。
  - 本家 UI・全機能を維持しつつ、独自機能を `apps/mobile/src/features/j3/` へ分離実装（既存画面への差し込みは最小限）：
    - `J3QuickPromptsBar.tsx`: コンポーザー上部に片手 1 タップのクイック指示チップバー（折りたたみ対応・入力中/音声入力中/スラッシュコマンド時は自動非表示）。
    - `J3ConnectionProbeCard.tsx` + `j3ConnectionProbe.ts`: 接続画面で Tailscale（`.ts.net` / `100.64.0.0/10`）・`j3-relay-proxy`（`:8787` / `/healthz`）・ローカル LAN・リモートを自動判定し、疎通＆レイテンシ計測を実行。
    - `J3OpsSummaryBanner.tsx` + `j3OpsSummary.ts`: ホーム一覧・サイドバー上部に実行中/要対応/失敗件数と自動フォールバック ON/OFF を 1 行表示（タップで Settings → Threads へ直行）。
  - `apps/mobile/eas.json` の `preview` プロファイルに `android.buildType: "apk"` を追加し、EAS 経由で Android 実機用 APK を直接生成可能に。
  - `apps/mobile/src/lib/contextChipIcons.generated.ts` へ `openai-compatible` アイコンを追加。
  - モバイル版 `gt-i18n` カタログ（`apps/mobile/src/i18n/translations/*.json`）へ新規キーを全9ロケール（`ja` / `zh` / `ko` / `de` / `es` / `fr` / `pt-BR` / `ru` / `sv`）翻訳反映済み。

### 6. デスクトップアプリ（`apps/desktop`：Electron）の J3 Code 化 & 本家 T3 Code との分離

- **ブランディング & アプリ識別子** (`apps/desktop/package.json`, `apps/desktop/src/app/DesktopEnvironment.ts`, `apps/desktop/src/app/DesktopEarlyElectronStartup.ts`):
  - `productName` を `J3 Code (Beta)`、`APP_BASE_NAME` を `J3 Code` へ更新（`window.desktopBridge.getAppBranding()` 経由でレンダラにも正しく注入）。
  - Windows `appUserModelId` を `com.j3tools.j3code`（開発: `.dev`）、Linux `.desktop` エントリを `com.j3tools.J3Code.desktop` へ分離。
- **本家 T3 Code との安全な共存分離** (`apps/desktop/src/app/DesktopUserData.ts`, `apps/desktop/src/app/DesktopStatePaths.ts`, `apps/desktop/src/app/DesktopConfig.ts`):
  - Electron プロファイルを `j3code-v2` / `j3code-dev` へ分離。
  - データディレクトリの既定値を `~/.j3`（`J3CODE_HOME` > `T3CODE_HOME` > `~/.j3`）とし、稼働中の本家 T3 Code (`~/.t3/userdata`) と衝突せず安全に同時起動可能に。
- **OpenAI 互換 API 設定フォーム改善 & i18n チェック修正**:
  - `packages/provider-openai-compatible/src/settings.ts`: `preset` フィールドに `control: "select"` と 6 プリセット選択肢を定義し、Web 設定画面・追加ウィザードでドロップダウン選択可能に修正。
  - `apps/web/src/components/settings/ProviderSettingsForm.tsx`: 新規設定項目・説明文・プリセット表示名を `PACKAGE_FIELD_TEXT` に登録し、全9ロケールへ翻訳反映。
  - `scripts/i18n-check.ts`: Windows 環境でも `vp run i18n:check` が通るよう `gt` CLI 呼び出しをクロスプラットフォーム化。

### 7. ハイブリッド Rust ネイティブ拡張（`native/j3-*`）

- **`native/j3-usage-scanner`**: 並列ディレクトリ走査＋SIMD 行マーカーフィルタ＋FNV-1a ガード検証＋Pure Rust Zstd 展開＋`--serve` NDJSON 永続ワーカー。[NativeUsageScanner.ts](./apps/server/src/usage/NativeUsageScanner.ts) 経由で [usageTranscriptReader.ts](./apps/server/src/usage/usageTranscriptReader.ts)（256KB 以上または `.jsonl.zst` で自動使用、未ビルド時は既存 TS へ自動フォールバック）に統合。
- **`native/j3-workspace-search`**: `ignore` + `regex::bytes` SIMD プリフィルタ＋`--serve` NDJSON 永続ワーカーによる高速ファイル検索・全文 grep・diff 統計・`check-ignore`。[NativeWorkspaceSearch.ts](./apps/server/src/workspace/NativeWorkspaceSearch.ts) 経由で [WorkspaceEntries.ts](./apps/server/src/workspace/WorkspaceEntries.ts)（フォルダ展開時の `check-ignore` 高速化含む）および [tools.ts](./packages/provider-openai-compatible/src/server/tools.ts)（`search_files` / `grep_files` 永続ワーカー＋[adapter.ts](./packages/provider-openai-compatible/src/server/adapter.ts) の読み取り系ツール並列実行）に統合。
- **`native/j3-relay-proxy`**: 外部依存ゼロの超軽量 HTTP/1.1（Keep-Alive 対応）+ WebSocket 双方向リレープロキシ（`/healthz`・定数時間 Bearer 認証・同時接続上限・`--static-dir` によるインメモリキャッシュ / `.gz` / `ETag 304` 静的配信付き）。
- **SQLite & Electron 同梱**: [Sqlite.ts](./apps/server/src/persistence/Sqlite.ts) に `cache_size = -32768`（32MB）と `mmap_size = 134217728`（128MB）を追加。[stage-native-binaries.mjs](./scripts/stage-native-binaries.mjs) と [build-desktop-artifact.ts](./scripts/build-desktop-artifact.ts) で Electron 配布版へ Rust バイナリを自動同梱可能。
- ルート `package.json` に `build:usage-scanner` / `build:workspace-search` / `build:relay-proxy` / `stage:native` / `build:native` / `test:native` を追加。

## 起動方法（開発・スマホアクセス）

```powershell
# ローカル起動（Server + Web）
.\node_modules\.bin\vp.cmd run dev

# スマホから Tailscale 経由で操作（PWA 対応）
.\node_modules\.bin\vp.cmd run dev --share

# ネイティブスマホアプリ（Expo dev client）起動・ビルド
.\node_modules\.bin\vp.cmd run --filter @t3tools/mobile dev:client
.\node_modules\.bin\vp.cmd run --filter @t3tools/mobile android:dev
.\node_modules\.bin\vp.cmd run --filter @t3tools/mobile ios:dev
.\node_modules\.bin\vp.cmd run --filter @t3tools/mobile eas:android:dev
.\node_modules\.bin\vp.cmd run --filter @t3tools/mobile eas:ios:dev
```

## 検証・残タスク

- [x] `vp i` 完了・新規ワークスペース `@t3tools/provider-openai-compatible` リンク済み
- [x] `vp run i18n:generate`（`apps/web`・`apps/mobile`）実行 & 全9ロケール翻訳反映・キー整合性確認済み
- [x] 対象パッケージ（`contracts`, `client-runtime`, `provider-opencode`, `provider-openai-compatible`, `apps/server`, `apps/web`, `apps/desktop`, `apps/mobile`）の型チェック 0 エラー確認済み
- [x] 対象単体テスト全通過確認済み（サーバー・プロバイダ・デスクトップ・Web・モバイル）
- [x] GitHub（`origin`）へ push 済み

## `upstream/main` 追従（`rebase`）運用ルール

本家更新は `git rebase upstream/main` で取り込みます。詳しい手順と今後の開発規約は **[docs/REBASE_UPSTREAM.md](./docs/REBASE_UPSTREAM.md)** を参照してください。

- **翻訳 JSON の自動復元**: J3 Code 独自の翻訳は [scripts/j3-i18n-overrides.json](./scripts/j3-i18n-overrides.json) に外出ししています。
  - rebase 中に `apps/*/src/i18n/translations/*.json` がコンフリクトしたら、本家側（`git checkout --ours`）を採用したうえで **`vp run j3:i18n:sync`** を実行すれば、`gt generate` と J3 独自訳の再注入が一括完了します。
  - 新しく J3 独自の文言・翻訳を追加したときは、最後に **`vp run j3:i18n:capture`** を実行してオーバーレイを更新してください。
- **ロックファイルの自動復元**: `pnpm-lock.yaml` がコンフリクトしたら `git checkout --ours pnpm-lock.yaml` の後に `vp i` で再生成します。
- **コミット設計**: 独自コードは新規ディレクトリ・ファイルに分離し、自動生成物（翻訳 JSON・`pnpm-lock.yaml`）は末尾コミットに集約して rebase 時の衝突回数を最小限に保ちます。

### 2026-12-18 ショートプロンプトの直接編集

- チャットのプロンプト名を右クリックまたは長押しで編集。Web と Windows は設定と同じ入力欄、モバイルは共通の編集シートを使用。メッセージ欄本体の右クリックは従来どおり。
- チャット画面の Chromium 試験で長押し・キャンセル・右クリック・保存・通常挿入を確認。モバイルの単体試験3件、対象ファイルの型検査と静的検査も合格。Windows 配布版への反映とモバイル実機確認は未実施。

## 2026-12-19 develop への一括反映

87f221624e と、ボット・クラウドストレージ・Google 連携・翻訳・配布設定などの作業分をまとめて develop だけに反映する。main 更新と配布は対象外。変更検査の初回は書式 23 件と pnpm のバージョン取得で失敗。CI の結果は未確認。

## 2026-12-19 ボット追加後の検査修正

テスト用サービスを補い、型・静的検査の48件を解消。引数なしの t3_bot_list は MCP 標準の空オブジェクトを使う。Windows では作業ツリーの別名をジャンクションで検証。サーバー3ファイル62件が成功。ツール一覧は実測73,042バイト（+3,888）で、main 向け PR 時は agent-context-increase ラベルが必要。別作業の引き継ぎコマンド関連3ファイルは含めず、配布なし。

## 2026-12-19 一括検査の追加修正

モバイルの設定行と Drive アップロードで React Compiler の未対応構文を分離。共有設定テストと音声推薦の言語条件を修正。Blume の MDX は既存の 8.1.6 に固定し、pnpm 12.26.0 の新規解決と固定ロック検査を確認。モバイル翻訳は ecc7fa77df に今回の変更を重ねて検査済み。並行中の設定・引き継ぎ変更は別作業。

## 2027-01-01 Windows 版 Gemini Web

Windows 版 Gemini 1.29.3 の日本語画面で、一時フォルダーだけを接続し、K3 Code の ACP 経由で 8 件を実行。短文と続き、複数行のファイル作成、中止、別の会話からの読み取り、日本語と空白を含む子フォルダーへの書き込み、新しいチャットへの文脈引き継ぎを確認。Carbon、Helium、Neon を切り替え、Carbon に戻した。接続先が異なる場合と下書きがある場合は送信を止めた。Gemini 設定の一覧で接続先のパスと解除後の 0 件を確認し、検証用フォルダーは削除済み。プロバイダー 7 件、ブラウザーの設定 2 件、変更した TypeScript 9 ファイルの検査に合格。全体の検査は PR の CI で確認する。Windows での承認は Gemini 本体で行い、同時実行は 1 件。

マージ前の確認で、設定を開いたまま送信可能と表示する問題と、回答の改行形式によって別チャットへの引き継ぎが止まる問題を修正した。Windows の関連テスト 5 件、ブラウザー設定 2 件、変更ファイルの型・書式・静的検査に合格。同名リンクの誤操作も防ぎ、実機でサイドバー開閉時の新規作成リンクと候補重複時の拒否を確認。独立レビューは第 3 回で中程度以上 0 件。修正後の CI で再確認する。

PR #68 で Test Web 2 が 2 度同じ箇所で失敗。ゲスト画面のテストは読み込み時に通常の環境へ接続しようとしており、再試行が K3 Relay の通信検査に混入していた。実際の guest.html と同様にモジュール読み込み中はゲスト属性を付け、読み込み後は各テストで経路か属性を設定するよう修正した。計測で接続警告の解消と 6 件の成功を確認。通信を禁止する検査と製品コードは変更していない。

## 2027-01-01 Windows 版 Gemini の自動起動・並行実行・承認

Windows 版 1.29.3 で公式ランチャーの署名とウィンドウの再起動を確認。空の一時フォルダーだけで許可された 2 件を送信し、A の実行中に B を送って B の回答を受信。A の質問カードを検出し、以前は回答完了と誤判定したため修正。同じ A を再取得し、ユーザー指定の「青」を K3 Code の ACP から実機へ返した。Gemini が選択結果を追加発言として記録するため、会話と直前の回答・質問文・選択肢を照合するよう直し、A の最終回答を再取得して end_turn を確認。権限承認は模擬の拒否で検証し、実際の権限追加なし。接続解除と空フォルダー削除を確認。変更検査 2 ファイル 10 件と追加の Windows 関連 6 件が成功。PR の CI で全体を確認する。

独立レビューの第 1～4 回で、画面の待機と停止、確認カードの識別、別タスクの質問中に届いた新規依頼の待機、手動回答の追跡を修正した。第 5 回の中程度 1 件は、質問が消えてから回答発言が追加されるまで古い応答だけが残る場合の誤判定。回答発言の照合まで完了判定を保留し、古い応答が 2 回残る場合を含めた回帰検査を追加。修正後の Windows 関連 6 件、変更 8 ファイルの型・書式・静的検査が成功。

ユーザー指定の第 6 回で、古い応答への対処を確認。追加指摘の中程度 1 件は、長い回答の読み上げ用ラベルが省略される場合の追跡。本文があれば優先し、本文と選択が不一致なら拒否するよう修正した。省略されたラベルと分割された本文、矛盾した回答を回帰検査に追加して、Windows 関連 6 件と変更ファイルの型・書式・静的検査が成功。実機への追加送信はなし。PR #69 の CI を確認後に取り込む。

## 2027-01-01 Windows 版 Gemini の追加独立レビュー

PR #69 取り込み後の第 1 回で、初回に開いていたアプリが後で意図せず再起動される問題と、会話 ID が確定しないまま回答を処理する問題を修正。追加入力時も会話 ID と応答 ID の両方を照合する。アプリ起動を模擬し、一時ディレクトリで初回 ready・folder・open の順に別々に試して、定期確認を含む起動回数が各 0・0・1 回と確認。Windows 関連 6 件と変更 6 ファイルの型・書式・静的検査が成功。

第 2 回は質問カードが応答 ID より先に表示される場合の指摘 1 件。質問文と ID がそろうまで回答を保留し、途中で ID が変われば古い選択を破棄するよう修正。指定された終了条件により追加のレビューは行わない。修正後の関連 6 件と型・書式・静的検査が成功。実機送信は行わず、画面を模擬して Start-Task を実行。ID がない場合は 13 回の照合後に質問を出さずに停止し、ID が遅れた場合は回答操作が 1 回、古い応答を除外した後に新応答で end_turn を確認。残りは PR の CI と取り込み。

## 2027-01-01 v0.2.66 タグリリース準備

PR #70 は CI 26 件に合格し、main の 8140fbb7b1e に取り込み済み。v0.2.65 以降の PR #66〜#70 で Windows 版 Gemini Web に対応。公式サイトとモバイルの版番号、更新履歴を更新。版番号の PR が CI を通過してから取り込み、取り込んだコミットを develop と v0.2.66 に反映し、配布処理を確認する。タグの再作成は行わない。

## 2027-01-01 Windows 版 Gemini の画面反映待ち

v0.2.66 の Store 版を適用後、入力と送信の反映が数分遅れた。修正版では入力と送信をそれぞれ一度に限定し、送信可能になるまでと送信前の画面が残る間は各 240 秒まで待つ。独立レビュー第 1 回で入力後の中止時に同じ下書きだけを取り消すよう修正。Windows 版 Gemini 1.29.3 と修正した ACP 連携で空フォルダーに 1 件送信し、開始から 19.5 秒で「遅延確認OK」と end_turn を自動受信。接続解除後の一覧は 0 件、一時フォルダーも削除済み。

第 2 回の指摘を受け、送信直前に確認できた既存会話を初回の受信と停止から除外。追加送信なしで実機の新規タスク準備を確認し、遅延・中止・同文の既存会話を含む連携テスト 9 件と変更 4 ファイルの型・書式・静的検査に合格。残りは PR の CI と取り込み。今回の修正は v0.2.66 には未収録。

## 2027-01-01 Gemini Web の次の入力候補

Windows は回答末尾、Mac は結果ファイルの DONE の直前に候補を置くよう依頼する。別リクエスト方式でも追加送信せず最大 1 件を受け取る。本文と候補を分離し、検出・抽出件数と画面表示を本文を含めず記録する。独立レビューで見つかった説明用の記法、角括弧、未完のコードブロック、実行元の識別を修正。通常の JSON 配列は本文として残す。

Windows 版 Gemini 1.29.3 へ空の一時フォルダーで 1 件送信。約 78 秒で回答と候補 1 件、end_turn を受信し、候補の本文混入なし。接続解除と一時フォルダー削除を確認。サーバーで別リクエスト設定の受信を再現し、Windows 上のブラウザーで同じ候補を使って Tab・クリック・タップを検証。インストール版は変更していない。

Mac は既存の待機票で同梱の ACP が送信前に 480 秒で終了。既存プロセスは操作せず、再入時に同一 PID の先頭票を使い flock を取得する修正を追加。最初の依頼が未送信で終了したことを確認後、専用の一時フォルダーと通常の依頼文で Mac 版 Gemini の新規タスク画面から 1 件だけ送信。両端末とも送信上限に達したため追加送信しない。Mac で本文 2 文と候補 1 件の分離、DONE 終端、待機票の回帰テスト、接続解除と一時フォルダー削除を確認。Mac 経路の end_turn は Windows でローカル再生して確認。PR #73 は CI 26 件に合格し、main の 863c0fd730a に取り込み済み。

## 2027-01-01 v0.2.67 タグリリース準備

v0.2.66 以降の PR #72 と #73 を対象に公式サイトとモバイルの版番号、日英中の更新履歴を更新。版番号の PR の CI 通過後に取り込み、同じコミットを develop と v0.2.67 に反映する。タグの再作成は行わず、デスクトップ版、Android、Windows Store、iOS、公式サイトの配布状況を確認する。

## 2027-01-02 Windows 版 Gemini Web の応答表示

入力直前の重複した画面取得を減らし、通常の応答中は 400 ミリ秒、他の会話に切り替えた後や無進捗が続くときは 1,200 ミリ秒の間隔で確認。改行前も差分を表示し、途中の書き直しは同じメッセージで置換。生成停止後は同じ本文を連続 2 回確認して確定する。

Windows 版 Gemini 1.29.3、Carbon、D:\Project でファイル操作を依頼せず同じ接続確認を前後各 1 件送信。いずれも「接続確認OK」と end_turn を受信。起動から最初の文字まで 29.670 秒 → 19.337 秒、完了まで 29.685 秒 → 25.568 秒。起動から依頼受付まで 9.112 秒 → 1.167 秒と変動したため、送信ボタン操作後の計測も記録。初回受信 16.736 秒 → 15.875 秒、完了 16.751 秒 → 22.106 秒。実機での単発比較から生成自体の高速化は判断できない。

独立レビューで指摘された 65,536 UTF-16 単位を超す長文の欠落を修正し、絵文字を分断しない分割を追加。追加の実送信はせず、修正後の再現テストで 650 ミリ秒後に最初の文字列、1.5 秒後に全文、2 秒後に生成停止を示す同一条件を使用。初回受信 3.779 秒 → 0.946 秒、完了 3.787 秒 → 2.621 秒。Windows 関連 6 件、ACP 1 件、変更ファイルの静的検査に合格。作業フォルダーは接続済み。残りは PR の CI と取り込み。v0.2.67 には未収録。

## 2027-01-02 Windows 版 Gemini Web のアプリ権限確認

従来のカードと別に、最新の応答直下にある Gemini の権限確認を識別する。操作名と説明を示し、実際の 3 択だけを提示する。回答を返す直前に会話と確認内容を再確認し、判別できない場合は Gemini での手動確認を促す。

Windows 版 Gemini 1.29.3 の同じ承認待ち画面で、修正前は検出 0 件、修正後は 1 件。送信部分を読み取り専用に置き換えて、実際の会話照合と ACP 受信処理まで確認。3 回読み取ってフォーム 1 件・本文 0 件、検証終了時にフォーム取り下げを確認。実機で権限を変更せず、選択の反映は模擬ボタンで検証。Windows 関連 7 件と 4 ファイルの静的検査に合格、独立レビュー 1 回で指摘なし。残りは PR の CI と取り込み。インストール済みの版と過去の完了記録には未反映。

## 2027-01-02 Mac 版 Gemini Web のフォルダー選びと v0.2.68 の準備

外付けディスクの応答が遅い間、Mac 版 Gemini は接続済みのフォルダーを一覧に出さない。Gemini の診断ログの `Tool call timed out on client` と失敗時刻が重なることを確認。一覧が開かない場合も含めて、ロックを放してから最大 4 回やり直す。Mac の起動時に外付けディスクより先に Gemini が開いた場合は、やり直しても直らないため Gemini の再起動を案内する。

停止時の会話の返却待ちには上限を付けた。終了コード 13 の案内は、未送信とフォルダー一覧の問題を分けた。Swift と Python は構文のみ確認し、テストは CI で確認する。Mac の実機で、ディスクが混んでいる間のやり直しは未確認。

v0.2.68 は PR #75 と #76 も含む。CI の通過後に取り込み、同じコミットを develop と v0.2.68 に反映する。

## 2027-01-02 Windows 版 Gemini Web の承認待ち中の別タスク開始

識別できる承認は残し、別スレッドから新しい会話を開始できるようにした。承認には自動回答せず、下書き、入力中の質問、識別できない画面を保護。元の会話で承認画面が再作成された場合は古い回答を破棄して再提示する。

Windows 実機で接続済みの D:\Project と Carbon を使用。承認待ちから別のタスクへ 1 件だけ送信し、連携プロセスの起動から 17.062 秒で「並行確認OK」、21.216 秒で end_turn を受信。元の会話に戻って応答 ID と承認内容が同じことを確認。独立レビュー初回の指摘により定期確認が表示中の承認を遮らないようにし、再提示と再選択の回帰テストを追加。追加送信なしで実機の新規タスク開始と承認画面への復帰を再確認。Windows 関連 7 件、変更した 4 ファイルの静的検査に合格。再レビューで中以上の指摘なし、利用ガイドの旧説明を修正。残りはローカル版への適用と PR の CI、取り込み。

## 2027-01-02 v0.2.69 タグリリース準備

v0.2.68 以降の PR #78、#79、#81 を対象に、公式サイトとモバイルの版番号、日英中の更新履歴を更新。版番号の PR の CI 通過後に取り込み、同じコミットを develop と v0.2.69 に反映する。タグの再作成は行わない。

Mac は手元ビルドの 0.2.68（PR #79 入り）で、本物の Gemini から gh、K3 の道具、差分のある push を確認済み。Windows も実機の Gemini アプリから K3 の道具、差分のある push、および `k3.ps1` の UTF-8 出力切り替え（PR #81）による日本語出力を含む `gh` コマンドの実行を確認済み。

## 2027-01-02 v0.2.70 タグリリース準備

v0.2.69 以降の PR #82、#83、#84 を対象に、公式サイトとモバイルの版番号、日英中の更新履歴を更新。版番号の PR の CI 通過後に取り込み、同じコミットを develop と v0.2.70 に反映する。タグの再作成は行わない。

Windows 実機の Gemini アプリへ、リンク入りの短い依頼と約 3.7 万字・リンク 146 個の依頼を直した版から 1 回ずつ送り、どちらも正常に終わることを確認済み。白い画面の案内が実際に出ることと、高負荷時の効果は未確認。
