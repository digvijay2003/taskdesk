// The server's default name, "<name>'s server" (servername.ts). Each case runs in its own node process with its own
// data folder, because the mode and people.json are read when the modules load.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Runs the probe with these files in a fresh data folder and this env; returns what it prints. */
function probe(env: Record<string, string>, files: Record<string, unknown> = {}): Record<string, string> {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-servername-'));
  for (const [f, v] of Object.entries(files)) fs.writeFileSync(path.join(data, f), JSON.stringify(v));
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(TASKDESK_|CLAUDE_CODE_OAUTH_TOKEN)/.test(k)));
  const code = `
const n = await import('./servername.ts');
const p = await import('./places.ts');
console.log(JSON.stringify({ en: n.serverLabel('en'), de: n.serverLabel('de'), place: p.MAC.name, spread: { ...p.MAC }.name, list: p.listPlaces()[0].name }));
`;
  const r = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', code], {
    cwd: here,
    env: { ...clean, TASKDESK_DATA: data, TASKDESK_ACCOUNT_USAGE: 'off', ...env } as NodeJS.ProcessEnv,
    encoding: 'utf8',
  });
  fs.rmSync(data, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout) as Record<string, string>;
}

const person = (id: string, name: string, admin: boolean, port: number) => ({
  id,
  name,
  logins: [`${id}@example.com`],
  linuxUser: `td-${id}`,
  admin,
  git: { name, email: `${id}@example.com` },
  gateway: { port },
  accountOrder: [],
  allowAgentWake: 'notify',
});

test('a server is named after the name given in the welcome tour, in English and German, everywhere it is read', () => {
  const r = probe({ TASKDESK_MODE: 'server' }, { 'settings.json': { name: 'Alex', onboardedAt: 1 } });
  assert.deepEqual(r, { en: "Alex's server", de: "Alex' Server", place: "Alex's server", spread: "Alex's server", list: "Alex's server" });
});

test('an existing server with the old automatic host name gets the new name: nothing is stored, it is read each time', () => {
  // A settings file from before (no server name field anywhere): the label follows the person's name.
  const r = probe({ TASKDESK_MODE: 'server' }, { 'settings.json': { name: 'Bea' }, 'places.json': [{ id: 'build', name: 'Build box', ssh: 'ci@build.example.com' }] });
  assert.equal(r.place, "Bea's server");
  assert.notEqual(r.place, os.hostname());
});

test('a login or service name is no name: "Your server"', () => {
  for (const name of ['root', 'Dreamshift', 'admin']) {
    const r = probe({ TASKDESK_MODE: 'server' }, { 'settings.json': { name } });
    assert.equal(r.en, 'Your server', name);
    assert.equal(r.de, 'Dein Server', name);
  }
});

test('a shared server is named after the person who set it up (the first admin), not the viewer', () => {
  const people = [person('cleo', 'Cleo', false, 7001), person('dana', 'Dana', true, 7002), person('eli', 'Eli', true, 7003)];
  const r = probe({ TASKDESK_MODE: 'server' }, { 'people.json': { people }, 'settings.json': { name: 'Root' } });
  assert.equal(r.en, "Dana's server");
});

test('outside server mode the machine stays "This computer"', () => {
  const r = probe({}, { 'settings.json': { name: 'Alex' } });
  assert.equal(r.en, 'This computer');
  assert.equal(r.place, 'This computer');
});

test('German after s, ß, x, z has no extra s: "Max\' Server"', () => {
  const r = probe({ TASKDESK_MODE: 'server' }, { 'settings.json': { name: 'Max' } });
  assert.equal(r.de, "Max' Server");
  assert.equal(r.en, "Max's server");
});
