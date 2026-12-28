// AI cost on a shared server: an admin sees everyone's rows, but another person's Inbox or assistant chat keeps its
// title to its owner (the admin cannot open that chat either), and no classifier call carries its text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-usagepriv-'));
process.on('exit', () => fs.rmSync(data, { recursive: true, force: true }));
Object.assign(process.env, { TASKDESK_DATA: data, HOME: data, TASKDESK_MODE: 'server', TASKDESK_REPORT_URL: 'off', TASKDESK_PRICES: 'off' });
const { PEOPLE, person } = await import('./testservice.ts');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [...PEOPLE.people.map((p: any) => ({ ...p, admin: false })), person('cat', 'Cat', true)] }));
const store = await import('./store.ts');
const usage = await import('./usagelog.ts');
const { asPerson } = await import('./settings.ts');
const { Router } = await import('./routes/router.ts');
const router = new Router();
(await import('./routes/usage.ts')).register(router);

const get = async (who: string, url: string) => {
  let status = 0;
  const chunks: Buffer[] = [];
  const req: any = Object.assign(Readable.from([]), { method: 'GET', url, headers: {}, socket: {} });
  const res: any = { setHeader() {}, writeHead(s: number) { status = s; return res; }, end(b?: any) { if (b) chunks.push(Buffer.from(b)); return res; }, on() { return res; } };
  await asPerson(who, () => router.handle({ person: who, actor: { kind: 'person', person: who } }, req, res, new URL(url, 'http://x')));
  return { status, body: Buffer.concat(chunks).toString() };
};
const chat = (o: any) => store.createTask({ prompt: 'x', cwd: '/tmp', model: 'opus', owner: 'ann', ...o });
const mail = chat({ channel: 'inbox', title: 'Re: Private mail subject' });
const plain = chat({ title: 'Ordinary chat title' });
fs.mkdirSync(usage.usageDir(), { recursive: true });
fs.writeFileSync(
  path.join(usage.usageDir(), new Date().toISOString().slice(0, 10) + '.jsonl'),
  [mail, plain].map((t: any) => JSON.stringify({ t: Date.now() - 1000, p: 'ann', task: t.id, k: 'task', m: 'claude-opus-5-5', i: 1000, o: 5000, cr: 0, cw: 0 })).join('\n') + '\n',
);

test('an admin does not see the title of another person\'s Inbox chat in AI cost', async () => {
  const admin = (await get('cat', '/api/usage?days=1&report=1')).body;
  assert.ok(!admin.includes('Private mail subject'));
  assert.ok(admin.includes('Ordinary chat title'), 'a normal chat keeps its title for the admin');
});

test('the owner still sees the title of their own Inbox chat', async () => {
  assert.ok((await get('ann', '/api/usage?days=1&report=1')).body.includes('Private mail subject'));
});
