// A project's .mcp.json servers that the person approved in Claude Code reach a Dreamshift session in that folder.
// Claude Code's trust rule: ~/.claude/settings.json counts, .claude/settings.local.json only when git does not track it,
// and the checked-in .claude/settings.json only in a folder the person trusted (hasTrustDialogAccepted); a
// disabledMcpjsonServers entry counts from every file.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mcpappr-'));
process.env.HOME = home;
const proj = path.join(home, 'Source', 'app');
fs.mkdirSync(path.join(proj, '.claude'), { recursive: true });
fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
// What Claude Code leaves in ~/.claude.json for the project: empty lists.
const claudeJson = (p: object) => fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: {}, projects: { [proj]: p } }));
claudeJson({ enabledMcpjsonServers: [], disabledMcpjsonServers: [] });
fs.writeFileSync(path.join(proj, '.mcp.json'), JSON.stringify({ mcpServers: { db: { command: 'db-mcp', args: [] } } }));

const mcp = await import('./mcp.ts');

const userSettings = path.join(home, '.claude', 'settings.json');
const shared = path.join(proj, '.claude', 'settings.json');
const local = path.join(proj, '.claude', 'settings.local.json');
const names = () => Object.keys(mcp.allServers(proj));

afterEach(() => {
  for (const f of [userSettings, shared, local]) fs.rmSync(f, { force: true });
  claudeJson({ enabledMcpjsonServers: [], disabledMcpjsonServers: [] });
});

test('a .mcp.json server approved in .claude/settings.local.json (where Claude Code writes it) is in the session', () => {
  fs.writeFileSync(local, JSON.stringify({ enableAllProjectMcpServers: true, enabledMcpjsonServers: ['db'] }));
  assert.deepEqual(names(), ['db']);
});

test('a .mcp.json server approved in ~/.claude/settings.json is in the session', () => {
  fs.writeFileSync(userSettings, JSON.stringify({ enabledMcpjsonServers: ['db'] }));
  assert.deepEqual(names(), ['db']);
});

test('a checked-in .claude/settings.json cannot approve its own servers in an untrusted folder', () => {
  fs.writeFileSync(shared, JSON.stringify({ enableAllProjectMcpServers: true, enabledMcpjsonServers: ['db'] }));
  assert.deepEqual(names(), []);
  claudeJson({ hasTrustDialogAccepted: true });
  assert.deepEqual(names(), ['db']);
});

test('a .claude/settings.local.json that git tracks does not approve', () => {
  const git = (...a: string[]) => execFileSync('git', ['-C', proj, ...a], { stdio: 'ignore' });
  git('init', '-q');
  try {
    fs.writeFileSync(local, JSON.stringify({ enabledMcpjsonServers: ['db'] }));
    git('add', '-f', '.claude/settings.local.json');
    assert.deepEqual(names(), []);
    git('rm', '-q', '--cached', '.claude/settings.local.json');
    assert.deepEqual(names(), ['db']);
  } finally {
    fs.rmSync(path.join(proj, '.git'), { recursive: true, force: true });
  }
});

test('disabledMcpjsonServers in a settings file keeps the server out, also when another file approves every one', () => {
  claudeJson({ enableAllProjectMcpServers: true });
  fs.writeFileSync(local, JSON.stringify({ disabledMcpjsonServers: ['db'] }));
  assert.deepEqual(names(), []);
});

test('an approval in ~/.claude.json still counts; a server approved nowhere stays out', () => {
  assert.deepEqual(names(), []);
  claudeJson({ enabledMcpjsonServers: ['db'] });
  assert.deepEqual(names(), ['db']);
});

test('a folder\'s settings or .mcp.json as a named pipe or a link to a device never blocks the service', { skip: process.platform === 'win32' }, () => {
  fs.writeFileSync(userSettings, JSON.stringify({ enabledMcpjsonServers: ['db'] }));
  fs.symlinkSync('/dev/zero', local);
  const above = path.join(home, 'Source', '.mcp.json');
  assert.equal(spawnSync('mkfifo', [shared, above]).status, 0);
  try {
    // In a child: a read that blocks would hang this process for good.
    const code = `const mcp = await import(${JSON.stringify(path.resolve('server/mcp.ts'))}); console.log(JSON.stringify(Object.keys(mcp.allServers(process.argv[1]))));`;
    const r = spawnSync(process.execPath, ['--import', './server/testenv.ts', '--input-type=module', '-e', code, proj], { encoding: 'utf8', timeout: 10_000, env: { ...process.env, HOME: home } });
    assert.equal(r.signal, null, 'allServers came back');
    assert.deepEqual(JSON.parse(r.stdout), ['db']);
  } finally {
    fs.rmSync(above, { force: true });
  }
});
