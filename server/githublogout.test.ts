// Sign out of GitHub (POST /api/github/logout in routes/setup.ts, githubLogout in github.ts, kit/lib/github.mjs `logout`):
// the person's own click signs gh out and drops the app's token; an agent is refused and nothing changes. A fake `gh`
// stands in for the GitHub CLI, so no real login is touched: it is first on the PATH (also cleanEnv's, which puts
// $HOME/.local/bin first), gh's config folders point into a temp folder, and the kit refuses a gh login or logout on
// the real config folder inside a test (guardRealGh). The last test checks the real gh login was not touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-gh-logout-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_KIT_HOME = path.join(dir, 'kit');
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.GH_CONFIG_DIR = path.join(dir, 'gh');
process.env.XDG_CONFIG_HOME = path.join(dir, 'config');
delete process.env.GH_TOKEN;
delete process.env.GITHUB_TOKEN;

// The fake GitHub CLI: signed in as alex-demo until `gh auth logout` ran; every call goes to the log.
const bin = path.join(dir, '.local', 'bin');
const log = path.join(dir, 'gh.log');
fs.mkdirSync(bin, { recursive: true });
fs.writeFileSync(log, '');
fs.writeFileSync(
  path.join(bin, 'gh'),
  `#!/bin/sh
echo "$*" >> '${log}'
out() { grep -q 'auth logout' '${log}'; }
case "$1 $2" in
  "auth status") out && { echo 'You are not logged into any GitHub hosts.' >&2; exit 1; }; echo '  ✓ Logged in to github.com account alex-demo (keyring)'; exit 0 ;;
  "auth token") out && exit 1; echo ghu_demo; exit 0 ;;
  "api user") out && exit 1; echo alex-demo; exit 0 ;;
esac
exit 0
`,
  { mode: 0o755 },
);
process.env.PATH = `${bin}:${process.env.PATH}`;

// The real gh login of the user running the tests: it must look the same after this file ran.
const realHosts = path.join(os.userInfo().homedir, '.config', 'gh', 'hosts.yml');
const realBefore = fs.existsSync(realHosts) ? fs.statSync(realHosts).mtimeMs : null;

const tokenFile = path.join(dir, 'kit', 'github-app.json');
fs.mkdirSync(path.dirname(tokenFile), { recursive: true });
fs.writeFileSync(tokenFile, JSON.stringify({ access_token: 'ghu_demo', login: 'alex-demo' }));

const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const { applyAction, loadStored, saveStored } = await import('./setupitems.ts');
const { githubLoginNow } = await import('./github.ts');

const agent: import('./ctx.ts').Ctx = { ...LOCAL_CTX, via: 'task-1' };
const logouts = () => fs.readFileSync(log, 'utf8').split('\n').filter((l) => l.startsWith('auth logout'));

test('an agent cannot sign the person out of GitHub', async () => {
  assert.equal(await githubLoginNow(undefined), 'alex-demo');
  const r = await callApi(agent, 'POST', '/api/github/logout', {});
  assert.equal(r.status, 403);
  assert.match(String((r.body as { error: string }).error), /Only the person/);
  assert.deepEqual(logouts(), []);
  assert.ok(fs.existsSync(tokenFile), 'the token stays');
  // A task's agent known by its actor (a shared server's way) is refused the same.
  const taskAgent: import('./ctx.ts').Ctx = { person: null, actor: { kind: 'agent', taskId: 't-1', person: 'alex' } };
  const viaTool = await callApi(taskAgent, 'POST', '/api/github/logout', {});
  assert.equal(viaTool.status, 403);
  assert.deepEqual(logouts(), []);
});

test('the person\'s own click signs gh out, drops the token and opens the GitHub item again', async () => {
  // Ticked by hand earlier ("I did it"): after the sign-out the page must offer Sign in again.
  saveStored(null, applyAction(loadStored(null), 'github', 'done', 'person'));
  const r = await callApi(LOCAL_CTX, 'POST', '/api/github/logout', {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body, { signedOut: true, login: 'alex-demo', left: [] });
  assert.deepEqual(logouts(), ['auth logout --hostname github.com --user alex-demo']);
  assert.equal(fs.existsSync(tokenFile), false);
  assert.equal(loadStored(null).done.github, undefined);
  // The cached login is forgotten: the next check asks gh again and finds nobody.
  assert.equal(await githubLoginNow(undefined), null);
  const items = (await callApi(LOCAL_CTX, 'GET', '/api/setup-items')).body as { items: { id: string; state: string }[] };
  assert.notEqual(items.items.find((i) => i.id === 'github')?.state, 'done');
});

test('only POST signs out', async () => {
  const r = await callApi(LOCAL_CTX, 'GET', '/api/github/logout');
  assert.notEqual(r.status, 200);
});

test('the real gh login of this user was not touched', () => {
  assert.equal(fs.existsSync(realHosts) ? fs.statSync(realHosts).mtimeMs : null, realBefore);
});
