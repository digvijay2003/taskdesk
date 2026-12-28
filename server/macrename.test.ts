// A paired computer's custom name (macchannel.ts renameMac): cut at 80 characters, never through an emoji.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-macrename-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
// Before the import: the channel reads mac.json once.
fs.writeFileSync(path.join(data, 'mac.json'), JSON.stringify({ all: { ann: [{ id: '2', name: 'ann-mac', pairedAt: 1 }] } }));

const mac = await import('./macchannel.ts');

test('a custom computer name cut at 80 keeps a whole emoji', () => {
  mac.renameMac('ann', '2', `${'a'.repeat(79)}📅`);
  assert.equal(mac.macCustomName('ann', '2'), 'a'.repeat(79));
  mac.renameMac('ann', '2', 'Work MacBook');
  assert.equal(mac.macCustomName('ann', '2'), 'Work MacBook');
});
