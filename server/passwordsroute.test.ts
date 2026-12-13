// Settings › Passwords' API (routes/passwords.ts) for the setup agent: on a yes on its card it makes the person's first
// vault itself (no UI needed), but what removes or weakens one stays the person's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-pwroute-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.TASKDESK_SECRETS_DIR = path.join(dir, 'secrets');
process.env.TASKDESK_MODE = 'server';
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const { getSettings } = await import('./settings.ts');
const { SETUP_ITEMS } = await import('./setupitems.ts');

const agent: import('./ctx.ts').Ctx = { ...LOCAL_CTX, via: 'task-1' };

test('the setup agent turns Passwords on and makes the first vault, at the picked level, through the API alone', async () => {
  assert.equal((await callApi(agent, 'POST', '/api/settings', { features: { passwords: true } })).status, 200);
  assert.equal(getSettings(null).features.passwords, true);
  // The card's level comes from `phone`: without the phone app a vault that asks cannot be made (the call says so).
  const before = (await callApi(agent, 'GET', '/api/passwords')).body as { available: boolean; phone: boolean; vaults: unknown[] };
  assert.equal(before.available, true);
  assert.equal(before.phone, false);
  const asks = await callApi(agent, 'POST', '/api/passwords/vault', { name: 'Cards', level: 'approval' });
  assert.equal(asks.status, 400);
  assert.match(String((asks.body as { error: string }).error), /phone/);
  // The person picked "Fills at once" on the card.
  const made = await callApi(agent, 'POST', '/api/passwords/vault', { name: 'Agents', level: 'free' });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const slug = (made.body as { vault: { slug: string; level: string } }).vault.slug;
  assert.equal((made.body as { vault: { level: string } }).vault.level, 'free');
  const page = (await callApi(agent, 'GET', '/api/passwords')).body as { vaults: { slug: string }[] };
  assert.deepEqual(page.vaults.map((v) => v.slug), [slug]);
  // It adds into it...
  assert.equal((await callApi(agent, 'POST', '/api/passwords/item', { slug, title: 'Example', urls: ['https://example.com'], username: 'bot@example.com', password: 'x-1-y-2-z-3' })).status, 200);
  // ...but deleting, renaming, a lower level and revealing stay the person's.
  for (const [what, body] of [['delete-vault', { slug }], ['rename', { slug, name: 'Mine' }], ['level', { slug, level: 'free' }], ['reveal', { slug, id: 'x' }]] as const)
    assert.equal((await callApi(agent, 'POST', `/api/passwords/${what}`, body)).status, 403, what);
});

test("an agent makes only the first vault; more are the person's", async () => {
  const again = await callApi(agent, 'POST', '/api/passwords/vault', { name: 'More', level: 'free' });
  assert.equal(again.status, 403);
  assert.match(String((again.body as { error: string }).error), /vault already \(Agents\)/);
  assert.equal((await callApi(LOCAL_CTX, 'POST', '/api/passwords/vault', { name: 'Mine', level: 'free' })).status, 200);
  assert.equal((await callApi(agent, 'POST', '/api/passwords/vault', { name: 'Third', level: 'free' })).status, 403);
});

test('the setup step lets the person pick the level, asks for a small export and trashes it after the import', () => {
  const how = SETUP_ITEMS.find((i) => i.id === 'logins')!.agent.how;
  assert.match(how, /ask_user/);
  assert.match(how, /GET \/api\/passwords`: `phone`/);
  assert.match(how, /"Asks you each time \(Recommended\)" \(level "approval"/);
  assert.match(how, /"Fills at once" \(level "free"/);
  assert.match(how, /never level free without their pick/);
  assert.match(how, /Why the phone app comes up/);
  assert.match(how, /Each option gets a `description` of one whole sentence/);
  assert.match(how, /only the logins agents need/);
  assert.match(how, /POST \/api\/settings` with `\{features: \{passwords: true\}\}/);
  assert.match(how, /POST \/api\/passwords\/vault/);
  assert.match(how, /\{slug, macPath, deleteAfter: true\}/);
  assert.ok(SETUP_ITEMS.find((i) => i.id === 'logins')!.manual.steps.some((s) => s.includes('always listed')));
});

test('deleteAfter only touches a file on the computer: an uploaded file has nothing to trash', async () => {
  const csv = Buffer.from('name,url,username,password\nShop,https://shop.example.com,demo@example.com,demo-Pass-1\n').toString('base64');
  const r = await callApi(agent, 'POST', '/api/passwords/import', { slug: 'agents', fileName: 'chrome.csv', data: csv, format: 'chrome-csv', deleteAfter: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((r.body as { added: number }).added, 1);
  assert.equal((r.body as { trashed?: boolean }).trashed, undefined);
});
