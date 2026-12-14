import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pastedJoin } from './joinpaste.ts';

const code = 'taskdesk://join?control=https%3A%2F%2F192-0-2-1.sslip.io&target=taskdesk.mesh.internal%3A80&key=hskey-auth-abc_DEF-123';

test('a pasted invite link: the code itself, also inside other text', () => {
  assert.equal(pastedJoin(code, 'server'), code);
  assert.equal(pastedJoin(`Invite link:\n  ${code}\n`, 'pick'), code);
  assert.equal(pastedJoin('hello', 'server'), null);
  assert.equal(pastedJoin(undefined, 'server'), null);
  assert.equal(pastedJoin(code, 'watch'), null, 'not while the install is watched');
  // Sentence punctuation around a copied link is not part of the link.
  assert.equal(pastedJoin(`Join here: ${code}.`, 'pick'), code);
  assert.equal(pastedJoin(`(${code})`, 'pick'), code);
  assert.equal(pastedJoin(`"${code}"`, 'pick'), code);
  assert.equal(pastedJoin(`链接是 ${code}。`, 'pick'), code);
  assert.equal(pastedJoin(`（${code}）`, 'pick'), code);
});

test('the tour takes a join paste over everywhere, also in the join field (no doubled code)', () => {
  const src = fs.readFileSync(new URL('./ServerWizard.tsx', import.meta.url), 'utf8');
  const handler = src.slice(src.indexOf('const onPaste'), src.indexOf("window.addEventListener('paste'"));
  assert.match(handler, /pastedJoin\(/);
  assert.match(handler, /e\.preventDefault\(\);/);
  assert.doesNotMatch(handler, /instanceof HTMLInputElement\)\) e\.preventDefault/, 'a paste into the field must not reach the browser too');
});
