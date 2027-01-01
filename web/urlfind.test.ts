// Every finder of links in plain text ends an address at the punctuation of every script (urlChar in web/urlfind.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkify } from './mailview.ts';
import { urlsIn } from './inboxcalendar.ts';
import { linksIn } from './termlinks.ts';
import { URL_RE, trimLinkEnd } from './panellinks.ts';
import { pastedJoin } from './joinpaste.ts';
import { toSlackText } from './slackview.ts';
import { asideUrls } from '../server/channels.ts';
import { leftOutOfCard } from '../server/asks.ts';
import { linksIn as producedLinks } from '../server/store.ts';
import { urlChar, urlEnd } from './urlfind.ts';
import { readFileSync } from 'node:fs';
import { linkLine } from './cardparts.ts';

// Every punctuation sign and invisible format mark outside ASCII, in every plane (ASCII punctuation is each finder's
// own rule).
const stops: string[] = [];
for (let c = 0x80; c <= 0x10ffff; c++) {
  const ch = String.fromCodePoint(c);
  if (/^[\p{P}\p{Cf}]$/u.test(ch)) stops.push(ch);
}

test('the punctuation of every script counts, letters and symbols do not', () => {
  for (const c of ['，', '。', '：', '「', '』', '“', '«', '›', '።', '،', '؟', '۔', '।', '॥', '།', '։', '…', '¿']) assert.ok(stops.includes(c), c);
  for (const c of ['é', '路', 'ü', '№', '€', '😀']) assert.ok(!stops.includes(c), c);
  // The direction marks of mixed Arabic or Hebrew and Latin text (#7681).
  for (const c of ['\u061c', '\u200e', '\u200f', '\u202a', '\u202e', '\u2066', '\u2069', '\ufeff']) assert.ok(stops.includes(c), c.codePointAt(0)!.toString(16));
});

test('the shared cases (web/urlfind.cases.json, run by the iPhone and Android ports too)', () => {
  const cases = JSON.parse(readFileSync(new URL('./urlfind.cases.json', import.meta.url), 'utf8')) as {
    found: { name: string; text: string; url: string }[];
    ends: { url: string; md: boolean; out: string }[];
  };
  const find = (text: string) => {
    const m = new RegExp(String.raw`https?:\/\/${urlChar('<>')}+`, 'u').exec(text);
    return m ? urlEnd(m[0]) : null;
  };
  for (const c of cases.found) {
    assert.equal(find(c.text), c.url, c.name);
  }
  for (const c of cases.ends) assert.equal(urlEnd(c.url, c.md), c.out, c.url);
});

test('letters, digits and symbols of every script stay in an address', () => {
  const url = 'https://example.com/路/é/ü/№5?x=€😀';
  assert.equal(linkify(`see ${url} next`).find((s) => s.href)?.href, url);
  assert.deepEqual(urlsIn(`see ${url} next`), [url]);
  assert.deepEqual(linksIn(`see ${url} next`), [url]);
  assert.deepEqual([...`see ${url} next`.matchAll(URL_RE)].map((m) => m[3]), [url]);
});

test('mail, calendar, terminal, chat links, invite links, Slack replies, the card check, card link rows and webhook links all end an address there', () => {
  const url = 'https://example.com/a/b?x=1';
  for (const c of stops) {
    const text = `see ${url}${c}next`;
    assert.equal(linkify(text).find((s) => s.href)?.href, url, `mail ${c}`);
    assert.deepEqual(urlsIn(text), [url], `calendar ${c}`);
    assert.deepEqual(linksIn(text), [url], `terminal ${c}`);
    assert.deepEqual([...text.matchAll(URL_RE)].map((m) => trimLinkEnd(m[2] ?? m[3])), [url], `chat ${c}`);
    assert.equal(pastedJoin(`dreamshift://join?key=abc${c}next`, 'join'), 'taskdesk://join?key=abc', `invite ${c}`);
    assert.deepEqual(leftOutOfCard([{ kind: 'assistant', text } as never], { question: 'x' }), [url], `card check ${c}`);
    assert.deepEqual(producedLinks(text), [url], `webhook links ${c}`);
    // A card paragraph that is the link and the sign is not a link row: its Open would go to a wrong address.
    if (c.trim()) assert.equal(linkLine(`${url}${c}`), null, `card link row ${c}`);
    // A mention right after the address is still a mention, not part of the address.
    assert.equal(toSlackText(`${url}${c}@Ana`, [{ id: 'U1', name: 'Ana' } as never]), `${url}${c}<@U1>`, `slack ${c}`);
  }
});

test('the ASCII signs after an address are one rule in every finder (urlEnd)', () => {
  const url = 'https://example.com/a';
  for (const [text, want] of [
    [`*${url}*`, url], [`\`${url}\``, url], [`[${url}]`, url], [`"${url}".`, url], [`(see ${url}).`, url],
    ['https://example.com/a?ids[]=1&ids[2]=3', 'https://example.com/a?ids[]=1&ids[2]=3'],
    ['https://example.com/wiki/Mercury_(planet)', 'https://example.com/wiki/Mercury_(planet)'],
    ['https://example.com/a*b/c', 'https://example.com/a*b/c'],
    ["https://example.com's pricing", 'https://example.com'], ["https://example.com'a bakar mısın?", 'https://example.com'],
    ["https://en.wikipedia.org/wiki/Schindler's_List", "https://en.wikipedia.org/wiki/Schindler's_List"],
  ]) {
    const link = [...linkify(text).filter((s) => s.href).map((s) => s.href)];
    assert.deepEqual(link, [want], `mail ${text}`);
    assert.equal(linkify(text).map((s) => s.text).join(''), text, `mail keeps the text ${text}`);
    if (want === url) {
      assert.deepEqual(urlsIn(text), [url], `calendar ${text}`);
      assert.deepEqual(linksIn(text), [url], `terminal ${text}`);
      assert.deepEqual([...text.matchAll(URL_RE)].map((m) => trimLinkEnd(m[2] ?? m[3])), [url], `chat ${text}`);
      assert.equal(asideUrls(text, () => 'LINK'), text.replace(url, 'LINK'), `messenger ${text}`);
      assert.deepEqual(leftOutOfCard([{ kind: 'assistant', text } as never], { question: 'x' }), [url], `card check ${text}`);
      assert.deepEqual(producedLinks(text), [url], `webhook links ${text}`);
    }
  }
  assert.equal(pastedJoin('dreamshift://join?key=abc*', 'join'), 'taskdesk://join?key=abc');
  // A token may end in "_": plain text keeps it, Markdown drops it with "~" as marked does.
  assert.equal(urlEnd('https://example.com/?state=ab_'), 'https://example.com/?state=ab_');
  assert.equal(urlEnd('https://example.com/a_~', true), 'https://example.com/a');
});

test('urlfind.ts imports nothing: server code loads it where no packages are installed (the Windows import test)', () => {
  const src = readFileSync(new URL('./urlfind.ts', import.meta.url), 'utf8');
  assert.deepEqual(src.match(/^\s*import\s.*$/gm) ?? [], []);
});
