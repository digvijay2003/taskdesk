import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { BASELINE, ROOT, compare, countAll, findLocalUntil, findWaits } from './test-waits.mjs';

test('findWaits counts inline setTimeout waits, sleep/wait helpers, and timers/promises', () => {
  const src = [
    'const sleep = (ms) => new Promise((r) => setTimeout(r, ms));',
    'await new Promise((r) => setTimeout(r, 100));',
    'await new Promise((resolve) => setTimeout(resolve, 250));',
    'await sleep(50);',
    'await new Promise((r) => setTimeout(r, 300)); // allow: verify nothing fires within 300 ms',
    '// allow: negative check that no event arrives',
    'await sleep(200);',
    '// await new Promise((r) => setTimeout(r, 500));',
  ].join('\n');
  assert.deepEqual(
    findWaits(src).map((x) => x.line),
    [2, 3, 4],
  );
});

test('findWaits counts timers/promises setTimeout only when imported', () => {
  const withImport = "import { setTimeout } from 'node:timers/promises';\nawait setTimeout(100);\n";
  const withoutImport = 'await setTimeout(100);\n';
  assert.equal(findWaits(withImport).length, 1);
  assert.equal(findWaits(withoutImport).length, 0);
});

test('findLocalUntil catches local async until() definitions', () => {
  const src = [
    'const until = async (ok, ms = 3000) => {};',
    'async function until(fn) {}',
    "import { until } from './testuntil.ts';",
    'const until = Date.now() + 1000;',
  ].join('\n');
  assert.deepEqual(
    findLocalUntil(src).map((x) => x.line),
    [1, 2],
  );
});

test('compare detects increases and decreases against the baseline', () => {
  const { up, down } = compare({ a: 3, b: 1, c: 2 }, { a: 2, b: 2, d: 1 });
  assert.deepEqual(up, [
    { file: 'a', was: 2, now: 3 },
    { file: 'c', was: 0, now: 2 },
  ]);
  assert.deepEqual(down, [
    { file: 'b', was: 2, now: 1 },
    { file: 'd', was: 1, now: 0 },
  ]);
});

test('guard: no new fixed sleeps or local until() helpers in tests (#1411)', () => {
  const { counts, findings, localUntils } = countAll();
  assert.equal(
    localUntils.length,
    0,
    `Local until() helper(s) found — import until from server/testuntil.ts instead:\n${localUntils.map((u) => `  ${u.file}:${u.line}  ${u.text}`).join('\n')}`,
  );
  const bpath = path.join(ROOT, BASELINE);
  const baseline = JSON.parse(fs.readFileSync(bpath, 'utf8'));
  const { up, down } = compare(counts, baseline);
  assert.equal(
    up.length,
    0,
    `Fixed waits increased — use until(what, ok, ms) from server/testuntil.ts (or add \`// allow: <reason>\` for an intentional wait):\n${up
      .map((u) => {
        const lines = findings.filter((f) => f.file === u.file).map((f) => `    ${f.line}: ${f.text}`);
        return `  ${u.file}: ${u.was} → ${u.now}\n${lines.join('\n')}`;
      })
      .join('\n')}`,
  );
  assert.equal(
    down.length,
    0,
    `Fixed waits went down — lock in the improvement with \`node scripts/test-waits.mjs --update\`:\n${down.map((d) => `  ${d.file}: ${d.was} → ${d.now}`).join('\n')}`,
  );
});
