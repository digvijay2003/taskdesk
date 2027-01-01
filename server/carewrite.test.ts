// A care log that cannot be written (#3125): startRepairs runs in tick()'s 30 s timer, where a throw ends the service.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-carewrite-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';

const { startRepairs } = await import('./runner.ts');
const care = await import('./care.ts');

test('an unwritable care log: startRepairs does not throw, the repair stays queued', (t) => {
  const folder = path.join(process.env.TASKDESK_DATA!, 'care');
  fs.mkdirSync(folder, { recursive: true });
  // The repair is for a task that is gone, so startRepairs drops it, which writes the care file.
  const failure = { id: 'f1', task: 'deadbeef', kind: 'run-failed', text: 'x', at: Date.now(), repair: { state: 'queued', at: Date.now() } };
  const file = path.join(folder, '_.json');
  fs.writeFileSync(file, JSON.stringify({ failures: [failure], repairs: {} }));
  // The write fails, as on a full disk.
  const rename = fs.renameSync;
  const blocked = t.mock.method(fs, 'renameSync', (from: fs.PathLike, to: fs.PathLike) => {
    if (String(to) === file) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
    return rename(from, to);
  });

  assert.doesNotThrow(() => startRepairs());
  assert.ok(blocked.mock.calls.some((c) => String(c.arguments[1]) === file), 'the care file was written');
  blocked.mock.restore();
  assert.equal(care.loadCare(null).failures[0].repair?.state, 'queued');
  fs.rmSync(dir, { recursive: true, force: true });
});
