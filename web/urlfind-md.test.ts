// A message's Markdown ends a bare address as every link finder does (markedLinkEnd in web/urlfind-marked.ts). The phones run
// the same "markdown" list of web/urlfind.cases.json (AttachmentsTests, MarkdownTest).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Marked } from 'marked';
import { markedLinkEnd } from './urlfind-marked.ts';

const text = (h: string) => h.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const html = (s: string) => new Marked({ gfm: true, breaks: true }, markedLinkEnd).parseInline(s, { async: false });
const { markdown: cases } = JSON.parse(readFileSync(new URL('./urlfind.cases.json', import.meta.url), 'utf8')) as {
  markdown: { name: string; md: string; link: string }[];
};

test('a bare address in a message ends at punctuation outside ASCII and keeps the letters of every script', () => {
  for (const c of cases) {
    const out = html(c.md);
    const links = [...out.matchAll(/<a [^>]*>([^<]*)<\/a>/g)].map((m) => text(m[1]));
    assert.deepEqual(links, [c.link], c.name);
    assert.equal(text(out.replace(/<[^>]+>/g, '')), c.md, c.name);
  }
});

test("marked keeps its own rules for the ASCII around an address", () => {
  assert.equal(html('(https://example.com/a_(b))'), '(<a href="https://example.com/a_(b)">https://example.com/a_(b)</a>)');
  assert.equal(html('见 www.example.com」'), '见 <a href="http://www.example.com">www.example.com</a>」');
  assert.equal(html('mail name@example.com，谢谢'), 'mail <a href="mailto:name@example.com">name@example.com</a>，谢谢');
  assert.equal(html('https://example.com/路径。'), '<a href="https://example.com/%E8%B7%AF%E5%BE%84">https://example.com/路径</a>。');
});
