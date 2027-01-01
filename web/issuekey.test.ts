// The issue key rule (web/issuekey.ts): every case of web/issuekey.cases.json, the same cases the iPhone (IssueKeyTests)
// and Android (IssueKeyTest) run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { splitIssueKey } from './issuekey.ts';

type Case = { in: string; title: string; key?: string };
const cases: Case[] = JSON.parse(readFileSync(new URL('./issuekey.cases.json', import.meta.url), 'utf8')).cases;

test('every case of issuekey.cases.json', () => {
  assert.ok(cases.length > 0);
  for (const c of cases) assert.deepEqual(splitIssueKey(c.in), c.key ? { title: c.title, key: c.key } : { title: c.title }, c.in);
});
