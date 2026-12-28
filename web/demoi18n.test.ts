// The demo in the person's language (web/demo.json's `i18n` rule, `localize` in web/demo.ts, Demo.swift and Demo.kt):
// every word it translates has German, Spanish and French on the web, and the phones read the very same words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import data from './demo.json' with { type: 'json' };
import { localize } from './demo.ts';
import { DE } from './i18n/de.ts';
import { ES } from './i18n/es.ts';
import { FR } from './i18n/fr.ts';

/** Words the demo shows as they are in every language: a command and a product word. */
const SAME = new Set(['pnpm test login --repeat 50', 'API']);

const said = new Set<string>();
const marked = localize(data, (s) => {
  said.add(s);
  return `«${s}»`;
});

test('localize translates the words of the rule and nothing else', () => {
  assert.ok(said.size > 80, `found the demo's words (${said.size})`);
  assert.equal(marked.person.name, data.person.name);
  assert.equal(marked.tasks[0].id, data.tasks[0].id);
  assert.equal(marked.tasks[0].title, `«${data.tasks[0].title}»`);
  const calls = Object.values(marked.events).flat() as { name?: string; args?: string }[];
  const create = calls.find((e) => e.name === 'TaskCreate');
  assert.ok(create?.args && JSON.parse(create.args).subject.startsWith('«'), 'a step of the step list is translated inside its JSON');
  const update = calls.find((e) => e.name === 'TaskUpdate');
  assert.deepEqual(JSON.parse(update!.args!), JSON.parse((Object.values(data.events).flat() as { name?: string; args?: string }[]).find((e) => e.name === 'TaskUpdate')!.args!));
  // An issue's labels are its label names: both change together, so they still match.
  const names = new Set(marked.issueLabels.map((l) => l.name));
  for (const i of marked.issues) for (const l of i.labels) assert.ok(names.has(l), `label ${l} is one of the labels`);
  assert.deepEqual(marked.practice, data.practice);
});

for (const [code, dict] of [['de', DE], ['es', ES], ['fr', FR]] as const) {
  test(`every word of the demo has ${code} on the web`, () => {
    assert.deepEqual([...said].filter((s) => !SAME.has(s) && !(s in dict)), []);
  });

  test(`the phones' ${code} demo words are the web's`, () => {
    const want = Object.fromEntries([...said].filter((s) => s in dict).map((s) => [s, dict[s]]));
    for (const file of [`ios/Dreamshift/i18n/i18n-${code}-demo.json`, `android/app/src/main/assets/i18n/${code}-demo.json`]) {
      const have = JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')) as Record<string, string>;
      assert.deepEqual(have, want, file);
    }
  });
}
