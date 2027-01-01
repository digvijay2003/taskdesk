// The home folder as ~ (tildify in shared/items/toolitem.ts): every case of shared/items/tildify.cases.json, the same
// cases the iPhone (ComposerExtrasTests) and Android (ComposerExtrasTest) run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tildify } from './toolitem.ts';

const cases: { in: string; out: string }[] = JSON.parse(readFileSync(new URL('./tildify.cases.json', import.meta.url), 'utf8')).cases;

test('every case of tildify.cases.json', () => {
  assert.ok(cases.length > 0);
  for (const c of cases) assert.equal(tildify(c.in), c.out, c.in);
});
