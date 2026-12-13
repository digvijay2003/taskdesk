---
paths:
  - "server/modelroute.ts"
  - "server/routelog.ts"
  - "server/openmodels.ts"
  - "server/fallback.ts"
  - "web/i18n/de/settings.ts"
  - "kit/retro/NIGHTLY.md"
---

Automatic model routing (`server/modelroute.ts`, pure and tested; `server/routelog.ts`; `server/openmodels.ts`): "Automatic" in New task and the model picker, the same on every subscription (Claude, ChatGPT through Codex, Google through Antigravity). One small model call at the start of a task picks the strong or the fast model (`tierModels` in `server/fallback.ts`: Claude Opus/Sonnet; Codex the model its own `model/list` calls most capable / its default; Antigravity Neon/Pro vs Carbon/Flash/Hydrogen; `tierModelsFor` in `providers.ts` also falls back to a shared account's catalog), the subscription comes from `pickSubscription` in `runner.ts` (the person's order or the one with the most room left, below; when the placeholder provider is unavailable, `routeStart` asks the picked subscription directly, and `oneShot`/`acpOneShot` use its fast model with low reasoning for `small` calls), and a task on the fast model that gets stuck moves up to the strong one for the rest of the task; a model picked by hand wins and turns routing off for that task. `Task.route.pick` keeps the old names (`opus` = strong, `sonnet` = fast). `routeMode` (economy, balanced, quality; each person's own, `settings.ts`) says how much it leans to the strong model. `routelog.ts` writes every pick and move up to `<data>/route/YYYY-MM-DD.jsonl`; the nightly retro reads it (`GET /api/retro/routes`, "Router calibration" in `kit/retro/NIGHTLY.md`). `openmodels.ts` keeps the best and the cheap open coding models on OpenRouter current (weekly refresh from OpenRouter's lists, only models with a zero-data-retention endpoint, each tested with one live request; `<data>/open-models.json`) for tasks that run there.

See also (notes that name the same files; read them before you change shared rules): `http-server-routes`, `providers-engines`, `merge-split-proposals`, `nightly-care-retro`, `github-star`, `settings`, `store-terminal-env`.
