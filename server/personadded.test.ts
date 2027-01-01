// A person added in Settings › Team while the service runs gets what everyone else got at its start, with no restart:
// their kit's link to the vaults (#4750) and their server browser (#4329), both through people.ts onPersonAdded.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { person } from './testservice.ts';
import { until } from './testuntil.ts';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'td-personadded-'));
const people = (...ids: string[]) => fs.writeFileSync(path.join(TMP, 'people.json'), JSON.stringify({ people: ids.map((id, i) => person(id, id, i === 0)) }));
people('ann');
// A stand-in for sudo and the run-as wrapper: logs each kit run and answers like a kit without a link.
const runs = path.join(TMP, 'kit-runs.log');
const sudo = path.join(TMP, 'sudo');
fs.writeFileSync(sudo, `#!/bin/sh\necho "$*" >> '${runs}'\ncat >/dev/null\necho ""\n`, { mode: 0o755 });
Object.assign(process.env, {
  TASKDESK_DATA: TMP,
  TASKDESK_RUNAS_SUDO: sudo,
  TASKDESK_KIT_LINK: 'on',
  TASKDESK_SECRETS_MOVE: 'off',
  // The profile and its endpoint count here, not the Chrome: a stand-in that ends at once does.
  TASKDESK_BROWSER_HOST: '0',
  TASKDESK_BROWSER_BIN: process.execPath,
});
const { browserUp, hasProfile, startBrowsers, stopBrowsers } = await import('./browser.ts');
const { reloadPeopleLive, renamePerson } = await import('./people.ts');
const { startSecretMoves } = await import('./secretmigrate.ts');
after(async () => {
  await stopBrowsers();
  fs.rmSync(TMP, { recursive: true, force: true });
});

const linked = (id: string) => (fs.existsSync(runs) ? fs.readFileSync(runs, 'utf8') : '').split('\n').filter((l) => l.includes(` td-${id} `) && l.includes('secret link --stdin')).length;

test('people added while the service runs get their kit link and server browser at once; the others are left alone', async () => {
  startSecretMoves(5270);
  await startBrowsers();
  await until('Ann is set up at the start', () => linked('ann') === 1 && hasProfile('ann'));

  // Settings › Team › Add, twice: root writes the person into people.json, the service reads it again (invites.ts).
  people('ann', 'bob');
  assert.equal(reloadPeopleLive(), true);
  people('ann', 'bob', 'cara');
  assert.equal(reloadPeopleLive(), true);
  for (const id of ['bob', 'cara']) await until(`${id} gets a kit link and a server browser`, () => linked(id) === 1 && hasProfile(id) && browserUp(id), 5_000);
  assert.equal(linked('ann'), 1, 'the kits already there are not run again');

  // Root adds dave, and the service's own write (Ann renames herself) reads the file before the add's status says done.
  people('ann', 'bob', 'cara', 'dave');
  assert.ok(renamePerson('ann', 'Ann B'));
  await until('dave gets a kit link and a server browser', () => linked('dave') === 1 && hasProfile('dave'), 5_000);

  // Read again with nobody new: no hook runs (they run inside the read), so nothing runs twice.
  assert.equal(reloadPeopleLive(), true);
  for (const id of ['ann', 'bob', 'cara', 'dave']) assert.equal(linked(id), 1);
});
