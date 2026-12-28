// An agent's own sign-in check (Kiro: `whoami`) that cannot start, is killed or prints past the cap is an error with
// its own words, not "Not signed in" (acpprobe.ts probeNow). A check that ends by itself with an error code still
// means "Not signed in", whatever it prints, and so does one that exits 0 with the words its spec names (Devin).
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-acpprobe-signin-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
fs.mkdirSync(process.env.TASKDESK_DATA, { recursive: true });
process.env.TASKDESK_MOBILE = '0';
delete process.env.TASKDESK_MODE;
// Node itself stands in for kiro-cli (runs the same on every platform); the "sign-in check" is a script for it.
process.env.TASKDESK_ACP_KIRO_BIN = process.execPath;

const { probe, forgetProbe } = await import('./acpprobe.ts');
const { agentSpec } = await import('./acpagents.ts');
after(() => fs.rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
  process.env.TASKDESK_ACP_KIRO_BIN = process.execPath;
  forgetProbe('kiro');
});

const kiro = agentSpec('kiro')!;
const script = (s: string) => ['-e', s];
const check = (s: string) => ({ ...kiro, status: script(s) });

test('a sign-in check that cannot start is an error, not a sign-out', async () => {
  process.env.TASKDESK_ACP_KIRO_BIN = path.join(dir, 'no-such-kiro-cli');
  const r = await probe(check('process.exit(0)'), null);
  assert.equal(r.ok, false);
  assert.ok(!r.signedOut, 'a check that never ran is not "Not signed in"');
  assert.match(r.error ?? '', /not installed/);
});

test('a sign-in check that exits 0 but says signed out (signedOutText) is a sign-out', async () => {
  const out = { ...check("console.log('Not logged in.'); console.log('  Credentials path: /x'); process.exit(0)"), signedOutText: /^Not logged in/m };
  const r = await probe(out, null);
  assert.equal(r.ok, false);
  assert.equal(r.signedOut, true);
  assert.equal(r.error, 'Not logged in.');
});
