import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { macReadScript, macTrashScript, readMacFile } from './routes/passwords.ts';

test('an import from the computer needs an absolute or ~/ path and a paired computer', async () => {
  for (const bad of ['', 'export.csv', '../x', 'C:x', '/a\nb', 42]) {
    await assert.rejects(readMacFile('td-alice', 't1', bad), /absolute path/);
  }
  await assert.rejects(readMacFile('td-alice', 't1', '~/.taskdesk/mac-guard.json'), /own files/);
  await assert.rejects(readMacFile('td-alice', 't1', '/Users/a/.taskdesk'), /own files/);
  // Its name since the Dreamshift move (docs/dreamshift-paths.md).
  await assert.rejects(readMacFile('td-alice', 't1', '~/.dreamshift/mac-guard.json'), /own files/);
  await assert.rejects(readMacFile('td-alice', 't1', '/Users/a/.dreamshift'), /own files/);
  await assert.rejects(readMacFile('td-alice', 't1', '~/export.csv'), /No (Mac|computer) is paired|not connected/);
});

test('macReadScript and macTrashScript refuse symlinks and symlinked directories pointing at Dreamshift files', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-pwmac-'));
  try {
    const tdDir = path.join(tmp, '.taskdesk');
    const exportsDir = path.join(tmp, 'Downloads');
    fs.mkdirSync(tdDir, { recursive: true });
    fs.mkdirSync(exportsDir, { recursive: true });
    fs.mkdirSync(path.join(tmp, '.Trash'), { recursive: true });

    const secret = path.join(tdDir, 'logins.key');
    fs.writeFileSync(secret, 'TOP-SECRET-KEY\n');
    const plain = path.join(exportsDir, 'passwords.csv');
    fs.writeFileSync(plain, 'name,url,username,password\n');

    // Direct file symlink to ~/.taskdesk/logins.key
    const fileLink = path.join(exportsDir, 'export.csv');
    fs.symlinkSync(secret, fileLink);
    // Directory symlink pointing to ~/.taskdesk
    const dirLink = path.join(exportsDir, 'alias');
    fs.symlinkSync(tdDir, dirLink);

    const run = (script: string) => spawnSync('/bin/sh', ['-c', script], { env: { ...process.env, HOME: tmp }, encoding: 'utf8' });

    // Plain export file reads fine
    const ok = run(macReadScript(plain));
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(ok.stdout, 'name,url,username,password\n');

    // File symlink is refused without leaking content
    const rFileLink = run(macReadScript(fileLink));
    assert.notEqual(rFileLink.status, 0);
    assert.equal(rFileLink.stdout, '');

    // File inside a symlinked directory resolving to .taskdesk is refused
    const rDirLink = run(macReadScript(path.join(dirLink, 'logins.key')));
    assert.equal(rDirLink.status, 4);
    assert.equal(rDirLink.stdout, '');

    // Trash refuses both symlinks and leaves the real Dreamshift key untouched
    assert.notEqual(run(macTrashScript(fileLink)).status, 0);
    assert.equal(run(macTrashScript(path.join(dirLink, 'logins.key'))).status, 4);
    assert.equal(fs.existsSync(secret), true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('after the Dreamshift move the guard refuses ~/.dreamshift, also reached through the old name or a link', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-pwmac-moved-'));
  try {
    // The moved state: ~/.dreamshift is the folder, ~/.taskdesk the move's link to it.
    const dsDir = path.join(tmp, '.dreamshift');
    const exportsDir = path.join(tmp, 'Downloads');
    fs.mkdirSync(dsDir, { recursive: true });
    fs.mkdirSync(exportsDir, { recursive: true });
    fs.mkdirSync(path.join(tmp, '.Trash'), { recursive: true });
    fs.symlinkSync(dsDir, path.join(tmp, '.taskdesk'));
    const secret = path.join(dsDir, 'logins.key');
    fs.writeFileSync(secret, 'TOP-SECRET-KEY\n');
    const dirLink = path.join(exportsDir, 'alias');
    fs.symlinkSync(dsDir, dirLink);

    const run = (script: string) => spawnSync('/bin/sh', ['-c', script], { env: { ...process.env, HOME: tmp }, encoding: 'utf8' });
    for (const p of [secret, '~/.dreamshift/logins.key', '~/.taskdesk/logins.key', path.join(dirLink, 'logins.key')]) {
      const r = run(macReadScript(p));
      assert.equal(r.status, 4, `${p}: ${r.stderr}`);
      assert.equal(r.stdout, '', p);
      assert.equal(run(macTrashScript(p)).status, 4, p);
    }
    assert.equal(fs.readFileSync(secret, 'utf8'), 'TOP-SECRET-KEY\n');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
