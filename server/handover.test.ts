// A task that moved to another provider and back (a usage limit sent it to Antigravity, then a Claude account had room
// again) starts a new Claude session with the conversation so far. It never hands the other engine's session id to
// Claude Code as --resume ("No conversation found with session ID", 8 Dec 2026), also when runTurn copied the task
// before (the automatic model's route).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './testuntil.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-handover-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
// The Claude Code binary: writes its arguments down and ends without a session.
const argv = path.join(dir, 'argv');
const fake = path.join(dir, 'claude');
fs.writeFileSync(fake, `#!/bin/sh\nprintf '%s\\n' "$@" > '${argv}'\nexit 1\n`, { mode: 0o755 });
process.env.TASKDESK_CLAUDE = fake;

const store = await import('./store.ts');
const { send } = await import('./runner.ts');

for (const route of [null, { pick: 'opus' as const }]) {
  test(`back on Claude from another engine: a new session, not --resume of the other one (route: ${route ? 'auto' : 'none'})`, async () => {
    fs.rmSync(argv, { force: true });
    const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', ...(route ? { route } : {}) });
    store.addEvent(t.id, { kind: 'user', text: 'Merge the Care PR', by: 'person', mode: 'continue' });
    store.updateTask(t.id, { sessionId: 'agy-session-1', sessionProvider: 'antigravity', status: 'input', pending: null });
    void send(t.id, 'Continue where you stopped.', 'continue', 'system');
    await until('claude started', () => fs.existsSync(argv) && fs.readFileSync(argv, 'utf8').length > 0);
    const args = fs.readFileSync(argv, 'utf8');
    assert.doesNotMatch(args, /agy-session-1/, 'the Antigravity session id never reaches Claude Code');
    assert.doesNotMatch(args, /--resume/);
    await until('turn ended', () => !store.getTask(t.id)?.busy);
  });
}
