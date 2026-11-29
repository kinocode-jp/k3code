# Guest links

Share a single thread with a teammate in their browser—no account required. Guests see messages and agent activity stream live, and any message they send waits for your approval before running.

## Prerequisites and sharing

- Enable **Settings → Labs → Guest links** on the host machine (turning it off pauses all active guest links on that machine; previously created unexpired links resume working when you turn it back on).
- Link the host to [K3 Connect](./remote-access.md) (or keep it connected with **Allow all connections** under **Network access**) and keep it online while the guest uses the link.
- Through K3 Connect, links open the browser guest page (`https://kinocode-jp.github.io/k3code/guest/`) and connect end-to-end encrypted directly between the guest's browser and your host (unreadable by the relay, and usable in one browser tab at a time).

1. Open the thread's menu (or command palette / mobile long-press) and choose **Share with guest**.
2. Send the copied link to one person (works in one browser tab at a time and expires after 24 hours). Note that through K3 Connect, agent visuals show as downloadable HTML source rather than live-rendered frames, and the guest page stores its session within the browser tab under the `kinocode-jp.github.io` origin.
3. Guest messages appear at the end of the thread (**Request** in the sidebar). Choose **Send** to run as a normal turn (in the thread's current permission mode—review text and files first) or **Dismiss**.

Choose **Stop sharing** anytime to revoke immediately. Archiving the thread, generating a new link, or unlinking the host also ends the link (if K3 Connect disconnects temporarily, the link reconnects once online; mobile can send, dismiss, and stop sharing too).

## What guests can see and attach

- **Visible**: Thread messages, files, agent replies, images, reasoning, plans, questions, and command output. Anything the agent printed is visible—only share threads you're comfortable exposing.
- **Restricted**: No diffs, file browser, model switching, forking, reverting, or answering approvals/questions.
- **Attachments**: Up to 4 files (10 MB total) per message (PNG, JPEG, GIF, WebP images + other files), up to 20 MB total across pending unapproved messages. Dismissing or ending the link deletes pending files.
