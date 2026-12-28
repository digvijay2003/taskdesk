# Retro taxonomy (one label per episode)

Episode types: ask (question card + the person's reply), ask-open (card still unanswered), after-done (person message after a done card), interjection (person message while the agent worked), error.

category:
- approval-predictable: the agent asked for an OK the person nearly always gives (merge, deploy to staging or a dev server, continue, use the recommended option). Reply = yes / recommended option.
- approval-hard-limit: an OK the rules require: production, money, messages to other people, prompt text the assistant reads, secrets. Keep asking, but maybe batch.
- computer-step: needed the person's computer (computer offline, "run on your computer", device install, a click in an app there). `mac-step` (older ledgers) is the same label.
- access-missing: missing key, login, sign-in, 2FA, passkey, credit, permission, SSH access.
- decision-real: a real product/design/business choice only the person can make.
- ui-review: look-and-feel check or iteration ("OK or next edit?").
- clarification: the agent was unsure about the task and asked; it could have inferred or picked a default.
- correction: the agent's result was wrong, incomplete or not verified; the person had to send it back.
- status-nudge: the person asks "status?", "continue", "weiter", "why stopped": the agent stalled or stopped too early.
- new-request: the person adds new scope or a follow-up. Not a failure.
- taskdesk-bug: a Dreamshift/kit failure (restart cut work, lost or duplicate card, broken tool, gateway/connector down).
- other

Fields per episode (JSON line): {"i": <line index in chunk>, "task", "category", "avoidable": "yes"|"partly"|"no",
"reply_predictable": true|false, "pattern": "<kebab-case slug of the recurring root cause, reuse slugs>",
"root_cause": "<=20 words", "remedy_layer": "memory"|"global-claude-md"|"repo-claude-md"|"skill"|"taskdesk-prompt"|"taskdesk-code"|"kit"|"access-grant"|"none",
"remedy": "<=25 words, concrete"}
