// Rules for .github/workflows and .github/actions that hold for every file, so a copy cannot drift:
// - Node comes from .nvmrc (`node-version-file`), never a version written into one workflow.
// - A server's install-and-update test (install-server.sh on a fresh VM, then smoke-server-upgrade.mjs
//   --disposable-vm) is the one composite action .github/actions/server-upgrade, used by ci.yml and
//   server-upgrade-smoke.yml.
// - A new server installs from one address, https://dreamshift.dev/install.sh, never the old domain's redirect.
// scans: .github/workflows/* .github/actions/** deploy/** hosted/*
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');
const WF = path.join(ROOT, '.github/workflows');
const ACTIONS = path.join(ROOT, '.github/actions');
const read = (f) => readFileSync(f, 'utf8');
const workflows = readdirSync(WF).filter((f) => /\.ya?ml$/.test(f)).map((f) => path.join(WF, f));
const actions = readdirSync(ACTIONS).map((a) => path.join(ACTIONS, a, 'action.yml'));
const rel = (f) => path.relative(ROOT, f);
/** The lines of `text` that are not comments. */
const code = (text) => text.split('\n').filter((l) => !/^\s*#/.test(l));

test('every setup-node takes the version from .nvmrc', () => {
  const bad = [...workflows, ...actions].flatMap((f) => code(read(f)).filter((l) => /^\s*node-version:/.test(l)).map((l) => `${rel(f)}: ${l.trim()}`));
  assert.deepEqual(bad, [], 'use node-version-file: .nvmrc');
});

test('the server upgrade recipe lives once, in .github/actions/server-upgrade', () => {
  const recipe = /install-server\.sh|smoke-server-upgrade\.mjs --disposable-vm/;
  assert.deepEqual(workflows.filter((f) => code(read(f)).some((l) => recipe.test(l))).map(rel), []);
  assert.match(read(path.join(ACTIONS, 'server-upgrade/action.yml')), /install-server\.sh[\s\S]*smoke-server-upgrade\.mjs --disposable-vm/);
  for (const f of ['ci.yml', 'server-upgrade-smoke.yml']) assert.match(read(path.join(WF, f)), /uses: \.\/\.github\/actions\/server-upgrade\n/, f);
});

test('new servers install from https://dreamshift.dev/install.sh', () => {
  const r = spawnSync('git', ['grep', '-n', '-I', '-E', '-e', 'taskdesk\\\\?\\.dev\\\\?/install', '--', '.', ':!scripts/workflow-rules.test.mjs'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(r.status, 1, r.stdout || r.stderr); // git grep: 1 is "no match"
});
