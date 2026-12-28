// Where a link the agent wrote ends in the chat's link lists (`trimLinkEnd` in web/panellinks.ts): where the chat's own
// Markdown ends it, so a bold link is not listed with its "**" (#4721).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { marked } from 'marked';
import { URL_RE, trimLinkEnd } from './panellinks.ts';

// The chat's renderer (web/md.tsx): marked with GFM, whose autolinks leave a trailing ?, !, ., ,, :, *, _ and ~ out.
const chatLinks = (text: string) => [...(marked.parse(text, { gfm: true, breaks: true, async: false }) as string).matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
const listed = (text: string) => [...text.matchAll(URL_RE)].map((m) => trimLinkEnd(m[2] ?? m[3]));

test("a link in bold, italics or strikethrough, or before a sentence's mark, ends where the chat ends it", () => {
  for (const text of [
    'The dev server runs at **http://localhost:5173**',
    'The docs are at **https://example.com/docs**.',
    'Did https://example.com/a open?',
    'Moved from ~~https://old.example.com~~',
    'Search https://example.com/find?q=a_b or read [the guide](https://example.com/guide_v2).',
  ]) assert.deepEqual(listed(text), chatLinks(text), text);
});

test("a bracket in a link's address stays in it when it is paired, and the ')' around a link stays text", () => {
  for (const text of [
    'See https://en.wikipedia.org/wiki/Mercury_(planet) for the planet.',
    'Read [Mercury](https://en.wikipedia.org/wiki/Mercury_(planet)) first.',
    'The docs (see https://example.com/docs) say so.',
    'Open https://en.wikipedia.org/wiki/Mercury_(planet).',
    // The phone apps' ChatLinks tests use this one too.
    'See https://en.wikipedia.org/wiki/Mercury_(planet), [Venus](https://en.wikipedia.org/wiki/Venus_(planet)) and (https://example.com/docs).',
  ]) assert.deepEqual(listed(text), chatLinks(text), text);
});
