// A new Bot's folder: under ~/.dreamshift once the home moved, else ~/.taskdesk (server/botdatadir.ts, docs/bots.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { botDataDirFor } from './botdatadir.ts';
import { botDirOf } from '../web/botdir.ts';
import { movePerson } from '../kit/lib/dreamshift-paths.cjs';

const tmpHome = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-botdatadir-')));

test('a new Bot goes under ~/.dreamshift only once the home moved; the old name in every other state', () => {
  const home = tmpHome();
  try {
    const here = { owner: undefined, place: undefined };
    assert.equal(botDataDirFor(here, home), '.taskdesk', 'nothing there yet: the old name, so the move takes the folder along');
    fs.mkdirSync(path.join(home, '.taskdesk'));
    assert.equal(botDataDirFor(here, home), '.taskdesk', 'not moved yet');
    fs.mkdirSync(path.join(home, '.dreamshift'));
    assert.equal(botDataDirFor(here, home), '.taskdesk', 'both real folders (the new name was taken): the old one stays in use');
    fs.rmdirSync(path.join(home, '.dreamshift'));
    movePerson(home, { env: {} });
    assert.ok(fs.lstatSync(path.join(home, '.taskdesk')).isSymbolicLink(), 'the move left the old name as a link');
    assert.equal(botDataDirFor(here, home), '.dreamshift', 'moved: the new name');
    assert.equal(botDataDirFor({ place: 'mac' }, home), '.dreamshift', 'the place of this machine');
    assert.equal(botDataDirFor({ place: 'other-computer' }, home), '.taskdesk', 'another place: its agent makes the folder in a home this machine cannot see');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('botDirOf names the folder under the data folder it is given, the old name by default', () => {
  assert.equal(botDirOf('CI Keeper!', 'abcdef12', '.dreamshift'), '~/.dreamshift/bots/ci-keeper-abcdef');
  assert.equal(botDirOf('CI Keeper!', 'abcdef12', '.taskdesk'), '~/.taskdesk/bots/ci-keeper-abcdef');
  assert.equal(botDirOf('CI Keeper!', 'abcdef12'), '~/.taskdesk/bots/ci-keeper-abcdef');
});
