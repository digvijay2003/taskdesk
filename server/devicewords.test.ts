// Device words (CLAUDE.md, "Rules"): on a server, an agent whose person has no Mac paired (Windows, Linux, only the
// phone) hears of no Mac at all, so its cards say "your computer", never "Run this on your Mac?".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-devicewords-'));
fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_MOBILE = '0';

const { agentAppend, orchestratorSystem } = await import('./prompts.ts');

test('no paired Mac: the server prompt names no Mac and no Mac tools', () => {
  const p = agentAppend('Ann', { computer: null });
  assert.doesNotMatch(p, /run_on_mac|cua_mac|browser_mac/);
  assert.match(p, /your computer/);
  assert.doesNotMatch(p, /Ann's Mac/);
});

test('a paired Mac: the Mac tools are named', () => {
  assert.match(agentAppend('Ann', { computer: 'mac' }), /run_on_mac/);
});

test('a paired Windows PC: run_on_mac, no Mac-only tools', () => {
  const p = agentAppend('Ann', { computer: 'windows' });
  assert.match(p, /run_on_mac/);
  assert.match(p, /Windows PC/);
  assert.doesNotMatch(p, /cua_mac|browser_mac|Ann's Mac/);
});

test('the orchestrator does not assume a Mac', () => {
  assert.doesNotMatch(orchestratorSystem('Ann'), /their Mac/);
});

test('where to work: server first, then the computer, there the browser connection, then Cua Driver', () => {
  const p = agentAppend('Ann', { computer: 'mac' });
  const m = p.match(/Where to work, in this order:[^\n]*/)?.[0] ?? '';
  assert.ok(m, 'rule present');
  assert.ok(m.indexOf('on this server') < m.indexOf('browser_mac'));
  assert.ok(m.indexOf('browser_mac') < m.indexOf('cua_mac'));
  assert.match(m, /never close or navigate a tab you did not open/);
});

test('where to work: no paired computer, no rule', () => {
  assert.doesNotMatch(agentAppend('Ann', { computer: null }), /Where to work, in this order/);
});

test('language: the app language until the person writes, then theirs', () => {
  assert.match(agentAppend('Ann', { computer: null, language: 'de' }), /write in German, the language of Ann's Dreamshift app/);
  assert.match(agentAppend('Ann'), /write in English, the language of Ann's Dreamshift app/);
});
