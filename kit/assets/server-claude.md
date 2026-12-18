<!-- On the server, ~/.claude/CLAUDE.md (the Mac's, copied by taskdesk export-to) imports this file from /opt/taskdesk/kit, so a Dreamshift deploy reaches it. Edit it here (Dreamshift's kit/assets), not on the server. -->
## On the server (copied from the Mac)

The rules above come from the Mac (`taskdesk export-to` overwrites `~/.claude/CLAUDE.md`; change them there). Here:

- Linux server, usually inside Dreamshift. `/Users/<name>/Source` above means `~/Source`; clone a missing repo there with `gh repo clone`. No macOS: no Keychain, desktop app, `open` or launchd.
- Keys: the same `taskdesk secret set <NAME>` (here the kit's file store, not a Keychain). Never ask for what you can get yourself: when a saved login (`login_list`) lets you sign in (`login_fill`) and make the key, make it and store it with `taskdesk secret set <NAME> --stdin`, never printed. Only when none does, the person types it: in Dreamshift as a `secret` command on an `ask_user` card, or "Replace key" on the Connectors page for a connector's key. Use one with `"$(taskdesk secret get <NAME> [--service S])"` inside the command that needs it (`taskdesk secret list --all` for names). Never print or log a value. The server's env file (`/etc/taskdesk/env`) holds only Dreamshift's own settings, kept by an admin.
- Browser: Dreamshift's server browser (`browser` tools). This replaces every rule above about the person's own Chrome, `chrome-devtools` or Claude in Chrome.
- Memory: your Dreamshift memory (`~/.taskdesk/memory`, docs/memory.md) is the main copy and syncs with the person's computer every 10 minutes; a note forgotten with `memory_forget` (or in Settings › Memory) goes on both sides, a file deleted by hand does not.
- Connectors run in the kit's gateway on this server. One that needs a login or a new key: the person uses "Log in again" / "Replace key" on Dreamshift's Connectors page.
- Containers: Docker as installed on the server; the Colima rule above is for the Mac.
