import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COPIES, bundle } from './phonesetup-bundle.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('the phone apps carry the current Create my server files (run: node scripts/phonesetup-bundle.mjs --write)', () => {
  const want = bundle();
  for (const c of COPIES) assert.equal(fs.readFileSync(path.join(root, c), 'utf8'), want, `${c} is out of date: node scripts/phonesetup-bundle.mjs --write`);
});
