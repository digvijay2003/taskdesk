// An "Asks you" key (`taskdesk secret get` in a task): the approval while the read waits is that read's result. The
// agent gets no message about it, and never one that sends it to login_fill.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createECDH } from 'node:crypto';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-secretwait-'));
process.env.TASKDESK_DATA = data;
process.env.TASKDESK_SECRETS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'td-secretwait-store-'));
process.env.TASKDESK_KIT_SECRETS = 'file';
process.env.TASKDESK_CLAUDE = path.join(data, 'no-claude');
const ann = { id: 'ann', name: 'Ann', logins: ['ann@example.com'], linuxUser: 'td-ann', admin: false, git: { name: 'Ann', email: 'ann@example.com' }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' };
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [ann] }));

const s = await import('./secrets.ts');
const sl = await import('./sitelogins.ts');
const sealed = await import('./sealed.ts');
const store = await import('./store.ts');
const authz = await import('./authz.ts');
await import('./tools.ts'); // its listeners message the agent about decisions
const { until } = await import('./testuntil.ts');
const keep = setInterval(() => {}, 1_000);
after(() => clearInterval(keep));

test('approving a key while `taskdesk secret get` waits sends the agent no login_fill message', async () => {
  const phone = createECDH('prime256v1');
  phone.generateKeys();
  const phonePub = phone.getPublicKey().toString('base64');
  sl.setPhoneKey('ann', phonePub, undefined);
  s.putSecret('ann', { name: 'CLOUDFLARE_TOKEN', value: 'cf-example-value' });
  const asks = s.setSecretLevel('ann', 'CLOUDFLARE_TOKEN', 'taskdesk', 'approval');
  const task = store.createTask({ prompt: 'deploy', cwd: data, model: 'opus', owner: 'ann', title: 'Deploy' } as Parameters<typeof store.createTask>[0]);
  const read = s.readSecretFor('ann', 'CLOUDFLARE_TOKEN', 'taskdesk', { by: 'kit', task: task.id, taskKey: authz.mcpTokenFor(task.id), wait: 10_000 });
  const g = await until('the request', () => sl.loginGrantsOf('ann').find((x) => x.taskId === task.id && x.state === 'pending'), 5000);
  const lv = sl.vaultsOf('ann').find((x) => x.slug === asks.vault.slug)!;
  const token = sealed.open(phone.getPrivateKey(), phonePub, lv.sealed!, sealed.aadFor('release', 'ann', asks.vault.slug));
  assert.equal((await sl.approveLogin('ann', g.id, { [asks.vault.slug]: token }, g.rev)).state, 'active');
  assert.deepEqual(await read, { ok: true, value: 'cf-example-value', level: 'approval' });
  const told = store.getEvents(task.id).flatMap((e) => (e.kind === 'user' && e.by === 'system' ? [e.text] : []));
  assert.deepEqual(told, []);
});
