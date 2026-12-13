import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { calloutOf, extraLinks, fieldsReply, linkLine, linkPlace, linkRowUrls, replyWithFields, siteOf } from './cardparts.ts';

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
