// A provider's own name (providers.ts addProvider) at its 40-character limit, never split through an emoji.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-providername-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const { addProvider, updateProvider } = await import('./providers.ts');

test('a provider name cut at 40 characters keeps a whole emoji', () => {
  const p = addProvider({ kind: 'ollama', name: `${'a'.repeat(39)}📅`, baseUrl: 'http://127.0.0.1:11434' });
  assert.equal(p.name, 'a'.repeat(39));
});

test('renaming a provider keeps a whole emoji at 40 characters', () => {
  const p = addProvider({ kind: 'ollama', name: 'Rename me', baseUrl: 'http://127.0.0.1:11435' });
  const u = updateProvider(p.id, { name: `${'b'.repeat(39)}📅` });
  assert.equal(u.name, 'b'.repeat(39));
});
