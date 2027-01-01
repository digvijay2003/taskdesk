import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripAnsi } from './ansi.ts';

test('stripAnsi: colours, cursor codes, titles, links and two-character codes go; text and line ends stay', () => {
  assert.equal(stripAnsi('\x1b[1;31mred\x1b[0m plain'), 'red plain');
  assert.equal(stripAnsi('\x1b[?25l\x1b[2K\x1b[<u\x1b[>1;2mkeys'), 'keys');
  assert.equal(stripAnsi('\x1b]0;title\x07a\x1b]8;;https://example.com\x1b\\link\x1b]8;;\x1b\\'), 'alink');
  assert.equal(stripAnsi('\x1b(Bsgr0\x1b=\x1b>\x1b7\x1b8\x1bM\x1bD done'), 'sgr0 done');
  assert.equal(stripAnsi('before\x1bPq#0;2;0;0;0\x1b\\after'), 'beforeafter', 'a DCS string (sixel) goes whole, payload and all');
  assert.equal(stripAnsi('before\x1b_Gf=100,a=T;AAAA\x1b\\after'), 'beforeafter', 'an APC string (kitty graphics) goes whole too');
  assert.equal(stripAnsi('one\r\ntwo\r'), 'one\r\ntwo\r');
});

test('stripAnsi with links: a hyperlink keeps its target as text', () => {
  assert.equal(stripAnsi('a\x1b]8;;https://example.com/x?y=1\x07Sign in\x1b]8;;\x07 b', { links: true }), 'a https://example.com/x?y=1 Sign in b');
  assert.equal(stripAnsi('\x1b]8;id=1;https://example.com\x1b\\go\x1b]8;;\x1b\\', { links: true }), ' https://example.com go');
});

test('stripAnsi: a sequence cut off at the end or aborted by the next code goes whole, payload and all', () => {
  assert.equal(stripAnsi('error: failed\x1b[31'), 'error: failed');
  assert.equal(stripAnsi('error\x1b'), 'error');
  assert.equal(stripAnsi('\x1b]0;My Title'), '');
  assert.equal(stripAnsi('\x1b]0;My Title\x1b[31mred\x1b[0m'), 'red');
  assert.equal(stripAnsi('before\x1bPq#0;2;0;0;0'), 'before');
  assert.equal(stripAnsi('before\x1b_Gf=100;AAAA'), 'before');
  assert.equal(stripAnsi('\x1b]8;;https://example.com', { links: true }), ' https://example.com ');
});
