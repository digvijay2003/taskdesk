// Server Security on a server for one person (no people.json): updated from before it, that person is asked once (#8058).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-guard-single-'));
process.env.TASKDESK_DATA = dir;
process.env.TASKDESK_SECURITY_STATUS = path.join(dir, 'status.json');
process.env.TASKDESK_SECURITY_BROKER_UNIT = path.join(dir, 'broker.path');
fs.writeFileSync(process.env.TASKDESK_SECURITY_BROKER_UNIT, ''); // the root side is installed

const { offerToUpdatedServer } = await import('./securityguard.ts');
const { createTask, getEvents, updateTask } = await import('./store.ts');
const { saveStored } = await import('./setupitems.ts');

test('offerToUpdatedServer: the person of a server for one person gets the card in their setup chat, once', async () => {
  const setup = createTask({ prompt: 'setup', cwd: dir, model: 'm' });
  updateTask(setup.id, { status: 'input' });
  saveStored(null, { skipped: {}, done: { security: { by: 'agent', at: 1 } }, task: setup.id });

  assert.equal(await offerToUpdatedServer(), setup.id);
  assert.equal(getEvents(setup.id).filter((e) => e.kind === 'ask' && e.proposal?.kind === 'security-mode').length, 1);
  assert.equal(await offerToUpdatedServer(), null);
});
