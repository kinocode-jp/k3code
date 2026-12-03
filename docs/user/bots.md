# Bots

A bot is a thread with a job. It keeps its own purpose, memory and automations, appears in its
own **Bots** section of the sidebar, and can be handed work on a schedule or from a webhook.

Bots are built on the thread you already use: the conversation, runs, worktrees and diffs of a
bot are that thread's. What a bot adds is a home thread that carries its purpose, and a record
that holds the model and permission settings a new conversation from it starts with.

## Create a bot

1. Start a thread the way you normally would, in the project the bot should work in. Its title
   becomes the bot's name, though you can rename it later.
2. Open **Settings → Bots**, pick that thread under **Home thread**, give the bot a name, and
   select **Create bot**.

The thread is tagged `bot:<id>` and the bot's record is written in the same save. Nothing else in
your setup changes: the thread keeps its messages and keeps working like any other thread.

A thread can be at most one bot's home. Deleting a bot removes its record and the tag from its
home thread; the conversation itself is kept.

## What a bot's home shows

Open the bot from the **Bots** section to read its home:

- **Bot**: the bot's name and purpose, with a shortcut to **Settings → Bots**.
- **What it remembers**: the two files a bot keeps in its workspace.
  - `SOUL.md` says who the bot is and how it works. It is the first paragraph of the bot's
    instructions.
  - `MEMORY.md` keeps one line per fact the bot should carry between conversations, newest first.
    Longer notes go beside it under `memory/<topic>.md`.
- **Automations**: scheduled tasks bound to this thread, which you can pause or run now.

Both files live in the bot's workspace, so a bot that runs on another machine takes its memory
with it. Nothing in them is sent anywhere else.

## Automate a bot

A bot's automations are ordinary scheduled tasks: an interval, a time of day, a one-time run, or a
webhook. Because they are bound to the bot's thread, each run continues the same conversation, so
the bot remembers what it already tried.

To have a bot start work when something happens, give the task a webhook schedule and point your
service at the URL it prints. To chain several stages (triage, a fix, your approval, a release),
use a [workflow](./workflows.md) instead and target a project the bot works in.

## Permissions

A bot runs with the thread's runtime mode. Keep the default **Ask for approval** when the bot
works with repositories you care about: it then asks before edits and commands it was not given
ahead of time. Raise it to full access only for a bot whose workspace you would not mind losing.

## Where bots live

- The bot's record is stored in the server's database and travels with a backup of it.
- The `bot:<id>` tag lives on the thread, so a client that only reads threads can still tell a
  thread is a bot's.
- `SOUL.md` and `MEMORY.md` live in the bot's workspace folder, next to the code it works on.

Bots stay local to the server that holds them. A server linked from another environment shows
their threads, but the bot list is read from the server that owns the record.
