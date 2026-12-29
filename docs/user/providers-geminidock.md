# GeminiDock

Use Gemini Task from a K3 Code client connected to an Apple Silicon Mac running macOS 15 or later. GeminiDock is disabled by default. The Mac needs a signed-in Gemini app with Tasks enabled.

## Set up the Mac

K3 Code includes the GeminiDock runtime. No separate checkout, CLI installation or MCP registration is required.

1. Open **Settings → Providers → Gemini management** on desktop or mobile. Select the Mac environment and turn on **GeminiDock**. The Apple Silicon desktop distribution includes Python and the compiled helper. Development builds and standalone servers still require Python 3 and Xcode Command Line Tools.
2. If Gemini is missing, use **[Download Gemini for Mac](https://gemini.google/desktop/)** on the Mac and install it in Applications. The mobile link opens on your phone.
3. Follow the status shown in Gemini management. During initial setup K3 Code can open **System Settings → Privacy & Security → Accessibility** on the Mac once. Allow K3 Code and, if listed, gemini-ax-helper. If you have no connected folders, K3 Code can also open Gemini once. Sign in on the Mac.
4. In Gemini, open **Settings → Tasks → Connected folders** and add only folders you want Gemini to access. A parent folder includes its child projects. Use **Check again** after each step to update the status immediately.
5. Choose **Gemini Task** and **Full access** in a thread for a connected project. The setup check detects whether any folder is connected. It does not verify your subscription or access to a specific project.

## Before sending a task

Gemini uses its own permissions and the model selected in the app. K3 Code cannot approve individual operations. GeminiDock can continue without a backup when Gemini reaches its backup limit. Use a clean working tree or make a backup first.

Send text only. Replies appear when tasks finish. GeminiDock writes task files under `.gemini-task/` in the working directory. Recent context is carried forward while the session is active. GeminiDock reuses conversations, so avoid sharing a pool between unrelated trust domains.

Stopping K3 Code may leave a task running in Gemini. Check Gemini before retrying. If no idle conversation is available, GeminiDock can open the folder menu in Gemini to start one for a connected folder. Keep the Mac unlocked. If macOS requests helper access, the desktop helper is inside the K3 Code app under `Contents/Resources/geminidock/gemini-ax-helper`.
