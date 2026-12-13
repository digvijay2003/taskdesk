// Startup safety for tasks.json (server/store.ts): corrupt JSON must be preserved as tasks.json.broken-<ts> rather
// than silently overwritten on the next save, and non-ENOENT read errors must refuse to start empty.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const STORE = fileURLToPath(new URL('./store.ts', import.meta.url));

function runStore(dataDir: string, code: string) {
  return spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    env: { ...process.env, TASKDESK_DATA: dataDir, TASKDESK_MOBILE: '0' },
    encoding: 'utf8',
  });
}

test('corrupt tasks.json is preserved as tasks.json.broken-* before any subsequent write', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-storeload-'));
  try {
    const corrupt = '[{"id":"11111111","title":"Important task"';
    fs.writeFileSync(path.join(dir, 'tasks.json'), corrupt);
    const r = runStore(
      dir,
      `import * as store from ${JSON.stringify(STORE)};
       const before = store.listTasks().length;
       store.createTask({ prompt: 'new', cwd: ${JSON.stringify(dir)}, model: 'm' });
       store.flushTasks();
       console.log(JSON.stringify({ before, after: store.listTasks().length }));`,
    );
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout.trim()), { before: 0, after: 1 });
    assert.match(r.stderr, /tasks\.json\.broken-/);
    const backups = fs.readdirSync(dir).filter((f) => f.startsWith('tasks.json.broken-'));
    assert.equal(backups.length, 1, `expected one .broken backup, found: ${fs.readdirSync(dir)}`);
    assert.equal(fs.readFileSync(path.join(dir, backups[0]), 'utf8'), corrupt);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('non-array tasks.json is preserved as tasks.json.broken-* instead of crashing or silently wiping', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-storeload-'));
  try {
    const wrong = '{"not":"an-array"}';
    fs.writeFileSync(path.join(dir, 'tasks.json'), wrong);
    const r = runStore(
      dir,
      `import * as store from ${JSON.stringify(STORE)};
       console.log(store.listTasks().length);`,
    );
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), '0');
    const backups = fs.readdirSync(dir).filter((f) => f.startsWith('tasks.json.broken-'));
    assert.equal(backups.length, 1);
    assert.equal(fs.readFileSync(path.join(dir, backups[0]), 'utf8'), wrong);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('unreadable tasks.json throws on startup instead of starting empty and wiping the file', (t) => {
  if (process.getuid?.() === 0) return t.skip('root ignores chmod 000');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-storeload-'));
  const file = path.join(dir, 'tasks.json');
  const original = '[{"id":"keep-me","title":"Do not lose"}]';
  try {
    fs.writeFileSync(file, original);
    fs.chmodSync(file, 0o000);
    const r = runStore(
      dir,
      `import * as store from ${JSON.stringify(STORE)};
       console.log(store.listTasks().length);`,
    );
    assert.notEqual(r.status, 0, 'expected non-zero exit when tasks.json cannot be read');
    assert.match(r.stderr, /tasks\.json could not be read/);
    fs.chmodSync(file, 0o600);
    assert.equal(fs.readFileSync(file, 'utf8'), original);
  } finally {
    try { fs.chmodSync(file, 0o600); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('missing tasks.json (ENOENT) starts cleanly with an empty list', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-storeload-'));
  try {
    const out = execFileSync(
      process.execPath,
      ['--input-type=module', '-e', `import * as store from ${JSON.stringify(STORE)}; console.log(store.listTasks().length);`],
      { env: { ...process.env, TASKDESK_DATA: dir, TASKDESK_MOBILE: '0' }, encoding: 'utf8' },
    );
    assert.equal(out.trim(), '0');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('corrupt task-commands.json is preserved as task-commands.json.broken-* and tasks keep commandsRef across restarts', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-storeload-'));
  try {
    const task = {
      id: '11111111',
      title: 'Existing',
      prompt: 'hi',
      cwd: dir,
      model: 'm',
      status: 'input',
      busy: false,
      createdAt: 1,
      updatedAt: 1,
      commandsRef: 'abc123ref',
    };
    const corrupt = '{"abc123ref":[{"name":"review"';
    fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify([task]));
    fs.writeFileSync(path.join(dir, 'task-commands.json'), corrupt);

    // First startup + flush: moves corrupt file aside, keeps commandsRef, does not write an empty {}.
    const r1 = runStore(
      dir,
      `import * as store from ${JSON.stringify(STORE)};
       const t = store.getTask('11111111');
       store.updateTask('11111111', { title: 'Run 1' });
       store.flushTasks();
       console.log(JSON.stringify({ ref: t && t.commandsRef, cmds: t && t.commands }));`,
    );
    assert.equal(r1.status, 0, r1.stderr);
    assert.deepEqual(JSON.parse(r1.stdout.trim()), { ref: 'abc123ref' });
    assert.match(r1.stderr, /task-commands\.json\.broken-/);
    const backups = fs.readdirSync(dir).filter((f) => f.startsWith('task-commands.json.broken-'));
    assert.equal(backups.length, 1, `expected one .broken backup, found: ${fs.readdirSync(dir)}`);
    assert.equal(fs.readFileSync(path.join(dir, backups[0]), 'utf8'), corrupt);
    assert.equal(fs.existsSync(path.join(dir, 'task-commands.json')), false);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'tasks.json'), 'utf8'))[0].commandsRef, 'abc123ref');

    // Second restart + flush: commandsRef is still preserved without dropping.
    const r2 = runStore(
      dir,
      `import * as store from ${JSON.stringify(STORE)};
       const t = store.getTask('11111111');
       store.updateTask('11111111', { title: 'Run 2' });
       store.flushTasks();
       console.log(JSON.stringify({ ref: t && t.commandsRef }));`,
    );
    assert.equal(r2.status, 0, r2.stderr);
    assert.deepEqual(JSON.parse(r2.stdout.trim()), { ref: 'abc123ref' });
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'tasks.json'), 'utf8'))[0].commandsRef, 'abc123ref');

    // Third restart after restoring valid task-commands.json: original commands resolve again, and newly saved commands work.
    fs.writeFileSync(path.join(dir, 'task-commands.json'), JSON.stringify({ abc123ref: [{ name: 'review', description: 'Review PR' }] }));
    const r3 = runStore(
      dir,
      `import * as store from ${JSON.stringify(STORE)};
       const t = store.getTask('11111111');
       const n = store.createTask({ prompt: 'second', cwd: ${JSON.stringify(dir)}, model: 'm' });
       store.updateTask(n.id, { commands: [{ name: 'deploy', description: 'Deploy' }] });
       store.flushTasks();
       console.log(JSON.stringify({ restored: t && t.commands, createdId: n.id }));`,
    );
    assert.equal(r3.status, 0, r3.stderr);
    const out3 = JSON.parse(r3.stdout.trim());
    assert.deepEqual(out3.restored, [{ name: 'review', description: 'Review PR' }]);

    // Fourth restart verifies newly saved commands persisted cleanly alongside restored ones.
    const r4 = runStore(
      dir,
      `import * as store from ${JSON.stringify(STORE)};
       console.log(JSON.stringify({
         first: store.getTask('11111111')?.commands,
         second: store.getTask(${JSON.stringify(out3.createdId)})?.commands,
       }));`,
    );
    assert.equal(r4.status, 0, r4.stderr);
    assert.deepEqual(JSON.parse(r4.stdout.trim()), {
      first: [{ name: 'review', description: 'Review PR' }],
      second: [{ name: 'deploy', description: 'Deploy' }],
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('non-object task-commands.json is preserved as task-commands.json.broken-* without dropping commandsRef', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-storeload-'));
  try {
    const task = {
      id: '22222222',
      title: 'Existing',
      prompt: 'hi',
      cwd: dir,
      model: 'm',
      status: 'input',
      busy: false,
      createdAt: 1,
      updatedAt: 1,
      commandsRef: 'keep456',
    };
    const wrong = '["not-an-object"]';
    fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify([task]));
    fs.writeFileSync(path.join(dir, 'task-commands.json'), wrong);
    const r = runStore(
      dir,
      `import * as store from ${JSON.stringify(STORE)};
       const t = store.getTask('22222222');
       console.log(JSON.stringify({ ref: t && t.commandsRef }));`,
    );
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout.trim()), { ref: 'keep456' });
    assert.match(r.stderr, /task-commands\.json\.broken-/);
    const backups = fs.readdirSync(dir).filter((f) => f.startsWith('task-commands.json.broken-'));
    assert.equal(backups.length, 1);
    assert.equal(fs.readFileSync(path.join(dir, backups[0]), 'utf8'), wrong);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('unreadable task-commands.json fails startup instead of silently overwriting it', { skip: process.getuid?.() === 0 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-storeload-'));
  const file = path.join(dir, 'task-commands.json');
  try {
    const original = '{"abc":[{"name":"review"}]}';
    fs.writeFileSync(path.join(dir, 'tasks.json'), '[]');
    fs.writeFileSync(file, original);
    fs.chmodSync(file, 0o000);
    const r = runStore(
      dir,
      `import * as store from ${JSON.stringify(STORE)};
       console.log(store.listTasks().length);`,
    );
    assert.notEqual(r.status, 0, 'expected non-zero exit when task-commands.json cannot be read');
    assert.match(r.stderr, /task-commands\.json could not be read/);
    fs.chmodSync(file, 0o600);
    assert.equal(fs.readFileSync(file, 'utf8'), original);
  } finally {
    try { fs.chmodSync(file, 0o600); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
