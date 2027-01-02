# Gemini Web

Windows PC または macOS 15 以降の Apple シリコン搭載 Mac で、デスクトップ版 Gemini のタスクを K3 Code から実行できます。初期設定では無効です。

## K3 Code の機能を使う

Gemini のコマンドはアプリのサンドボックスで動くため、単体では GitHub へのログインなどを使えません。K3 Code から送ったタスクでは、サンドボックスで止まる操作を K3 Code が代わりに実行し、スレッドにコマンドと結果を表示します。Mac と Windows の両方で使えます。

- `git push` や `gh` など、作業するコンピューターのコマンド
- Claude や Codex への委任、グラフや HTML の表示、予約タスク、ほかのスレッドの読み取りと送信、共有ブラウザ、シミュレーターなど、ほかのエージェントと同じ K3 Code の機能
- 添付したファイルの読み取り

これらは **フルアクセス** で、利用者と同じ権限で動きます。Gemini で接続したフォルダーの外にも届き、実行のたびの確認はありません。信頼できる依頼とプロジェクトで使ってください。別に追加した MCP サーバーの機能は対象外です。タスクを止めると、実行中のコマンドも止まります。

## 次の入力候補

Mac と Windows のどちらでも「次のプロンプトを提案」を有効にすると、Gemini に回答と一緒に候補を依頼します。「別リクエストで生成」を選んだ場合も、Gemini Web では同じ回答から最大 1 件を受け取るため、候補用の追加送信はありません。入力欄が空のときに候補が表示され、`Tab` で入力できます。回答の形式を厳密に指定したときや、適切な続きがないときは候補が出ないことがあります。

## Windows で接続する

1. 作業する PC に [Windows 版 Gemini](https://gemini.google/desktop/) をインストールし、ログインします。タスクが使えるアカウントと Windows PowerShell が必要です。
2. Gemini の **Task → フォルダ** から、作業するプロジェクトを一度接続し、入力欄を空にします。親フォルダーを接続すると、その配下すべてを Gemini が読み書きできます。必要な範囲だけを接続してください。
3. K3 Code で **設定 → Gemini 管理 → Gemini Web** を開き、Windows の接続先を選んで有効にします。初回設定とタスクの送信時に、閉じている Windows 版 Gemini を自動で開きます。サインインとフォルダーへのアクセス許可は PC で行います。WSL で動くサーバーは対象外です。
4. **再確認** で状態を確認します。通常は添付中のフォルダー名が表示されます。全件のパスを確認するには、Windows 版 Gemini の **設定 → タスク** を開いた状態で再確認し、送信前にその設定を閉じます。
5. スレッドで **フルアクセス** を選び、依頼を送ります。**Gemini Task** はアプリの現在のモデルを使います。モデル名を選ぶと Gemini 側の選択も変わります。

新しいスレッドでは K3 Code が必要に応じて新しいチャットを開き、Task に切り替えます。フォルダーが未選択なら、接続済みの中からプロジェクトに最も近いフォルダーを選びます。親フォルダーを使う場合は、対象の子フォルダーだけで作業するよう依頼します。Gemini のアクセス権は親フォルダー全体に及びます。別のフォルダーが添付されている場合や下書きがある場合は送信を止めます。

Windows では Gemini の入力欄に直接依頼を送り、回答をテキストで取り込みます。別のチャットに移った場合も、K3 Code が同じセッションの直近のやり取りを引き継ぎます。K3 Code を再起動すると、この履歴の引き継ぎは終了します。

複数のスレッドから送ると、Gemini が別々の会話でタスクを進めます。K3 Code が回答を確認するたびに、PC の画面で会話が切り替わります。処理中は Gemini を開いたままにし、手動で会話やフォルダーを切り替えたり入力したりしないでください。会話を識別できない場合は操作を止めます。

「Gemini のウィンドウに何も表示されていません」と出たときは、PC で Gemini のウィンドウを一度前に出してから、もう一度送ってください。

権限の承認待ちでも、元の会話と選択肢を確認できれば、別のスレッドから新しいタスクを開始できます。下書きや回答途中の質問がある場合は切り替えません。承認画面を表示している間は、他の会話の結果を取り込むための自動切り替えを控えます。元の会話に戻ったときに承認画面が作り直された場合は、内容を確認してもう一度選んでください。

Gemini の確認画面から読み取れた選択肢は K3 Code のスレッドで選べます。選んだ内容を Gemini に返す前に、同じ会話で質問と選択肢が変わっていないことを確認します。読み取れない場合や自由入力が必要な場合は Windows 版 Gemini で回答してください。K3 Code が自動で権限を追加することはありません。

停止を確認できなかった場合は Gemini 側でも確認してください。利用をやめるときは K3 Code のスイッチをオフにし、Gemini の設定で不要なフォルダーへのアクセスを解除します。

## Set up the Mac

K3 Code includes the GeminiDock runtime that drives the Gemini app. No separate checkout, CLI installation or MCP registration is required.

1. Open **Settings → Gemini management** from the quick menu. On desktop, choose the **Gemini Web** tab. Select the Mac and turn on **Gemini Web**. The Apple Silicon desktop distribution includes Python and the compiled helper. Development builds and standalone servers still require Python 3 and Xcode Command Line Tools.
2. If Gemini is missing, use **[Download Gemini for Mac](https://gemini.google/desktop/)** on the Mac and install it in Applications. The mobile link opens on your phone.
3. Follow the status shown in Gemini management. During initial setup K3 Code can open **System Settings → Privacy & Security → Accessibility** on the Mac once. Allow K3 Code and, if listed, gemini-ax-helper. If you have no connected folders, K3 Code can also open Gemini once. Sign in on the Mac.
4. In Gemini, open **Settings → Tasks → Connected folders** and add only folders you want Gemini to access. A parent folder includes its child projects. Use **Check again** after each step to update the status immediately. Gemini management lists the folders Gemini reports as connected. You can only add or remove them in Gemini.
5. Choose **Gemini Task** and **Full access** in a thread for a connected project. The setup check detects whether any folder is connected. It does not verify your subscription or access to a specific project.

## Mac でタスクを送る前に

Choose **Gemini Task** to use the model currently selected in the Gemini app, or pick a model by name. Picking one also changes the selection in the Gemini app. If your account cannot use that model, the task is not sent and the error lists what the app offered.

Tools inside Gemini use its own permissions. Commands that K3 Code runs for Gemini use your full access, as described in **K3 Code の機能を使う** above. When Gemini asks to run a tool during a task, Gemini Web presses **Allow** for you. K3 Code does not show these requests. For anything else, such as running the task on a remote computer, the thread asks you with Gemini's own choices, and K3 Code presses the one you pick on the Mac. You can answer from any connected device, or in Gemini on the Mac. The question waits as long as the task can run. If K3 Code cannot read the choices, the thread tells you to open Gemini instead. Answer there within 5 minutes, or the task stops. Gemini Web can continue without a backup when Gemini reaches its backup limit. Use a clean working tree or make a backup first.

Replies appear as Gemini records its progress. Gemini Web writes task files under `.gemini-task/` in the working directory and keeps them out of Git. Gemini is asked to reply in the language of your request. A task can run for 8 hours, or up to 24 hours while it keeps producing results. Recent context is carried forward for up to 24 hours between messages, or until K3 Code restarts. Gemini Web reuses conversations, so avoid sharing a pool between unrelated trust domains.

Stopping a turn also stops the task in Gemini. If K3 Code cannot confirm that it stopped, it tells you to check Gemini. Quitting K3 Code may leave a task running, so check Gemini before retrying. If no idle conversation is available, Gemini Web can open the folder menu in Gemini to start one for a connected folder. If Gemini does not list a connected folder, K3 Code tries again for a few minutes. This can happen while an external drive is busy, or when the drive was connected after Gemini opened. In the second case, quit and reopen Gemini. Keep the Mac unlocked. Gemini Web dismisses a screen saver that needs no password and leaves the screen awake. The Gemini app itself must be in English, Japanese or Chinese, because Gemini Web finds its buttons by name. If macOS requests helper access, the desktop helper is inside the K3 Code app under `Contents/Resources/geminidock/gemini-ax-helper`.
