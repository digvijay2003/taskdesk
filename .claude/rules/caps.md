---
paths:
  - "server/caps.ts"
  - "web/caps.ts"
---

`server/caps.ts`: what is set up here (`caps` in `/api/setup` and `/api/me`: linked server, iPhone listener, push, dictation, website logins, protected connectors, keep awake, incognito, admin, team (Settings › Team, add-person.md); pure, tested). The web reads it through `web/caps.ts` (`has(feature, caps)`, `helpRowShown`): a key, ⌘K command, `?` row or Settings row shows only when its prerequisite is here; a missing field (older server) shows as before. The iPhone reads `caps.vault`/`caps.logins` for Settings › Connectors.
