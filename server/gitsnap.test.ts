import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KEEP_SNAPSHOTS, parseRestore, parseSnapshot, pruneScript, restoreScript, snapshotRefs, snapshotScript } from './gitsnap.ts';

const sh = (script: string, cwd = os.tmpdir()) => execFileSync('bash', ['-c', script], { cwd, encoding: 'utf8' });
const git = (dir: string, ...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' } }).trim();

function repo() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-snap-')));
  git(dir, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, '.gitignore'), 'secret.env\nbuild/\n');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\n');
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src', 'b.ts'), 'export const b = 1;\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  return dir;
}

test('a snapshot keeps tracked and untracked files, never touches HEAD, the index or the files', () => {
  const dir = repo();
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\nTWO\n'); // changed, not staged
  fs.writeFileSync(path.join(dir, 'new.md'), 'draft\n'); // untracked
  fs.writeFileSync(path.join(dir, 'secret.env'), 'KEY=1\n'); // ignored
  git(dir, 'add', 'a.txt');
  const headBefore = git(dir, 'rev-parse', 'HEAD');
  const statusBefore = git(dir, 'status', '--porcelain');
  const snap = parseSnapshot(sh(snapshotScript(path.join(dir, 'src'), 'task1', 1000)));
  assert.ok(snap);
  assert.equal(snap.top, dir);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), headBefore);
  assert.equal(git(dir, 'status', '--porcelain'), statusBefore, 'index and files as they were');
  assert.equal(git(dir, 'rev-parse', `${snapshotRefs('task1')}/1000`), snap.commit);
  const files = git(dir, 'ls-tree', '-r', '--name-only', snap.commit).split('\n');
  assert.deepEqual(files.sort(), ['.gitignore', 'a.txt', 'new.md', 'src/b.ts']);
  assert.equal(git(dir, 'show', `${snap.commit}:a.txt`), 'one\nTWO');
});

test('restore: changed and deleted files come back, new files go, ignored files and HEAD stay', () => {
  const dir = repo();
  fs.writeFileSync(path.join(dir, 'keep-untracked.md'), 'mine\n');
  const snap = parseSnapshot(sh(snapshotScript(dir, 't2', 1)))!;
  // The agent works: edits, deletes, adds, and builds into an ignored folder.
  fs.writeFileSync(path.join(dir, 'a.txt'), 'changed\n');
  fs.rmSync(path.join(dir, 'src', 'b.ts'));
  fs.rmSync(path.join(dir, 'keep-untracked.md'));
  fs.writeFileSync(path.join(dir, 'added.ts'), 'x\n');
  fs.mkdirSync(path.join(dir, 'build'));
  fs.writeFileSync(path.join(dir, 'build', 'out.js'), 'bundle\n');
  fs.writeFileSync(path.join(dir, 'with space.txt'), 'y\n');
  git(dir, 'add', 'added.ts');
  git(dir, 'commit', '-q', '-m', 'agent commit');
  const head = git(dir, 'rev-parse', 'HEAD');

  const preview = parseRestore(sh(restoreScript(snap.top, snap.commit, true)));
  assert.equal(preview.canRewind, true);
  assert.deepEqual(preview.filesChanged!.sort(), ['a.txt', 'added.ts', 'keep-untracked.md', 'src/b.ts', 'with space.txt']);
  assert.ok(preview.insertions! > 0 && preview.deletions! > 0);
  assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'changed\n', 'a dry run changes nothing');

  const done = parseRestore(sh(restoreScript(snap.top, snap.commit, false)));
  assert.equal(done.canRewind, true);
  assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'one\ntwo\n');
  assert.equal(fs.readFileSync(path.join(dir, 'src', 'b.ts'), 'utf8'), 'export const b = 1;\n');
  assert.equal(fs.readFileSync(path.join(dir, 'keep-untracked.md'), 'utf8'), 'mine\n');
  assert.equal(fs.existsSync(path.join(dir, 'added.ts')), false);
  assert.equal(fs.existsSync(path.join(dir, 'with space.txt')), false);
  assert.equal(fs.readFileSync(path.join(dir, 'build', 'out.js'), 'utf8'), 'bundle\n', 'ignored files are never touched');
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head, 'HEAD stays');
  // Nothing differs any more.
  assert.deepEqual(parseRestore(sh(restoreScript(snap.top, snap.commit, true))).filesChanged, []);
});

test('restore: files the snapshot\'s .gitignore files ignored stay, also when the agent rewrote or removed them', () => {
  const rewrite = (dir: string) => fs.writeFileSync(path.join(dir, '.gitignore'), 'dist/\n');
  const remove = (dir: string) => ['.gitignore', 'src/.gitignore'].forEach((f) => fs.rmSync(path.join(dir, f)));
  for (const agent of [rewrite, remove]) {
    const dir = repo();
    // Files only this computer has: a secret, a build, and one a nested .gitignore (not committed) ignores.
    fs.writeFileSync(path.join(dir, 'secret.env'), 'KEY=only-copy\n');
    fs.mkdirSync(path.join(dir, 'build'));
    fs.writeFileSync(path.join(dir, 'build', 'out.js'), 'bundle\n');
    fs.writeFileSync(path.join(dir, 'src', '.gitignore'), '*.local\n');
    fs.writeFileSync(path.join(dir, 'src', 'dev.local'), 'mine\n');
    const snap = parseSnapshot(sh(snapshotScript(dir, 't-ign', 1)))!;
    agent(dir);
    fs.writeFileSync(path.join(dir, 'a.txt'), 'changed by the agent\n'); // another size: a same-size edit in the same second can hide from git's stat cache
    fs.writeFileSync(path.join(dir, 'made.ts'), 'x\n');

    const preview = parseRestore(sh(restoreScript(snap.top, snap.commit, true)));
    const gitignores = agent === remove ? ['.gitignore', 'src/.gitignore'] : ['.gitignore'];
    assert.deepEqual(preview.filesChanged!.sort(), [...gitignores, 'a.txt', 'made.ts'].sort(), 'the dialog counts no ignored file');
    assert.equal(parseRestore(sh(restoreScript(snap.top, snap.commit, false))).canRewind, true);
    assert.equal(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8'), 'secret.env\nbuild/\n');
    assert.equal(fs.readFileSync(path.join(dir, 'src', '.gitignore'), 'utf8'), '*.local\n');
    assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'one\ntwo\n');
    assert.equal(fs.existsSync(path.join(dir, 'made.ts')), false, 'a file made since then still goes');
    assert.equal(fs.readFileSync(path.join(dir, 'secret.env'), 'utf8'), 'KEY=only-copy\n', `${agent.name}: an ignored secret stays`);
    assert.equal(fs.readFileSync(path.join(dir, 'build', 'out.js'), 'utf8'), 'bundle\n', `${agent.name}: an ignored folder stays`);
    assert.equal(fs.readFileSync(path.join(dir, 'src', 'dev.local'), 'utf8'), 'mine\n', `${agent.name}: a nested .gitignore counts too`);
    assert.deepEqual(parseRestore(sh(restoreScript(snap.top, snap.commit, true))).filesChanged, []);
  }
});

test('no git checkout, a gone snapshot, and pruning', () => {
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'td-nogit-'));
  assert.equal(parseSnapshot(sh(snapshotScript(plain, 't3'))), null);
  const dir = repo();
  assert.equal(parseRestore(sh(restoreScript(dir, 'a'.repeat(40), true))).canRewind, false);
  assert.match(parseRestore(sh(restoreScript(dir, 'a'.repeat(40), true))).error!, /gone/);
  assert.throws(() => restoreScript(dir, 'HEAD; rm -rf /', false));
  for (let i = 1; i <= KEEP_SNAPSHOTS + 3; i++) sh(snapshotScript(dir, 't3', i));
  const refs = () => git(dir, 'for-each-ref', '--format=%(refname)', `${snapshotRefs('t3')}/`).split('\n').filter(Boolean);
  assert.equal(refs().length, KEEP_SNAPSHOTS, 'only the newest stay');
  assert.ok(!refs().includes(`${snapshotRefs('t3')}/1`) && refs().includes(`${snapshotRefs('t3')}/${KEEP_SNAPSHOTS + 3}`));
  sh(pruneScript(dir, 't3'));
  assert.deepEqual(refs(), []);
  // A login shell's own lines around the answer are skipped.
  assert.deepEqual(parseSnapshot(`Welcome!\r\nTDSNAP ok ${'b'.repeat(40)} /x y\r\n`), { commit: 'b'.repeat(40), top: '/x y' });
  assert.deepEqual(parseRestore('TDSNAP n a.txt\r\nTDSNAP stat 1 2\r\nTDSNAP done\r\n'), { canRewind: true, filesChanged: ['a.txt'], insertions: 1, deletions: 2 });
});
