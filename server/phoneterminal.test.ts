import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shellBlock, shellBlocks } from './phoneterminal.ts';

test('phone shell blocks must match a visible agent message and use the same prompt rules as web', () => {
  const agent = { id: 'm', at: 1, kind: 'assistant' as const, text: 'Example\n\n```console\n$ echo ok\nok\n```\n\n```js\nalert()\n```' };
  const block = 'echo ok';
  assert.deepEqual(shellBlocks(agent), [block]);
  assert.equal(shellBlock(agent, block), 'echo ok');
  assert.equal(shellBlock(agent, 'echo ok; pwd'), undefined);
  assert.equal(shellBlock(agent, 'alert()'), undefined);
  assert.equal(shellBlock({ ...agent, hidden: 'rewound' }, block), undefined);
  assert.equal(shellBlock({ ...agent, kind: 'user', by: 'person', mode: 'wait' }, block), undefined);
  assert.equal(shellBlock(undefined, block), undefined);
});

test('phone shell blocks find fenced blocks nested inside lists and blockquotes (#9059)', () => {
  const agent = {
    id: 'm-nested',
    at: 1,
    kind: 'assistant' as const,
    text: '1. Check repo:\n\n   ```bash\n   git status\n   ```\n\n- Check node:\n\n  ```sh\n  node -v\n  ```\n\n> ```bash\n> echo hi\n> ```\n\n    indented-not-fenced',
  };
  assert.deepEqual(shellBlocks(agent), ['git status', 'node -v', 'echo hi']);
  assert.equal(shellBlock(agent, 'git status'), 'git status');
  assert.equal(shellBlock(agent, 'node -v'), 'node -v');
  assert.equal(shellBlock(agent, 'echo hi'), 'echo hi');
});
