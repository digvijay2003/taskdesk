// A scheduled chat on an SSH place: its gate runs there, in the chat's folder there (runner.ts gated → gateAway,
// places.ts sshGate), where the agent wrote and tried it, not here in this computer's folder (#4657). A place that
// cannot be reached starts no run and counts no check. A chat here keeps its gate here.
// A fake `ssh` on the PATH stands in for the place: its home is a folder of its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-gateplace-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const home = path.join(dir, 'home'); // this computer's home: the person's own checkout is here
const boxHome = path.join(dir, 'box-home'); // the build box's home (the SSH place)
const bin = path.join(dir, 'bin');
for (const d of [home, boxHome, bin, path.join(dir, 'data')]) fs.mkdirSync(d, { recursive: true });
process.env.HOME = home;
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.PATH = `${bin}:${process.env.PATH}`;
// The fake ssh: options up to the host, then the script, run with bash in the box's home. 192.0.2.99 is down.
fs.writeFileSync(path.join(bin, 'ssh'), `#!/bin/bash
while [ $# -gt 0 ] && [ "\${1#-}" != "$1" ]; do case $1 in -o|-R|-L) shift 2;; *) shift;; esac; done
host=$1; shift
echo "$host" >> ${JSON.stringify(path.join(dir, 'ssh.log'))}
if [ "$host" = me@192.0.2.99 ]; then echo "ssh: connect to host 192.0.2.99 port 22: Connection refused" >&2; exit 255; fi
cd ${JSON.stringify(boxHome)} && HOME=${JSON.stringify(boxHome)} exec bash -c "$1"
`, { mode: 0o755 });

const store = await import('./store.ts');
const { savePlace, remoteCwd, getPlace } = await import('./places.ts');
const { gated } = await import('./runner.ts');
const { runGate } = await import('./schedgate.ts');

// The person's checkout here; the place has its own clone at the same path below its home (prepareFolder).
const local = path.join(home, 'models');
fs.mkdirSync(path.join(local, 'out'), { recursive: true });
// Here the flag is there too: a gate that ran here would pass.
fs.writeFileSync(path.join(local, 'out', 'done.flag'), 'a run from last week\n');
const gate = 'test -f out/done.flag && cat out/done.flag && echo "job=$TASKDESK_JOB in $PWD"';

function chat(place?: string) {
  const task = store.createTask({ prompt: 'Train the model on the build box and tell me when it is done', cwd: local, model: 'sonnet', ...(place ? { place } : {}) });
  const job = { id: 'watch01', cron: '*/10 * * * *', prompt: 'Tell me the result of the training run.', gate, fresh: true, nextRunAt: Date.now() };
  store.updateTask(task.id, { busy: false, status: 'input', pending: 'reply', workflow: { jobs: [job] } });
  return { id: task.id, job };
}

/** One tick's gate: what started (the run's note) and how often the gate ran here. */
async function tick(c: { id: string; job: Parameters<typeof gated>[1] }) {
  const launched: string[] = [];
  let here = 0;
  await gated(store.getTask(c.id)!, c.job, async (...a: Parameters<typeof runGate>) => (here++, runGate(...a)), (_id, _job, note) => void launched.push(note));
  const job = store.getTask(c.id)!.workflow!.jobs[0];
  return { launched, here, skips: job.skips ?? 0, checked: job.lastCheckAt ?? null };
}

test('the gate of a chat on an SSH place runs there, in the chat\'s folder there', async () => {
  const box = savePlace({ name: 'Build box', ssh: 'me@192.0.2.40', home: boxHome });
  const there = await remoteCwd(getPlace(box.id), local);
  fs.mkdirSync(path.join(there, 'out'), { recursive: true });
  const c = chat(box.id);

  // The training run on the box has not ended yet: the gate there says no (exit 1), although the flag is here.
  const quiet = await tick(c);
  assert.deepEqual([quiet.launched.length, quiet.here, quiet.skips], [0, 0, 1]);
  assert.ok(quiet.checked);

  // Now it has: the run starts with what the gate printed there.
  fs.writeFileSync(path.join(there, 'out', 'done.flag'), 'loss 0.031\n');
  const done = await tick(c);
  assert.equal(done.launched.length, 1);
  assert.equal(done.here, 0);
  assert.match(done.launched[0], /loss 0\.031/);
  assert.ok(done.launched[0].includes(`job=watch01 in ${there}`), done.launched[0]);
});

test('a place that cannot be reached starts no run and counts no check', async () => {
  const down = savePlace({ name: 'Old box', ssh: 'me@192.0.2.99', home: boxHome });
  const c = chat(down.id);
  const r = await tick(c);
  assert.deepEqual([r.launched.length, r.here, r.skips, r.checked], [0, 0, 0, null]);
});

test('a chat here keeps its gate here', async () => {
  const r = await tick(chat());
  assert.equal(r.here, 1);
  assert.equal(r.launched.length, 1);
  assert.match(r.launched[0], /a run from last week/);
});
