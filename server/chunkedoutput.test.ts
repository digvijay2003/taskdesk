// A program's output arrives in pieces that can split a letter in two: the text must come out whole.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-chunked-'));
const { runCommand } = await import('./agentloop.ts');

// Writes "é" (2 bytes) one byte at a time.
const SPLIT = 'const w = (b) => process.stdout.write(Buffer.from([b])); w(0xc3); setTimeout(() => w(0xa9), 300);'; // allow: in the child, so the two bytes arrive apart

test('a command of an agent keeps a letter split across two pieces', async () => {
  const r = await runCommand(process.execPath, ['-e', SPLIT], { cwd: os.tmpdir(), timeoutMs: 20_000 });
  assert.equal(r.out, 'é');
});
