// clipboard_set (TAS-225): the rules (target device, refusals, mask) and the tool end to end: the live message to the
// one window in use, the phone's poll, a push when nobody uses Dreamshift, the activity row and the person's switch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-clip-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const clip = await import('./clipboard.ts');
const store = await import('./store.ts');
const { dreamshiftTools } = await import('./tools.ts');
const { saveSettings } = await import('./settings.ts');
const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const { secretIn } = await import('../kit/lib/memstore.mjs');

const none = () => null;
const T0 = Date.now();

test('pickTarget: a window used just now, else the open phone app, else a window used lately, else a push', () => {
  const w = (at: number, client = 'a', device: 'desktop' | 'web' = 'desktop') => ({ client, device, person: null, at });
  assert.deepEqual(clip.pickTarget([w(T0 - 5_000)], T0 - 1_000, T0), { kind: 'window', client: 'a', device: 'desktop' }, 'typed in the desktop app 5 s ago: there, even with the phone open');
  assert.deepEqual(clip.pickTarget([w(T0 - 60_000)], T0 - 2_000, T0), { kind: 'phone' }, 'the phone is open and the window was quiet for a minute');
  assert.deepEqual(clip.pickTarget([w(T0 - 60_000, 'b', 'web')], undefined, T0), { kind: 'window', client: 'b', device: 'web' });
  assert.deepEqual(clip.pickTarget([w(T0 - 60_000, 'old'), w(T0 - 10_000, 'new', 'web')], undefined, T0), { kind: 'window', client: 'new', device: 'web' }, 'the newest window wins');
  assert.deepEqual(clip.pickTarget([w(T0 - 5 * 60_000)], T0 - 60_000, T0), { kind: 'push' }, 'nobody uses Dreamshift now');
  assert.deepEqual(clip.pickTarget([], undefined, T0), { kind: 'push' });
});

test('clipProblem: text only, a size limit, never a vault secret or something that looks like a key', () => {
  assert.equal(clip.clipProblem('git push origin main', [], secretIn), null);
  assert.equal(clip.clipProblem('two\nlines\tand a tab', [], secretIn), null);
  assert.match(clip.clipProblem('', [], secretIn) ?? '', /empty/);
  assert.match(clip.clipProblem(42, [], secretIn) ?? '', /empty/);
  assert.match(clip.clipProblem('x'.repeat(clip.CLIP_MAX + 1), [], secretIn) ?? '', /at most/);
  assert.equal(clip.clipProblem('ü'.repeat(clip.CLIP_MAX / 2), [], secretIn), null, 'exactly the limit in bytes');
  assert.match(clip.clipProblem('a\u0000b', [], secretIn) ?? '', /plain text/);
  assert.match(clip.clipProblem('hunter2-correct-horse', ['hunter2-correct-horse'], none) ?? '', /vault/);
  assert.match(clip.clipProblem('My password is hunter2-correct-horse ok', ['hunter2-correct-horse'], none) ?? '', /vault/, 'inside other text too');
  assert.match(clip.clipProblem(' 482913 ', ['482913'], none) ?? '', /vault/, 'an SMS code on its own');
  assert.equal(clip.clipProblem('Call me at 4829 13', ['482913'], none), null);
  assert.match(clip.clipProblem('ghp_abcdefghijklmnopqrstuvwxyz0123456789', [], secretIn) ?? '', /GitHub token/); // private-scan: allow fake token for the secret check
  assert.match(clip.clipProblem('-----BEGIN OPENSSH PRIVATE KEY-----\nabc', [], secretIn) ?? '', /private key/); // private-scan: allow fake key header for the secret check
  assert.match(clip.clipProblem(['sk', 'Ab3_Cd4-Ef5_Gh6-Ij7_Kl'].join('-'), [], secretIn) ?? '', /API key/, 'a LiteLLM proxy key: sk- and 22 characters');
  assert.equal(clip.clipProblem('pip install sk-learn-style-estimators-everywhere', [], secretIn), null, 'prose with sk- and no digit');
});

test('maskClip never shows the text: short text nothing, longer text its first four characters', () => {
  assert.equal(clip.maskClip('123456'), '••• (6 characters)');
  assert.equal(clip.maskClip('x'), '••• (1 character)');
  assert.equal(clip.maskClip('Hello Anna, thanks for the call'), 'Hell… (31 characters)');
  assert.equal(clip.maskClip('  Reply\nsecond line goes here'), 'Repl… (29 characters)');
});

test('clipRow says where the text went and, once copied, on which device', () => {
  const base = { text: 'Hello Anna, thanks for the call', note: 'Reply to Anna' };
  assert.equal(clip.clipRow({ ...base, target: { kind: 'window', client: 'a', device: 'desktop' } }), 'Clipboard: sent to the desktop app: Reply to Anna: Hell… (31 characters)');
  assert.match(clip.clipRow({ ...base, target: { kind: 'window', client: 'a', device: 'web' } }), /Copy waits in your browser/);
  assert.match(clip.clipRow({ ...base, target: { kind: 'phone' } }), /sent to your phone/);
  assert.match(clip.clipRow({ ...base, target: { kind: 'push' } }), /notification/);
  // A long note is cut at 80 without half an emoji.
  assert.match(clip.clipRow({ ...base, note: `${'n'.repeat(79)}📅tail`, target: { kind: 'push' } }), new RegExp(`${'n'.repeat(79)}: `));
  assert.equal(clip.clipRow({ ...base, target: { kind: 'push' }, copied: { at: 1, on: 'android' } }), 'Copied to your clipboard on the Android phone: Reply to Anna: Hell… (31 characters)');
});

test('pendingClip: the newest one nobody copied; a window keeps its own clip for a few seconds; gone after 15 minutes', () => {
  clip.resetClipboard();
  const a = clip.addClip({ person: null, taskId: 't', text: 'one', target: { kind: 'push' } }, T0);
  assert.equal(clip.pendingClip(null, T0 + 1)?.id, a.id);
  const b = clip.addClip({ person: null, taskId: 't', text: 'two', target: { kind: 'window', client: 'w', device: 'desktop' } }, T0 + 2);
  assert.equal(clip.pendingClip(null, T0 + 3)?.id, a.id, "the desktop window's clip is not offered elsewhere at once");
  assert.equal(clip.pendingClip(null, T0 + 2 + clip.WINDOW_OWN)?.id, b.id, 'not copied after a while: any device may offer it');
  clip.markCopied(b.id, null, 'desktop', T0 + 4);
  assert.equal(clip.pendingClip(null, T0 + 2 + clip.WINDOW_OWN)?.id, a.id);
  assert.equal(clip.pendingClip(null, T0 + clip.CLIP_TTL + 10), null);
});

test('one person never gets another person\'s clips', () => {
  clip.resetClipboard();
  const c = clip.addClip({ person: 'alice', taskId: 't', text: 'for alice', target: { kind: 'push' } });
  assert.equal(clip.pendingClip('bob'), null);
  assert.equal(clip.getClip(c.id, 'bob'), null);
  assert.equal(clip.markCopied(c.id, 'bob', 'web'), null);
  assert.equal(clip.pendingClip('alice')?.id, c.id);
});

const toolOf = (taskId: string) => dreamshiftTools(taskId, () => ({ ask: null, done: null }) as never).find((t) => t.name === 'clipboard_set')!;
const live: Record<string, unknown>[] = [];
store.onChange((m) => {
  if ((m as { type?: string }).type === 'clipboard') live.push(m as Record<string, unknown>);
});

test('the tool sends the text to the desktop window in use, adds a masked activity row, and the copy updates it', async () => {
  clip.resetClipboard();
  live.length = 0;
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  clip.noteWindowUse('win-1', 'desktop', null);
  const r = await toolOf(t.id).handler({ text: 'git push origin clipboard-set', note: 'Push command' });
  assert.equal(r.isError, undefined, r.content[0].text);
  assert.match(r.content[0].text, /desktop app/);
  assert.equal(live.length, 1);
  assert.equal(live[0].client, 'win-1');
  assert.equal(live[0].text, 'git push origin clipboard-set');
  const row = store.getEvents(t.id).find((e) => e.kind === 'activity' && e.act === 'clipboard') as { id: string; text: string };
  assert.ok(row, 'an activity row');
  assert.ok(!row.text.includes('origin'), 'the row never shows the text');
  assert.equal(row.text, 'Clipboard: sent to the desktop app: Push command: git … (29 characters)');
  const agent = await callApi({ ...LOCAL_CTX, via: t.id }, 'POST', `/api/clipboard/${live[0].id}/copied`, { on: 'desktop' });
  assert.equal(agent.status, 403, "an agent's api call: the person's apps only");
  assert.equal((await callApi({ ...LOCAL_CTX, via: t.id }, 'POST', '/api/settings/clipboard', { on: true })).status, 403, 'an agent never flips the switch');
  assert.equal((await callApi(LOCAL_CTX, 'POST', `/api/clipboard/${live[0].id}/copied`, { on: 'desktop' })).status, 200);
  const copied = store.getEvents(t.id).find((e) => e.kind === 'activity' && e.act === 'clipboard') as { text: string };
  assert.equal(copied.text, 'Copied to your clipboard on the desktop app: Push command: git … (29 characters)');
});

test('routes: the person\'s app reports the copy, reads pending clips and flips the switch; an agent may not', async () => {
  clip.resetClipboard();
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  const tool = await toolOf(t.id).handler({ text: 'A longer text for the phone' });
  assert.match(tool.content[0].text, /notification/, 'nobody uses Dreamshift now: a push');
  const call = (method: 'GET' | 'POST', url: string, body?: Record<string, unknown>) => callApi(LOCAL_CTX, method, url, body) as Promise<{ status: number; body: any }>;
  const pending = await call('GET', '/api/clipboard');
  assert.equal(pending.status, 200);
  assert.equal(pending.body.clip.text, 'A longer text for the phone');
  assert.equal((await call('POST', `/api/clipboard/${pending.body.clip.id}/copied`, { on: 'iphone' })).status, 200);
  const row = store.getEvents(t.id).find((e) => e.kind === 'activity' && e.act === 'clipboard') as { text: string };
  assert.equal(row.text, 'Copied to your clipboard on the iPhone: A lo… (27 characters)');
  assert.equal((await call('GET', '/api/clipboard')).body.clip, null);
  assert.equal((await call('POST', '/api/settings/clipboard', { on: false })).body.clipboard, false);
  const off = await toolOf(t.id).handler({ text: 'anything' });
  assert.equal(off.isError, true);
  assert.match(off.content[0].text, /turned the clipboard off/);
  saveSettings({ clipboard: true });
});

test('the tool refuses secrets and binary data', async () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  const key = await toolOf(t.id).handler({ text: 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz' }); // private-scan: allow fake key for the secret check
  assert.equal(key.isError, true);
  assert.match(key.content[0].text, /API key/);
  assert.equal((await toolOf(t.id).handler({ text: 'a\u0007b' })).isError, true);
});

test('the phone listener lets the phone apps read and copy clips and set the switch, nothing more', async () => {
  const { allowed } = await import('./mobile.ts');
  assert.equal(allowed('GET', ['api', 'clipboard']), true);
  assert.equal(allowed('GET', ['api', 'clipboard', 'abc']), true);
  assert.equal(allowed('POST', ['api', 'clipboard', 'abc', 'copied']), true);
  assert.equal(allowed('POST', ['api', 'settings', 'clipboard']), true);
  assert.equal(allowed('POST', ['api', 'clipboard', 'here']), false, 'the phone is seen by its own requests');
  assert.equal(allowed('DELETE', ['api', 'clipboard', 'abc']), false);
});
