// The package repositories of the Linux desktop app (scripts/linux-repo.mjs, deploy/linux): the repository files the
// packages carry agree with each other, the committed key is the one the release signs with, and apt's index is
// built and signed the way apt reads it. The full path (apt and dnf in containers) is scripts/linux-repo-check.sh.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REPO_KEY, REPO_FILES, archNames, sums } from './desktop-linux.mjs';
import { packageStanza, releaseText, aptRepo, fingerprints } from './linux-repo.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const deploy = (f) => fs.readFileSync(path.join(root, 'deploy', 'linux', f), 'utf8');
const has = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`]).status === 0;

test('archNames maps Node architecture names to Debian, RPM and AppImage names', () => {
  assert.deepEqual(archNames('arm64'), { deb: 'arm64', rpm: 'aarch64', appimage: 'aarch64' });
  assert.deepEqual(archNames('x64'), { deb: 'amd64', rpm: 'x86_64', appimage: 'x86_64' });
});

test('sums returns SHA256SUMS lines with each digest and basename', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-sums-'));
  try {
    const appImage = path.join(dir, 'Taskdesk.AppImage');
    const deb = path.join(dir, 'taskdesk_amd64.deb');
    const appImageBytes = Buffer.from('AppImage test contents\n');
    const debBytes = Buffer.from('deb test contents\n');
    fs.writeFileSync(appImage, appImageBytes);
    fs.writeFileSync(deb, debBytes);
    const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

    assert.equal(sums([appImage, deb]), `${digest(appImageBytes)}  Taskdesk.AppImage\n${digest(debBytes)}  taskdesk_amd64.deb\n`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the repository files point at the key and the places the release publishes to', () => {
  const sources = deploy('taskdesk.sources');
  const debKey = REPO_FILES.deb.find((f) => f.from === 'taskdesk.asc').to;
  assert.match(sources, new RegExp(`^Signed-By: ${debKey}$`, 'm'));
  assert.match(sources, /^URIs: https:\/\/github\.com\/dreamshiftdev\/dreamshift\/releases\/download\/$/m);
  assert.match(sources, /^Suites: desktop\/$/m);
  const repo = deploy('taskdesk.repo');
  const rpmKey = REPO_FILES.rpm.find((f) => f.from === 'taskdesk.asc').to;
  assert.match(repo, new RegExp(`^gpgkey=file://${rpmKey}$`, 'm'));
  assert.match(repo, /^baseurl=https:\/\/taskdesk\.dev\/rpm\/$/m);
  assert.match(repo, /^gpgcheck=1$/m);
  assert.match(repo, /^repo_gpgcheck=1$/m);
  // Only the repository's own file is the person's to change, never the key.
  for (const kind of ['deb', 'rpm']) assert.deepEqual(REPO_FILES[kind].filter((f) => f.conf).map((f) => f.from), [kind === 'deb' ? 'taskdesk.sources' : 'taskdesk.repo']);
});

test('deploy/linux/taskdesk.asc is the signing key REPO_KEY', { skip: !has('gpg') && 'no gpg' }, () => {
  assert.equal(fingerprints(path.join(root, 'deploy', 'linux', 'taskdesk.asc'))[0], REPO_KEY);
  assert.doesNotMatch(deploy('taskdesk.asc'), /PRIVATE KEY/);
});

test('a Packages stanza points into the versioned release with size and hashes', () => {
  const s = packageStanza('Package: taskdesk\nVersion: 0.2.41\nArchitecture: amd64\n', { filename: 'desktop-v0.2.41/taskdesk_amd64.deb', size: 12, sha256: 'a'.repeat(64), md5: 'b'.repeat(32) });
  assert.equal(s, `Package: taskdesk\nVersion: 0.2.41\nArchitecture: amd64\nFilename: desktop-v0.2.41/taskdesk_amd64.deb\nSize: 12\nMD5sum: ${'b'.repeat(32)}\nSHA256: ${'a'.repeat(64)}\n`);
});

test('Release lists every index file with its size and hashes', () => {
  const files = { Packages: Buffer.from('x\n'), 'Packages.gz': Buffer.from('yy') };
  const t = releaseText(files, { suite: 'desktop/', date: new Date('2026-12-06T12:00:00Z') });
  assert.match(t, /^Suite: desktop\/$/m);
  assert.match(t, /^Date: Sun, 06 Dec 2026 12:00:00 UTC$/m);
  const sha = createHash('sha256').update('x\n').digest('hex');
  assert.match(t, new RegExp(`^SHA256:\\n ${sha} +2 Packages\\n`, 'm'));
  assert.match(t, /^MD5Sum:$/m);
});

test('the apt index is signed and names the versioned release', { skip: !(has('gpg') && has('dpkg-deb')) && 'no gpg or dpkg-deb' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-repo-'));
  const env = { ...process.env, GNUPGHOME: path.join(dir, 'g') };
  fs.mkdirSync(env.GNUPGHOME, { mode: 0o700 });
  try {
    assert.equal(spawnSync('gpg', ['--batch', '--passphrase', '', '--quick-gen-key', 'Test', 'ed25519', 'sign', 'never'], { env }).status, 0);
    const key = spawnSync('gpg', ['--with-colons', '--list-keys'], { env, encoding: 'utf8' }).stdout.split('\n').find((l) => l.startsWith('fpr:')).split(':')[9];
    const pkg = path.join(dir, 'pkg');
    fs.mkdirSync(path.join(pkg, 'DEBIAN'), { recursive: true, mode: 0o755 });
    fs.chmodSync(pkg, 0o755);
    fs.chmodSync(path.join(pkg, 'DEBIAN'), 0o755);
    fs.writeFileSync(path.join(pkg, 'DEBIAN', 'control'), 'Package: taskdesk\nVersion: 0.0.1\nArchitecture: amd64\nMaintainer: x <x@example.com>\nDescription: t\n t\n', { mode: 0o644 });
    const deb = path.join(dir, 'taskdesk_amd64.deb');
    assert.equal(spawnSync('dpkg-deb', ['--root-owner-group', '--build', pkg, deb]).status, 0);
    const prev = process.env.GNUPGHOME;
    process.env.GNUPGHOME = env.GNUPGHOME;
    try {
      aptRepo({ debs: [deb], tag: 'desktop-v0.0.1', out: path.join(dir, 'apt'), key });
    } finally {
      if (prev === undefined) delete process.env.GNUPGHOME;
      else process.env.GNUPGHOME = prev;
    }
    const packages = fs.readFileSync(path.join(dir, 'apt', 'Packages'), 'utf8');
    assert.match(packages, /^Filename: desktop-v0\.0\.1\/taskdesk_amd64\.deb$/m);
    assert.match(packages, new RegExp(`^SHA256: ${createHash('sha256').update(fs.readFileSync(deb)).digest('hex')}$`, 'm'));
    const verify = spawnSync('gpg', ['--batch', '--verify', path.join(dir, 'apt', 'InRelease')], { env, encoding: 'utf8' });
    assert.equal(verify.status, 0, verify.stderr);
    assert.match(fs.readFileSync(path.join(dir, 'apt', 'InRelease'), 'utf8'), /Packages\.gz/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
