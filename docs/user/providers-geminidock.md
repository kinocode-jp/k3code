# Gemini Web

Windows PC または macOS 15 以降の Apple シリコン搭載 Mac で、デスクトップ版 Gemini のタスクを K3 Code から実行できます。初期設定では無効です。

## Windows で接続する

1. 作業する PC に [Windows 版 Gemini](https://gemini.google/desktop/) をインストールし、ログインします。タスクが使えるアカウントと Windows PowerShell が必要です。
2. Gemini の新しいチャットで **Task** を選び、**フォルダ** から K3 Code で開いたプロジェクトと同じフォルダーを添付します。親フォルダーや別の作業ツリーは使えません。モデルは Gemini で選び、入力欄は空にします。
3. K3 Code で **設定 → Gemini 管理 → Gemini Web** を開き、Windows の接続先を選んで有効にします。スマホなどから使う場合も Windows PC 側で Gemini を開いてください。WSL で動くサーバーは対象外です。
4. **再確認** で準備状況を確認し、スレッドで **Gemini Task** と **フルアクセス** を選んで文章を送ります。送信の直前に選択中のフォルダーのパスを照合します。
5. Gemini を開いたままにし、承認や質問には Windows 上の Gemini で答えてください。同時に実行できるのは 1 件です。処理中は会話やフォルダーを切り替えないでください。停止を確認できなかった場合は Gemini 側でも確認してください。

Windows では Gemini の入力欄に直接依頼を送り、回答をテキストで取り込みます。同じスレッドで続けるときはその会話を開いたままにします。別のスレッドに移るときや K3 Code の再起動後は、新しいタスクにフォルダーを添付し直してください。接続を解除するには K3 Code のスイッチをオフにし、Gemini の設定で不要なフォルダーへのアクセスを解除します。

## Set up the Mac

K3 Code includes the GeminiDock runtime that drives the Gemini app. No separate checkout, CLI installation or MCP registration is required.

1. Open **Settings → Gemini management** from the quick menu. On desktop, choose the **Gemini Web** tab. Select the Mac and turn on **Gemini Web**. The Apple Silicon desktop distribution includes Python and the compiled helper. Development builds and standalone servers still require Python 3 and Xcode Command Line Tools.
2. If Gemini is missing, use **[Download Gemini for Mac](https://gemini.google/desktop/)** on the Mac and install it in Applications. The mobile link opens on your phone.
3. Follow the status shown in Gemini management. During initial setup K3 Code can open **System Settings → Privacy & Security → Accessibility** on the Mac once. Allow K3 Code and, if listed, gemini-ax-helper. If you have no connected folders, K3 Code can also open Gemini once. Sign in on the Mac.
4. In Gemini, open **Settings → Tasks → Connected folders** and add only folders you want Gemini to access. A parent folder includes its child projects. Use **Check again** after each step to update the status immediately. Gemini management lists the folders Gemini reports as connected. You can only add or remove them in Gemini.
5. Choose **Gemini Task** and **Full access** in a thread for a connected project. The setup check detects whether any folder is connected. It does not verify your subscription or access to a specific project.

## Mac でタスクを送る前に

Choose **Gemini Task** to use the model currently selected in the Gemini app, or pick a model by name. Picking one also changes the selection in the Gemini app. If your account cannot use that model, the task is not sent and the error lists what the app offered.

Gemini uses its own permissions. When Gemini asks to run a tool during a task, Gemini Web presses **Allow** for you. K3 Code does not show these requests. For anything else, such as running the task on a remote computer, the thread asks you with Gemini's own choices, and K3 Code presses the one you pick on the Mac. You can answer from any connected device, or in Gemini on the Mac. The question waits as long as the task can run. If K3 Code cannot read the choices, the thread tells you to open Gemini instead. Answer there within 5 minutes, or the task stops. Gemini Web can continue without a backup when Gemini reaches its backup limit. Use a clean working tree or make a backup first.

Send text only. Replies appear as Gemini records its progress. Gemini Web writes task files under `.gemini-task/` in the working directory and keeps them out of Git. Gemini is asked to reply in the language of your request. A task can run for 8 hours, or up to 24 hours while it keeps producing results. Recent context is carried forward for up to 24 hours between messages, or until K3 Code restarts. Gemini Web reuses conversations, so avoid sharing a pool between unrelated trust domains.

Stopping a turn also stops the task in Gemini. If K3 Code cannot confirm that it stopped, it tells you to check Gemini. Quitting K3 Code may leave a task running, so check Gemini before retrying. If no idle conversation is available, Gemini Web can open the folder menu in Gemini to start one for a connected folder. Keep the Mac unlocked. Gemini Web dismisses a screen saver that needs no password and leaves the screen awake. The Gemini app itself must be in English, Japanese or Chinese, because Gemini Web finds its buttons by name. If macOS requests helper access, the desktop helper is inside the K3 Code app under `Contents/Resources/geminidock/gemini-ax-helper`.
