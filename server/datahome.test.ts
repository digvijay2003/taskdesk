// The data folder's default and its names around the Dreamshift move (server/datahome.ts, docs/dreamshift-paths.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dataDirNames, homeConfig, homeData } from './datahome.ts';
import { movePerson } from '../kit/lib/dreamshift-paths.cjs';

test('homeData and homeConfig: the old folders until they moved, then the new names', () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-datahome-')));
  try {
    assert.equal(homeData(home), path.join(home, '.taskdesk'), 'nothing there: the old name (the move takes it later)');
    fs.mkdirSync(path.join(home, '.taskdesk'));
    fs.mkdirSync(path.join(home, '.config', 'taskdesk'), { recursive: true });
    assert.equal(homeData(home), path.join(home, '.taskdesk'));
    movePerson(home, { env: {} });
    assert.equal(homeData(home), path.join(home, '.dreamshift'));
    assert.equal(homeConfig(home), path.join(home, '.config', 'dreamshift'));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('dataDirNames: as given, real, and the other name of a moved folder', () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-datahome-')));
  try {
    fs.mkdirSync(path.join(home, '.taskdesk'));
    movePerson(home, { env: {} });
    const names = dataDirNames(path.join(home, '.taskdesk'));
    assert.deepEqual(new Set(names), new Set([path.join(home, '.taskdesk'), path.join(home, '.dreamshift')]));
    // The server's folders too, on every OS (path.resolve: a drive on Windows).
    const srv = (n: string) => path.resolve('/srv', n, 'data');
    assert.deepEqual(new Set(dataDirNames(srv('taskdesk'))), new Set([srv('taskdesk'), srv('dreamshift')]));
    assert.ok(dataDirNames(srv('dreamshift')).includes(srv('taskdesk')));
    // Only whole names: a neighbour with the same start is another folder.
    assert.deepEqual(dataDirNames(path.resolve('/srv/taskdesk-shared/x')), [path.resolve('/srv/taskdesk-shared/x')]);
    assert.deepEqual(dataDirNames(path.resolve('/tmp/td-test')), [path.resolve('/tmp/td-test')]);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
