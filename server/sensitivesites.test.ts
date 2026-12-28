// The list of sensitive sites (browser.ts sensitiveStatus/setSensitive): on a shared server only an admin of that moment
// changes it, by the one admin rule (people.ts adminOnServer); a member, nobody, or an admin made a member may not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-sensitive-sites-'));
const data = path.join(dir, 'data');
fs.mkdirSync(data, { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_BROWSER = 'off';
const person = (id: string, admin: boolean) => ({ id, name: id, linuxUser: `td-${id}`, admin, git: { name: id, email: `${id}@example.com` }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann', true), person('bob', false)] }));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

const { sensitiveStatus, setSensitive } = await import('./browser.ts');
const { reloadPeople, setAdmin } = await import('./people.ts');
const ctx = (p: string | null) => ({ person: p, actor: p ? { kind: 'person' as const, person: p } : { kind: 'system' as const } });

test('only an admin of that moment may change the sensitive sites; on a server for one person that person', () => {
  assert.equal(sensitiveStatus(ctx('ann')).canEditSites, true);
  assert.equal(sensitiveStatus(ctx('bob')).canEditSites, false);
  assert.equal(sensitiveStatus(ctx(null)).canEditSites, false, 'nobody signed in');
  assert.equal(sensitiveStatus(ctx('gone')).canEditSites, false, 'someone not in people.json');
  assert.throws(() => setSensitive(ctx('bob'), { sites: ['example.com'] }), /Only an admin/);
  assert.deepEqual(setSensitive(ctx('ann'), { sites: ['example.com'] }).sites, ['example.com']);
  assert.ok(setAdmin('ann', false));
  assert.equal(sensitiveStatus(ctx('ann')).canEditSites, false, 'an admin made a member');
  // A server for one person (no people.json): that person may, as before.
  fs.rmSync(path.join(data, 'people.json'));
  reloadPeople();
  assert.equal(sensitiveStatus(ctx(null)).canEditSites, true, 'a server for one person');
});
