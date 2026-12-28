// The welcome tour's "About you" offers the name Dreamshift guessed only when it looks like a person's first name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nameGuess } from './tourname.ts';

test('a real name, a login name and a computer account', () => {
  assert.equal(nameGuess('Alice Example'), 'Alice');
  assert.equal(nameGuess('alice-example'), 'Alice');
  assert.equal(nameGuess('j.doe'), 'J');
  assert.equal(nameGuess('Managed via Tart'), '');
  assert.equal(nameGuess('admin'), '');
  assert.equal(nameGuess('Admin'), '', 'a new server\'s first person (#1282)');
  assert.equal(nameGuess('user42'), '');
  assert.equal(nameGuess(undefined), '');
  assert.equal(nameGuess('Td-alice'), 'Alice', "a person's Linux user on a Dreamshift server");
  assert.equal(nameGuess('td-alice'), 'Alice');
  assert.equal(nameGuess('td-admin'), '');
});
