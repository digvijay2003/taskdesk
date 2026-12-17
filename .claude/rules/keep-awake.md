---
paths:
  - "server/awake.ts"
  - "kit/hooks/lid-awake.sh"
  - "kit/test/lid-awake.test.mjs"
---

`server/awake.ts`: keep awake: no sleep (lid closed too) while a task is in Working; shares taskdesk's `~/.claude/awake` markers.

A marker holds "PID start-time", and `kit/hooks/lid-awake.sh` keeps it while `ps -o lstart=` still prints that start time. Both sides read it in English (`LC_ALL=C`: `started()` in the hook, `owner()` here): `ps` prints the time in the caller's language, and markers are written and checked by processes with different ones (Claude Code hooks in the person's Terminal, the service with `en_US.UTF-8`, the kit's sync job with none), which dropped the marker of a session that still ran (#4194; tests `kit/test/lid-awake.test.mjs`).
