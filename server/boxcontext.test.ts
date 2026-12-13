import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boxContext, boxDraftOf } from './dictate.ts';
test('box context', () => {
  assert.equal(boxContext(null), '');
  assert.equal(boxDraftOf('  ', ''), null);
  const c = boxContext({ before: 'Deploy on Hetzner via Coolify. ', after: '' });
  assert.match(c, /<box_before>\nDeploy on Hetzner via Coolify. \n<\/box_before>/);
  assert.equal(boxDraftOf('x'.repeat(3000), 'y')!.before.length, 1500);
});
