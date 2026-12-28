# Onboarding research: what the setup checklist takes from others

Short notes from known tools with good (agent) onboarding, and what Dreamshift's setup checklist takes from each.

- **OpenClaw (onboarding wizard, `openclaw onboard`)**: one guided run sets up model auth, workspace, channels (WhatsApp, Telegram) and the daemon, and every step can be skipped and run again later. We take: one agent-led run for everything, each item skippable and safe to run again.
- **Home Assistant (onboarding)**: a short first-run flow (account, location, found devices) and then "integrations found" cards that stay on the dashboard until set up or ignored. We take: detect what already exists, show it as done, and keep the open items visible after the first run until done or skipped.
- **Supabase / Vercel / Linear (setup checklists)**: a fixed list of steps with a progress count, each step with one primary action and a link to the manual way; the list goes away when complete. We take: a fixed, coded list with a count, one button per item for the manual path, hidden when all items are done or skipped.
- **Raycast (first run)**: a few screens, keyboard first from the start (the hotkey is the first thing you set). We take: every action has a key, and the checklist opens with one key.
- **Warp (first run)**: sign-in and theme in seconds, the rest explained in place when you first need it. We take: ask only for the minimum before the first chat; the rest waits on the checklist.
- **Goose (`goose configure`)**: an interactive CLI picks the provider and model first, then extensions one by one, and can run again at any time. We take: the model account is item one; connectors come after it and can be added later.
- **Open WebUI (first run)**: the first user becomes the admin, and connections (Ollama, OpenAI-compatible) are found or added in settings. We take: show "not available here" instead of hiding the reason, and support local models next to cloud accounts.
- **Claude Code `/init`**: the agent reads the repository and writes its own CLAUDE.md, instead of a form. We take: "Let the agent do it": the setup agent does the work and checks it, and the person only gives what only they can give (keys, 2FA, approvals).

Result: a coded checklist (`server/setupitems.ts`) whose states come from real checks where possible, a small file for "skipped" and "done by", three ways per item (manual, skip, agent), and one setup chat for all open items that ticks items live.
