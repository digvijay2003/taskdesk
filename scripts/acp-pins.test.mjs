// scripts/acp-pins.mjs: which version a pin moves to, and what it keeps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareVersions, get, listedBefore, nextPin, npmTarballPackage } from './acp-pins.mjs';

const TODAY = '2026-12-28';
const sha = (c) => c.repeat(64);
const look = (npm = {}) => ({
  npm: async (pkg, v) => npm[`${pkg}@${v}`] ?? null,
  sha256: async (url) => sha(url.includes('arm') || url.includes('aarch64') ? 'b' : 'a'),
});

test('versions compare by their numbers', () => {
  assert.equal(compareVersions('3000.18.13', '3000.18.2'), 1);
  assert.equal(compareVersions('2026.12.04', '2026.12.23'), -1);
  assert.equal(compareVersions('1.0.121', '1.0.121'), 0);
  assert.equal(compareVersions('0.74.1', '0.72.0'), 1);
});

test('only a listing 3 days old counts, the newest of those', () => {
  const h = [
    { date: '2026-12-27T10:00:00Z', sha: 'new' },
    { date: '2026-12-25T00:00:00Z', sha: 'three-days' },
    { date: '2026-12-20T00:00:00Z', sha: 'old' },
  ];
  assert.equal(listedBefore(h, TODAY)?.sha, 'three-days');
  assert.equal(listedBefore(h.slice(0, 1), TODAY), null);
});

test('a binary moves to the registry archive and keeps its command, settings and note', async () => {
  const pin = { version: '3.8.2', published: '2026-12-04', binary: { 'linux-x86_64': { archive: 'https://x/old', sha256: sha('0') } }, cmd: 'kirocli/bin/kiro-cli', settings: { 'a.json': { k: false } }, note: 'n' };
  const entry = { version: '3.14.0', distribution: { binary: {
    'linux-x86_64': { archive: 'https://x/3.14.0/x86_64.tar.gz', sha256: sha('c'), cmd: './kirocli/bin/kiro-cli' },
    'linux-aarch64': { archive: 'https://x/3.14.0/aarch64.tar.gz', cmd: './kirocli/bin/kiro-cli' },
    'darwin-aarch64': { archive: 'https://x/mac', cmd: './kirocli/bin/kiro-cli' },
  } } };
  const r = await nextPin('kiro', pin, { date: '2026-12-22T16:00:00Z', entry }, TODAY, look());
  assert.deepEqual(r.next, {
    ...pin,
    version: '3.14.0',
    published: '2026-12-22',
    binary: { 'linux-x86_64': { archive: 'https://x/3.14.0/x86_64.tar.gz', sha256: sha('c') }, 'linux-aarch64': { archive: 'https://x/3.14.0/aarch64.tar.gz', sha256: sha('b') } },
  });
});

test('a changed command, a missing build or an unpinned agent is left for a person', async () => {
  const pin = { version: '1.0.0', published: '2026-12-01', binary: {}, cmd: 'goose' };
  const listed = (cmd) => ({ date: '2026-12-20T00:00:00Z', entry: { version: '1.1.0', distribution: { binary: { 'linux-x86_64': { archive: 'https://g/1.1.0', cmd } } } } });
  assert.match((await nextPin('goose', pin, listed('./bin/goose'), TODAY, look())).skip, /command/);
  assert.equal((await nextPin('goose', pin, listed('./goose'), TODAY, look())).next.version, '1.1.0');
  assert.match((await nextPin('muse-code', { ...pin, published: null }, listed('./goose'), TODAY, look())).skip, /not pinned yet/);
  assert.match((await nextPin('goose', { ...pin, version: '1.1.0' }, listed('./goose'), TODAY, look())).skip, /up to date/);
  assert.match((await nextPin('goose', pin, null, TODAY, look())).skip, /3 days/);
});

test('an npm agent takes the registry version with npm\'s integrity, published 3 days before', async () => {
  // An adapter package that starts another agent's CLI (pathBins): the CLI's package keeps its own pin.
  const pin = { version: '0.0.35', published: '2026-11-21', npm: [{ package: 'demo-acp', version: '0.0.35', integrity: 'sha512-old' }, { package: 'demo-cli', version: '1.8.0', integrity: 'sha512-cli' }], cmd: 'node_modules/.bin/demo-acp', pathBins: ['demo'] };
  const listed = { date: '2026-12-22T00:00:00Z', entry: { version: '0.0.36', distribution: { npx: { package: 'demo-acp@0.0.36' } } } };
  const r = await nextPin('demo-acp', pin, listed, TODAY, look({ 'demo-acp@0.0.36': { integrity: 'sha512-new', time: '2026-12-21T09:00:00Z' } }));
  assert.deepEqual(r.next.npm, [{ package: 'demo-acp', version: '0.0.36', integrity: 'sha512-new' }, pin.npm[1]]);
  assert.deepEqual(r.next.pathBins, ['demo']);
  const young = await nextPin('demo-acp', pin, listed, TODAY, look({ 'demo-acp@0.0.36': { integrity: 'sha512-new', time: '2026-12-26T09:00:00Z' } }));
  assert.match(young.skip, /less than 3 days/);
  const other = { ...listed, entry: { ...listed.entry, distribution: { npx: { package: 'something-else@1.0.0' } } } };
  assert.match((await nextPin('demo-acp', pin, other, TODAY, look())).skip, /by hand/);
});

test('a binary out of npm platform packages (Grok Build) moves with the wrapper\'s version', async () => {
  const url = (arch, v) => `https://registry.npmjs.org/@xai-official/grok-linux-${arch}/-/grok-linux-${arch}-${v}.tgz`;
  const pin = { version: '1.0.109', published: '2026-12-09', binary: { 'linux-x86_64': { archive: url('x64', '1.0.109'), sha256: sha('0') }, 'linux-aarch64': { archive: url('arm64', '1.0.109'), sha256: sha('0') } }, brotli: 'package/bin/grok.br', cmd: 'grok', note: 'n' };
  assert.equal(npmTarballPackage(url('x64', '1')), '@xai-official/grok-linux-x64');
  const listed = { date: '2026-12-22T00:00:00Z', entry: { version: '1.0.121', distribution: { npx: { package: '@xai-official/grok@1.0.121' } } } };
  const npm = {
    '@xai-official/grok-linux-x64@1.0.121': { integrity: 'sha512-x', tarball: url('x64', '1.0.121'), time: '2026-12-20T00:00:00Z' },
    '@xai-official/grok-linux-arm64@1.0.121': { integrity: 'sha512-a', tarball: url('arm64', '1.0.121'), time: '2026-12-20T00:00:00Z' },
  };
  const r = await nextPin('grok-build', pin, listed, TODAY, look(npm));
  assert.deepEqual(r.next.binary, { 'linux-x86_64': { archive: url('x64', '1.0.121'), sha256: sha('a') }, 'linux-aarch64': { archive: url('arm64', '1.0.121'), sha256: sha('b') } });
  assert.equal(r.next.brotli, pin.brotli);
});

test('a busy answer or a dropped connection is tried again, a missing file is not', async () => {
  const answers = (list) => {
    const calls = [];
    const fetchFn = async (url) => {
      calls.push(url);
      const a = list.shift();
      if (a instanceof Error) throw a;
      return { ok: a < 400, status: a };
    };
    return { calls, opts: { pause: async () => {}, fetchFn } };
  };
  const busy = answers([503, new Error('socket hang up'), 200]);
  assert.equal((await get('https://x/a', {}, busy.opts)).status, 200);
  assert.equal(busy.calls.length, 3);
  const gone = answers([404]);
  await assert.rejects(get('https://x/b', {}, gone.opts), /HTTP 404/);
  assert.equal(gone.calls.length, 1);
  const down = answers([503, 503, 503, 503]);
  await assert.rejects(get('https://x/c', {}, down.opts), /HTTP 503/);
  assert.equal(down.calls.length, 4);
});
