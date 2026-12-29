# GeminiDock

Use Gemini Task from a K3 Code client connected to an Apple Silicon Mac running macOS 15 or later. GeminiDock is disabled by default. The Mac needs a signed-in Gemini app with Tasks enabled.

## Set up the Mac

K3 Code includes the GeminiDock runtime. No separate checkout, CLI installation or MCP registration is required.

1. Open **Settings → Gemini management** from the quick menu. On desktop, choose the **GeminiDock** tab. Select the Mac and turn on **GeminiDock**. The Apple Silicon desktop distribution includes Python and the compiled helper. Development builds and standalone servers still require Python 3 and Xcode Command Line Tools.
2. If Gemini is missing, use **[Download Gemini for Mac](https://gemini.google/desktop/)** on the Mac and install it in Applications. The mobile link opens on your phone.
3. Follow the status shown in Gemini management. During initial setup K3 Code can open **System Settings → Privacy & Security → Accessibility** on the Mac once. Allow K3 Code and, if listed, gemini-ax-helper. If you have no connected folders, K3 Code can also open Gemini once. Sign in on the Mac.
4. In Gemini, open **Settings → Tasks → Connected folders** and add only folders you want Gemini to access. A parent folder includes its child projects. Use **Check again** after each step to update the status immediately. Gemini management lists the folders Gemini reports as connected. You can only add or remove them in Gemini.
5. Choose **Gemini Task** and **Full access** in a thread for a connected project. The setup check detects whether any folder is connected. It does not verify your subscription or access to a specific project.

## Before sending a task

Choose **Gemini Task** to use the model currently selected in the Gemini app, or pick a model by name. Picking one also changes the selection in the Gemini app. If your account cannot use that model, the task is not sent and the error lists what the app offered.

Gemini uses its own permissions. When Gemini asks to run a tool during a task, GeminiDock presses **Allow** for you. K3 Code does not show these requests. For anything else, such as running the task on a remote computer, the thread shows what Gemini asked. Answer in Gemini on the Mac within 5 minutes, or the task stops. GeminiDock can continue without a backup when Gemini reaches its backup limit. Use a clean working tree or make a backup first.

Send text only. Replies appear as Gemini records its progress. GeminiDock writes task files under `.gemini-task/` in the working directory and keeps them out of Git. Gemini is asked to reply in the language of your request. A task can run for 8 hours, or up to 24 hours while it keeps producing results. Recent context is carried forward for up to 24 hours between messages, or until K3 Code restarts. GeminiDock reuses conversations, so avoid sharing a pool between unrelated trust domains.

Stopping a turn also stops the task in Gemini. If K3 Code cannot confirm that it stopped, it tells you to check Gemini. Quitting K3 Code may leave a task running, so check Gemini before retrying. If no idle conversation is available, GeminiDock can open the folder menu in Gemini to start one for a connected folder. Keep the Mac unlocked. GeminiDock dismisses a screen saver that needs no password and leaves the screen awake. The Gemini app itself must be in English, Japanese or Chinese, because GeminiDock finds its buttons by name. If macOS requests helper access, the desktop helper is inside the K3 Code app under `Contents/Resources/geminidock/gemini-ax-helper`.
