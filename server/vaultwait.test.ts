// "Asks you" (vaultmcp.ts, tools.ts): a decision on the phone while a tool call waits for it comes back as that call's
// result, and only then. The message to the agent ("… approved … Call its tools again now.", "… denied …") is for a
// decision nobody waits for any more; sent while the call waits, it tells the agent to run a call again that already ran.
// No Claude Code runs: a message to the agent shows as a chat row of Dreamshift's.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const gw = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    const result = body.method === 'tools/list' ? { tools: [{ name: 'list_issues', annotations: { readOnlyHint: true } }, { name: 'create_issue', annotations: {} }] } : { content: [{ type: 'text', text: `ran ${body.params?.name}` }] };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }));
  });
});
await new Promise<void>((r) => gw.listen(0, '127.0.0.1', r));
const port = (gw.address() as { port: number }).port;
after(() => gw.close());

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-vaultwait-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
const person = { id: 'ann', name: 'Ann', logins: ['ann@example.com'], linuxUser: 'td-ann', admin: false, git: { name: 'Ann', email: 'ann@example.com' }, gateway: { port }, accountOrder: [], allowAgentWake: 'no' };
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person] }));

const v = await import('./vault.ts');
const { until } = await import('./testuntil.ts');
const store = await import('./store.ts');
// Its listeners send the agent the decisions nobody waits for.
await import('./tools.ts');
const { handleVaultMcp, askAhead, _gatewayKey } = await import('./vaultmcp.ts');
_gatewayKey('ann', 'Bearer ann-gateway');
v._reset();
v.setKitAsk('ann', 'linear', true);

const task = () => store.createTask({ prompt: 'p', cwd: dir, model: 'opus', owner: 'ann' });
const told = (taskId: string) => store.getEvents(taskId).flatMap((e) => (e.kind === 'user' && e.by === 'system' ? [e.text] : []));
const pending = (taskId: string) => until('the request', () => v.grantsOf('ann').find((g) => g.taskId === taskId && g.state === 'pending'), 5000);
const call = (taskId: string, tool: string) => handleVaultMcp(taskId, 'linear', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: {} } }) as Promise<{ result?: { isError?: boolean; content: { text: string }[] } }>;

test('a decision while the tool call waits is only its result: no message to call it again', async () => {
  const a = task();
  const ran = call(a.id, 'create_issue');
  v.approve('ann', (await pending(a.id)).id, undefined, undefined);
  assert.equal((await ran).result?.content[0].text, 'ran create_issue');
  // Asked ahead and approved after: nobody waits, so the agent hears it (and by then the call above had its turn).
  const later = task();
  v.approve('ann', askAhead(later.id, 'linear', 'Create the release issue', { write: true }).grant.id, undefined, undefined);
  await until('the message for the request nobody waits for', () => told(later.id).some((t) => t.includes('Call its tools again now')), 5000);
  assert.deepEqual(told(a.id), []);
});
