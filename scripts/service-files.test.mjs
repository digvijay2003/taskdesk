import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

test('service files include createRequire targets and their CommonJS dependencies', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'service-files-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'server'));
  fs.mkdirSync(path.join(root, 'helpers'));
  fs.writeFileSync(path.join(root, 'server/index.ts'), `
import { createRequire } from 'node:module';
createRequire(import.meta.url)('../helpers/entry.cjs');
`);
  fs.writeFileSync(path.join(root, 'helpers/entry.cjs'), `require('./leaf.cjs');`);
  fs.writeFileSync(path.join(root, 'helpers/leaf.cjs'), '');

  const script = fileURLToPath(new URL('./service-files.mjs', import.meta.url));
  const output = execFileSync(process.execPath, [script, root], { encoding: 'utf8' });
  assert.deepEqual(output.trim().split(/\r?\n/), [path.join('helpers', 'entry.cjs'), path.join('helpers', 'leaf.cjs')]);
});
