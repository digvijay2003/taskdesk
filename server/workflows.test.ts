// Workflows: what a turn after a restart says about runs that came due.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-workflows-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
fs.mkdirSync(process.env.TASKDESK_DATA, { recursive: true });

const { whileWorked } = await import('./runner.ts');

test('after a restart, a scheduled run that came due is not called the person\'s message', () => {
  const t = { owner: undefined, workflow: { jobs: [{ id: 'j', cron: '*/5 * * * *', prompt: 'Inbox watch run: check mail.', nextRunAt: 0 }] } };
  assert.equal(whileWorked(t, [], 'Alex'), '');
  const both = whileWorked(t, ['Inbox watch run: check mail.', 'Skip Claremont'], 'Alex');
  assert.match(both, /Alex wrote while you worked:\nSkip Claremont/);
  assert.match(both, /A scheduled run of this chat came due while you worked:\nInbox watch run/);
  assert.doesNotMatch(whileWorked(t, ['Inbox watch run: check mail.'], 'Alex'), /Alex wrote/);
});

