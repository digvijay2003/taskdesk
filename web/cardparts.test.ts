import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { marked } from 'marked';
import { calloutOf, extraLinks, fieldsReply, linkLine, linkPlace, linkRowUrls, quoteCopy, quoteSources, replyWithFields, siteOf } from './cardparts.ts';

const cases = JSON.parse(fs.readFileSync(new URL('./cardparts.cases.json', import.meta.url), 'utf8'));

for (const c of cases.links)
  test(`linkLine: ${c.name}`, () => {
    const r = linkLine(c.src);
    if (c.url === null) assert.equal(r, null);
    else assert.deepEqual(r, { url: c.url, label: c.label });
  });
for (const c of cases.places) test(`linkPlace: ${c.url}`, () => assert.equal(linkPlace(c.url), c.place));
for (const c of cases.callouts)
  test(`calloutOf: ${c.name}`, () => {
    const r = calloutOf(c.text);
    if (c.kind === null) assert.equal(r, null);
    else assert.deepEqual(r, { kind: c.kind, rest: c.rest });
  });
for (const c of cases.fields)
  test(`fieldsReply: ${c.name}`, () => assert.equal(fieldsReply(c.fields.map((label: string) => ({ label })), c.values), c.reply));
for (const c of cases.sites) test(`siteOf: ${c.url}`, () => assert.equal(siteOf(c.url), c.site));
for (const c of cases.rowUrls)
  test(`linkRowUrls: ${c.name}`, () => assert.deepEqual([...linkRowUrls(c.text)].sort(), c.urls));
for (const c of cases.quoteCopy) test(`quoteCopy: ${c.name}`, () => assert.equal(quoteCopy(c.md), c.copy));
for (const c of cases.quoteSources)
  test(`quoteSources: ${c.name}`, () => assert.deepEqual(quoteSources(marked.lexer(c.md)), c.sources));
test('quoteSources: a quote written as HTML keeps its place, so the next quote gets its own Markdown', () => {
  const md = '<blockquote>one<blockquote>inner</blockquote></blockquote>\n\n> two **b**\n\n- item\n\n  > three';
  assert.deepEqual(quoteSources(marked.lexer(md)), [null, 'two **b**', 'three']);
  // One depth across the walk: a tag opened in one HTML block and closed in another, one in a table cell, one in a comment.
  const across = '<blockquote>\n\nopen\n\n</blockquote>\n\n| a |\n|---|\n| <blockquote>x</blockquote> |\n\n<!-- <blockquote> -->\n\n> after';
  assert.deepEqual(quoteSources(marked.lexer(across)), [null, null, 'after']);
});
test('extraLinks drops links shown as rows', () => {
  const links = [
    { label: 'A', url: 'https://example.com/a' },
    { label: 'B', url: 'https://example.com/b' },
  ];
  assert.deepEqual(extraLinks(links, 'Open:\nhttps://example.com/a/'), [{ label: 'B', url: 'https://example.com/b' }]);
});

test('replyWithFields: filled fields go in front of an option reply, empty ones are left out', () => {
  const f = [{ label: 'Number' }, { label: 'Note' }];
  assert.equal(replyWithFields(f, ['123', ''], 'Done'), 'Number: 123\nDone');
  assert.equal(replyWithFields(f, ['', '  '], 'Done'), 'Done');
  assert.equal(replyWithFields(undefined, [], 'Done'), 'Done');
});
