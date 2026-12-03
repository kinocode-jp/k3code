# Bots

A bot is a thread with a job. It keeps its own section in the sidebar, has a home thread that
carries its purpose, and can be given automations that continue its own conversation.

Bots are built on the thread you already use: the conversation, runs, worktrees and diffs of a
bot are that thread's. A bot adds a home thread, a name and purpose, and the settings a new
conversation from it starts with.

## Create a bot

1. Start a thread the way you normally would, in the project the bot should work in.
2. Open **Settings → Bots**, pick that thread under **Home thread**, give the bot a name, and
   select **Create bot**.

The thread is tagged `bot:<id>` and the bot's record is written in the same save. Nothing else about
the thread changes: it keeps its messages and keeps working like any other thread.

A thread can be at most one bot's home; the selector only offers threads that are not already one.
Deleting a bot removes its record and the tag from its home thread, and keeps the conversation.

Bots are listed from the server that holds them, and only the environment this window is connected
to is shown. The web and desktop apps show the Bots section; the mobile app does not yet.

## What a bot's home shows

Open the bot from the **Bots** section to read its home. The thread details card shows:

- **Bot**: the bot's name and purpose, with a shortcut to **Settings → Bots**.
- **What it remembers**: the two files a bot keeps in its workspace. These are names the bot's
  agent reads from its working folder; K3 Code shows them so you know where to look.
  - `SOUL.md` says who the bot is and how it works.
  - `MEMORY.md` keeps one line per fact the bot should carry between conversations, newest first.
    Longer notes go beside it under `memory/<topic>.md`.
- **Automations**: scheduled tasks bound to this thread, which you can pause or run now.

Both files live in the bot's workspace, so a bot that runs on another machine takes its memory
with it. Nothing in them is sent anywhere else.

## Automate a bot

A bot's automations are ordinary scheduled tasks: an interval, a time of day, a one-time run, or a
webhook. Because they are bound to the bot's thread, each run continues the same conversation.

To have a bot start work when something happens, give the task a webhook schedule and point your
service at the URL it prints. To chain several stages (triage, a fix, your approval, a release),
use a [workflow](./workflows.md) instead and target a project the bot works in.

## Permissions

A bot runs with the thread's runtime mode. Keep the default **Ask for approval** when the bot
works with repositories you care about: it then asks before edits and commands it was not given
ahead of time. Raise it to full access only for a bot whose workspace you would not mind losing.

The Bots page and the bot panel need permission to change threads. A read-only connection can
still list bots.
