// The strikethrough rule (web/strike.ts): every case of web/strike.cases.json, the same cases the iPhone
// (AttachmentsTests) and Android (MarkdownTest) run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Marked } from 'marked';
import { twoTildes } from './strike.ts';

type Case = { md: string; text: string; struck: string[] };
const cases: Case[] = JSON.parse(readFileSync(new URL('./strike.cases.json', import.meta.url), 'utf8')).cases;
const html = (s: string) => new Marked({ gfm: true, breaks: true }, twoTildes).parseInline(s, { async: false });
const plain = (h: string) => h.replace(/<[^>]+>/g, '');

test('every case of strike.cases.json', () => {
  assert.ok(cases.length > 0);
  for (const c of cases) {
    const h = html(c.md);
    assert.equal(plain(h), c.text, c.md);
    assert.deepEqual([...h.matchAll(/<del>([\s\S]*?)<\/del>/g)].map((m) => plain(m[1])), c.struck, c.md);
  }
});
