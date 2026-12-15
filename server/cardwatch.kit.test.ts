// A derived card watch for `taskdesk add <name>` of a connector that needs a key, through the real kit (#3726). The kit
// saves the connector before it asks for the key, and its status gives a key connector no state of its own, so
// Connectors shows it `ok` with "Key missing". The card waits for the key. Real: ask_user, the runner's watchDeps (the
// kit's status as Sam, his key store), checkWatches and the kit. Fake: sudo and the run-as wrapper (as in
// runner.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const KIT = path.resolve(import.meta.dirname, '../kit/bin/taskdesk');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-cardwatch-kit-'));
const data = path.join(dir, 'data');
const homes = path.join(dir, 'homes');
const work = path.join(dir, 'work');
for (const d of [data, work, path.join(homes, 'td-sam')]) fs.mkdirSync(d, { recursive: true });
for (const k of ['GH_TOKEN', 'ANTHROPIC_API_KEY', 'TASKDESK_KIT_HOME', 'TASKDESK_SOCKET', 'TASKDESK_ADMIN_SOCKET']) delete process.env[k];
process.env.TASKDESK_DATA = data;
process.env.TASKDESK_SECRETS_DIR = path.join(dir, 'secrets');
process.env.HOME = dir;
process.env.TASKDESK_PEOPLE_HOME = homes;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
// The kit keeps its own entries in a file in Sam's home, also on macOS (not in the Keychain).
process.env.TASKDESK_KIT_SECRETS = 'file';
// Fake sudo and run-as wrapper: mode `kit` runs the real kit as Sam (HOME = his home), nothing else runs.
fs.writeFileSync(path.join(dir, 'sudo'), `#!/bin/bash\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n`, { mode: 0o755 });
fs.writeFileSync(
  path.join(dir, 'taskdesk-as'),
  `#!/bin/bash
cmd=$1; shift
[ "$cmd" = stop ] && exit 0
user=$1 mode=$2; shift 3
while [ $# -gt 0 ] && [ "$1" != -- ]; do shift; done; shift
if [ "$mode" = kit ]; then HOME="${homes}/$user" TASKDESK_KIT_SECRETS=file exec '${process.execPath}' '${KIT}' "$@" </dev/null; fi
echo "no $mode here" >&2; exit 1
`,
  { mode: 0o755 },
);
process.env.TASKDESK_RUNAS_SUDO = path.join(dir, 'sudo');
process.env.TASKDESK_RUNAS_WRAPPER = path.join(dir, 'taskdesk-as');
fs.writeFileSync(
  path.join(data, 'people.json'),
  JSON.stringify({ people: [{ id: 'sam', name: 'Sam', logins: ['sam@example.com'], linuxUser: 'td-sam', admin: true, git: { name: 'Sam', email: 'sam@example.com' }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'notify' }] }),
);

const store = await import('./store.ts');
const { taskdeskTools } = await import('./tools.ts');
const { watchDeps } = await import('./runner.ts');
const { checkWatches } = await import('./cardwatch.ts');
const { putSecret } = await import('./secrets.ts');

process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

test('a `taskdesk add linear` card closes once LINEAR_API_KEY is stored, not when the kit saved the connector', async () => {
  const t = store.createTask({ prompt: 'Connect Linear', cwd: work, model: 'opus', owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
  store.updateTask(t.id, { lastMode: 'wait', status: 'working' });
  const args = { question: 'Add the Linear connector', context: 'Run this; it asks for your Linear API key.', commands: [{ label: 'Add Linear', command: 'taskdesk add linear' }] };
  // The chat names the command first (ask_user refuses a card whose command the person never saw).
  store.addEvent(t.id, { kind: 'text', role: 'assistant', text: `Run: ${args.commands[0].command}` } as never);
  const askUser = taskdeskTools(t.id, () => ({}) as never).find((x: { name: string }) => x.name === 'ask_user')!;
  let r = await askUser.handler(args);
  if (r.isError) r = await askUser.handler(args);
  assert.notEqual(r.isError, true, r.content[0].text);
  const card = store.getEvents(t.id).filter((e: { kind: string }) => e.kind === 'ask').pop() as { watch?: { derived?: unknown } };
  assert.deepEqual(card.watch?.derived, { connectors: ['linear'] });

  const notes: string[] = [];
  // The first round sees no connector yet without asking the kit, so the read after the kit ran is a fresh one (the
  // runner keeps a person's read for a few seconds).
  let added = false;
  const deps = { ...watchDeps, connectors: (id: string) => (added ? watchDeps.connectors!(id) : Promise.resolve([])), through: (_t: string, _a: unknown, note: string) => void notes.push(note) };
  const now = Date.now();
  await checkWatches(deps, now);
  assert.equal(notes.length, 0);

  // Sam runs the card's command: the kit saves the connector, then stops at the key prompt (no terminal here).
  execFileSync(process.execPath, [KIT, 'add', 'linear'], { env: { HOME: path.join(homes, 'td-sam'), PATH: process.env.PATH!, TASKDESK_KIT_SECRETS: 'file' }, input: '', stdio: ['pipe', 'pipe', 'pipe'] });
  added = true;
  await checkWatches(deps, now + 11_000);
  assert.deepEqual((await watchDeps.connectors!(t.id))?.find((c) => c.name === 'linear'), { name: 'linear', state: 'ok', keys: ['LINEAR_API_KEY'] });
  assert.deepEqual(notes, [], 'the card closed while LINEAR_API_KEY was never stored');

  // Sam types the key: it is in his key store now, and the card closes.
  putSecret('sam', { name: 'LINEAR_API_KEY', value: 'x-not-a-real-key' });
  await checkWatches(deps, now + 22_000);
  assert.equal(notes.length, 1);
  assert.match(notes[0], /Sam stored a new key for the connector `linear` \(`LINEAR_API_KEY`;/);
});
