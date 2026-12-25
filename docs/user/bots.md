# Bots

A bot is an agent with a job, a home, and a memory. It keeps its own section in the sidebar, and
can be given automations that continue its own conversation.

Each bot is a project of its own. The project's folder is the bot's home, on the server, and every
conversation with the bot starts there. The conversations themselves are ordinary threads: their
messages, runs and diffs work the way any thread's do.

## Create a bot

Select **New bot** in the sidebar's **Bots** section, or in **Settings → Bots**. Give the bot a
name, say what it is for, and pick the model and permissions its conversations start with. K3 Code
makes the bot's home folder and its home thread, and opens it.

**Start from** offers a few ready-made bots, such as a pull request reviewer or a daily reporter.
Picking one fills in the name and purpose for you to change, and gives the bot a `SOUL.md` that
already says what it watches, what it does and how it reports.

**Works in** names a project whose folder the bot may read and change. A bot with none works only
in its own folder, which is enough for one that reports or answers questions. To add or remove
folders later, open the bot's project under **Settings → Projects → Repositories**; a bot's
project is named after it. See [Projects with several repositories](./multi-repo-projects.md).

**Settings → Bots** and the **Manage bots** page list the bots of every computer you are connected
to, grouped by computer. **New bot** beside a computer's name makes the bot there. A computer that is
offline shows its bots once it reconnects.

On the mobile app, bots are under **Settings → Bots**, one list per connected environment. The
menu beside a bot opens it, starts another conversation, opens **Bot settings** or deletes it, and
**New bot** has the same form as on the web: a template, a name, what it is for, where it works,
and its model and permissions. A bot's conversations show a bot settings button in the header.

**Bot settings** is the bot's own page inside Settings. It holds the bot's name, purpose, model and
permissions, its run history, **Look around** and other automations, the files it remembers
(`SOUL.md` and `MEMORY.md`, with earlier versions of the memory) and a link to its folders. On the
web and desktop app, open it by selecting the bot in **Settings → Bots**, from the bot's right-click
menu, or from the tabs above its conversation. Changes made on one device show up on the others.

## Open another company's bot

**External bots** opens ChatGPT Dots, Claude Duet, Muse or Grok Bot from K3 Code. Find it in the
sidebar's **Bots** header or the bar your bots sit in, on the **Manage bots** page or in the command
palette, and in the menu of the mobile app's **Bots** tab.

On the web and desktop app, the bot's page opens in the built-in browser, where you sign in with
your own account. It opens in your usual browser when the built-in one is not available. If a
sign-in does not work there, use the button beside **Open** on the **Manage bots** page to open it
in your usual browser. Grok Bot has no web chat, so K3 Code opens its app instead. The mobile app is
described below.

To keep one in your bot list, pick it under **Add an external bot** when you make a new bot, or use
**Add to list** on the **Manage bots** page. It then sits with your other bots on every device, and
selecting it opens its service. **Remove from bot list** in its menu takes it off again.

In the mobile app, tapping ChatGPT Dots, Claude Duet or Muse in your bot list shows the page from your
computer, so you stay signed in as you are there, and you can tap and type in it. The computer running
K3 Code has to be connected. Touch and hold the bot, or use its menu, to **Open in app** instead. Grok
Bot always opens its own app. Keep the K3 Code window open on the computer: without it the page opens signed out. If the computer
has no page open for the bot, a new one opens in the
default browser profile, so a sign-in kept in another profile is not used.

In split view, choose **Open in split right** or **Open in split down** from the menu of an external
bot in your list to see it beside a thread or another bot, or drag the bot onto the side of a pane. Selecting a bot that is already open in
a pane moves you to that pane.

In the built-in browser, ChatGPT Dots, Claude Duet and Muse give the conversation more room:

- **ChatGPT Dots**: ChatGPT's own sidebar is collapsed. Click the narrow strip on the left to open
  it again. If you open it, it stays open the next time.
- **Claude Duet**: Claude's own sidebar is collapsed. The button at the top left opens it again, and
  the **Tasks** button at the top right still shows what is waiting for you.
- **Muse**: the left icons and the bottom menu are hidden. The information panel on the right stays.
  Use the **☰** button at the top left to show or hide the menus.

Conversations with these bots stay in their own service. K3 Code does not list them or notify you
about them. To let such a bot work with your K3 Code threads, see [Outside agents](./outside-agents.md).

## Move between a bot's conversations

With the bots in the top or bottom bar, point at a bot to list its conversations. Clicking it opens
the newest conversation with something new, or the newest one when nothing is waiting. On a touch
screen, tap the bot for the list.

Drag a conversation up or down the list to reorder it, or onto the chat area to open it beside what
is already there. Dragging the bot itself onto the chat area opens the conversation a click would.

To have another agent look at a bot, right-click it and choose **Copy bot info for another AI**, then
paste into the other thread. It names the bot's home folder, home thread and IDs. **Copy bot ID**
copies only the ID. Both are also in the bot's menu on the mobile app.

## What a bot remembers

A bot's home folder holds four things:

- `SOUL.md` says who the bot is and how it works. A new bot starts with one written from its name
  and purpose.
- `MEMORY.md` keeps one line per fact the bot should carry between conversations, newest first.
  Longer notes go beside it under `memory/<topic>.md`.
- `AGENTS.md` and `CLAUDE.md` are the instructions the agent loads on starting in the folder. They
  tell it that it is this bot, to read `SOUL.md` and `MEMORY.md` first, and to keep its memory
  current. K3 Code writes these two and replaces any edit to them.

Because these are the files an agent already looks for in a project, a bot remembers on every
agent K3 Code runs, and a supervised or sandboxed bot can still write its memory: the folder is its
own workspace.

Before each turn, K3 Code keeps a copy of `MEMORY.md` under `memory/.history` if it changed since
the last copy, and keeps the newest twenty. If a bot drops something it should have kept, open
**Facts it keeps**, pick the copy under **Earlier versions**, and save.

Select **Who it is** or **Facts it keeps** under **Memory** in the bot's settings to read or edit `SOUL.md`
or `MEMORY.md`. The editor also shows where the file is on the server's machine.

## Change or remove a bot

Right-click a bot in the sidebar, or open **Bot settings**, to edit its name, purpose, model and
permissions, start another conversation with it, or delete it. A new
conversation starts fresh but keeps the bot's soul and memory; it lists under the bot in the
sidebar.

Deleting a bot removes it from the Bots section. Its conversations and its home folder stay, as an
ordinary project you can keep or delete.

## What needs you

When another conversation of the bot is waiting for an approval or an answer, the bot's thread
details list it under **Needs you**. Select one to go there. The bot's row in the sidebar shows
the same with a dot.

## Access and notifications

**Bot settings** also holds what is not wanted every day:

- **Give it a folder to work in** opens the bot's project settings, where its folders are kept.
- **Let someone else ask it** opens a guest link for the bot's home thread, so a teammate can ask
  the bot without an account of their own.
- **Tell me when it finishes** turns off the notification for the bot's finished turns on the
  device you are using, which suits a bot that looks around on a timer. It still notifies you when
  it needs an approval or an answer.
- **New task** under **Automations** opens a new scheduled task already set to run as the bot, on a
  schedule or from a webhook.

On a phone, **Bot settings** has the same **Tell me when it finishes** switch, kept on that phone. A
host the phone is connected to through the K3 relay learns it at once (the others, the next
time the phone connects to them), and the host then sends no notification for the bot's finished
runs. The switch has an effect only while
relay notifications are on under **Settings → Notifications**. An approval, a question or a
failure still arrives.

## Automate a bot

**Look around** under **Automations** in the bot's settings has the bot check, every four hours, whether anything
is waiting on you or looks stuck, and say so in its home thread. It changes nothing. Turning it on
makes an ordinary scheduled task, so its timing and wording can be changed like any other.

A bot's automations are ordinary scheduled tasks: an interval, a time of day, a one-time run, or a
webhook. Because they are bound to the bot's thread, each run continues the same conversation.

Any scheduled task can also run as a bot: pick it under **Runs as** in the task's form. The task
then runs in the bot's folder, as it is, with the bot's model and permissions, instead of in a new
worktree. Agents can do the same with `schedule_task`. An agent cannot pick a bot with more
permissions than its own thread; it asks you instead, offering a bot within its permissions or a
run with the bot's folder and model at the lower permissions.

To have a bot start work when something happens, give the task a webhook schedule and point your
service at the URL it prints. To chain several stages (triage, a fix, your approval, a release),
use a [workflow](./workflows.md) instead and target a project the bot works in.

## Permissions

A bot's conversations start with the permissions you picked for it. Keep **Supervised** when the
bot works in repositories you care about: it then asks before edits and commands it was not given
ahead of time. Raise it to full access only for a bot whose folders you would not mind losing.

The Bots page and the bot's settings need permission to change threads. A read-only connection can
still list bots.
