---
paths:
  - "server/testuntil.ts"
  - "server/testuntil.test.ts"
  - "scripts/test-waits.mjs"
  - "scripts/test-waits.test.mjs"
  - "scripts/test-waits-baseline.json"
  - "**/*.test.ts"
  - "**/*.test.mjs"
  - "**/*.test.cjs"
---

Waiting in tests (#1411): never sleep a fixed time to wait for async work.

- Use the shared `until(what, ok, ms, opts?)` helper from `server/testuntil.ts` (works via ESM `import { until } from './testuntil.ts'` and CJS `require('../server/testuntil.ts')`). It polls `ok()` until truthy and fails with `timed out after <time> waiting for: <what>` (optional `opts.detail` adds diagnostics only on timeout).
- Do not define a local `until()` polling loop in a test file.
- `scripts/test-waits.test.mjs` runs in `pnpm test` and ratchets fixed waits (`await new Promise((r) => setTimeout(...))`, local `sleep`/`wait` wrappers, `timers/promises` `setTimeout`) per test file against `scripts/test-waits-baseline.json`. Counts may only go down; after removing a fixed wait, lock in the lower count with `node scripts/test-waits.mjs --update`.
- An intentional negative wait (e.g. verifying nothing fires within 300 ms) is exempted with `// allow: <reason>` on its line or the line above.
