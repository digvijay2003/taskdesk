// web/tourmodel.ts on the shared cases (web/tourmodel.cases.json; the iPhone's TourModelTests and Android's TourModelTest
// run the same file).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tourChoices, tourGo, tourKey } from './tourmodel.ts';

type Entry = Parameters<typeof tourChoices>[0][number];
const cases = JSON.parse(fs.readFileSync(new URL('./tourmodel.cases.json', import.meta.url), 'utf8')) as {
  choices: { name: string; entries: Entry[]; plan: string[]; pay: string[]; agents: { open: boolean; vendors: string[]; ids: string[] }[]; agentCount: number }[];
  go: { entry: Entry; kind: string; name?: string }[];
};

for (const c of cases.choices) {
  test(`tour choices: ${c.name}`, () => {
    const got = tourChoices(c.entries);
    assert.deepEqual(got.plan.map(tourKey), c.plan);
    assert.deepEqual(got.pay.map(tourKey), c.pay);
    assert.deepEqual(got.agents.map((p) => ({ open: p.open, vendors: p.vendors, ids: p.entries.map(tourKey) })), c.agents);
    assert.equal(got.agentCount, c.agentCount);
  });
}

test('tour footer words', () => {
  for (const c of cases.go) assert.deepEqual(tourGo(c.entry), c.kind === 'signin' ? { kind: 'signin', name: c.name } : { kind: 'continue' }, tourKey(c.entry));
});
