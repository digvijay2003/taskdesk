// Terminals do not outlive their pane or their task: no client attached for the grace period, or the task archived
// or deleted, kills the shell (single-user here; multiplayer adds stopping its unit, see runner.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-terminal-'));
process.env.TASKDESK_DATA = dir;
process.env.SHELL = '/bin/bash';
const { openTerminal, attachTerminal, killTerminal, runningTerminals, setTerminalGrace } = await import('./terminal.ts');
const store = await import('./store.ts');

/** A stand-in for the pane's WebSocket. */
class FakeSocket extends EventEmitter {
  send() {}
  close() {
    this.emit('close');
  }
}
const ws = () => new FakeSocket() as unknown as import('ws').WebSocket & FakeSocket;

/** Opens `sleep` in a terminal; resolves when it exits. */
function sleeper(taskId?: string) {
  let id = '';
  const exited = new Promise<number>((resolve) => {
    id = openTerminal({ cwd: dir, taskId, command: 'sleep 30', onExit: (code) => resolve(code) });
  });
  return { id, exited };
}
const within = <T>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`still running after ${ms} ms`)), ms))]);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('a terminal no pane attaches to is killed after the grace period', async () => {
  setTerminalGrace(200);
  const t = sleeper();
  assert.ok(runningTerminals().includes(t.id));
  await within(t.exited, 10_000);
  assert.ok(!runningTerminals().includes(t.id));
});

test('closing the pane kills the terminal after the grace period; reattaching in time keeps it', async () => {
  setTerminalGrace(400);
  const t = sleeper();
  const a = ws();
  attachTerminal(t.id, a);
  await wait(600); // attached: the grace period does not run
  assert.ok(runningTerminals().includes(t.id));
  a.close();
  await wait(150);
  const b = ws();
  attachTerminal(t.id, b); // reattached within the grace period (app reload)
  await wait(600);
  assert.ok(runningTerminals().includes(t.id), 'a reattached terminal keeps running');
  b.close();
  await within(t.exited, 10_000);
});

test('archiving or deleting a task kills its terminals, not those of other tasks', async () => {
  setTerminalGrace(60_000);
  const mk = () => store.createTask({ prompt: 'p', cwd: dir, model: 'm', createdBy: { kind: 'person', person: 'x' } } as Parameters<typeof store.createTask>[0]);
  const archived = mk();
  const deleted = mk();
  const other = mk();
  const a = sleeper(archived.id);
  const d = sleeper(deleted.id);
  const o = sleeper(other.id);
  store.updateTask(archived.id, { status: 'input' }); // any other change leaves it running
  await wait(200);
  assert.ok(runningTerminals(archived.id).includes(a.id));
  store.updateTask(archived.id, { status: 'archived', pending: null });
  store.deleteTask(deleted.id);
  await within(Promise.all([a.exited, d.exited]), 10_000);
  assert.deepEqual(runningTerminals(other.id), [o.id]);
  killTerminal(o.id);
  await within(o.exited, 10_000);
});

test('the requester can attach to an account sign-in terminal', async () => {
  const { openAccountTerminal } = await import('./routes/accounts.ts');
  const { canAttachTerminal } = await import('./authz.ts');
  const requester = { person: 'alice', actor: { kind: 'person' as const, person: 'alice' } };
  const id = openAccountTerminal(requester, { cwd: dir, command: 'true' });
  assert.equal(canAttachTerminal(requester, id), true);
  assert.equal(canAttachTerminal({ person: 'bob', actor: { kind: 'person', person: 'bob' } }, id), false);
});
