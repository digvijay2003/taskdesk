---
paths:
  - "web/shellblock.ts"
  - "web/shellblock.test.ts"
  - "server/phoneterminal.ts"
---

Run on a shell block picks its command with `commandOf` in `web/shellblock.ts`, on web and, through `server/phoneterminal.ts`, on the phones: with `$ ` prompts only the prompted lines count, each with the lines the shell still waits for by one rule, `goesOn`, so a new reason goes into `goesOn`, never a special case in `commandOf`. Cases go into the table test in `web/shellblock.test.ts`.
