// The setup wizard as data (web/setupflow.ts): every path in every context, Back, skipped screens and the doc.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DE } from './i18n/de.ts';
import { END, PHASES, SCREENS, allContexts, back, begin, canBack, company, decode, encode, flowMarkdown, forward, isShown, jump, phaseStates, recommendedHost, walk, type Ctx, type ScreenId } from './setupflow.ts';

const desktopMac: Ctx = { app: true, onServer: false, canLocal: true, computer: true, mac: true, bring: true };
const windowsStart: Ctx = { app: true, onServer: false, canLocal: false, computer: false, mac: false, bring: false };
const browserServer: Ctx = { app: false, onServer: true, canLocal: false, computer: false, mac: false, bring: true };

const all = allContexts().flatMap((c) => walk(c).map((w) => ({ c, ...w })));

test('every screen is reachable in some context', () => {
  const seen = new Set(all.flatMap((w) => w.path));
  for (const s of SCREENS) assert.ok(seen.has(s.id), `${s.code} ${s.id} is never reached`);
});

test('every path ends in the setup chat', () => {
  assert.ok(all.length > 100);
  for (const w of all) assert.equal(w.path[w.path.length - 1], END, w.path.join(' → '));
});

test('a path never shows a screen that does not apply, and never one twice', () => {
  for (const w of all) {
    w.path.forEach((at, i) => {
      if (at === END) return;
      const f = w.flows[i];
      assert.ok(isShown(at, w.ctxs[i], f.answers), `${at} shown although it does not apply: ${w.path.join(' → ')}`);
    });
    const screens = w.path.filter((x) => x !== END);
    // S3 may come twice only for Hostinger's API key after its steps; nothing else repeats.
    assert.equal(new Set(screens).size, screens.length, w.path.join(' → '));
  }
});

test('Back returns to exactly the screen shown before, with the answers kept; never behind a commit', () => {
  let checked = 0;
  for (const w of all) {
    for (let i = 1; i < w.flows.length; i++) {
      const f = w.flows[i];
      if (f.at === END) continue;
      const before = w.flows[i - 1];
      const b = back(f);
      if (!canBack(f)) {
        // Only after renting or connecting (or at the very start) is there no way back.
        assert.ok(['progress', 'hello'].includes(f.at), `no Back on ${f.at}: ${w.path.join(' → ')}`);
        continue;
      }
      assert.equal(b.at, before.at, `Back from ${f.at} along ${w.path.join(' → ')}`);
      assert.deepEqual(b.answers, f.answers, 'answers kept');
      assert.deepEqual(b.history, before.history);
      checked++;
    }
  }
  assert.ok(checked > 200);
});

test('skipped screens are skipped both ways: GitHub only for code, the permissions only after a yes', () => {
  const c = { ...desktopMac };
  let f = begin(c);
  assert.equal(f.at, 'where');
  f = forward(f, c, { where: 'local' }).flow;
  assert.equal(f.at, 'hello', '“Use this computer anyway” goes straight to P1: nothing is installed before the AI account');
  assert.equal(back(f).at, 'where', 'Back on P1 returns to S1');
  f = forward(f, c, { dev: false }).flow;
  assert.equal(f.at, 'model');
  f = forward(f, c).flow;
  assert.equal(f.at, 'bring', 'no GitHub without code');
  assert.equal(back(f).at, 'model', 'and back past it too');
  f = forward(f, c).flow;
  assert.equal(f.at, 'computer');
  f = forward(f, c, { computerUse: false }).flow;
  assert.equal(f.at, 'intro', 'no permissions after Not now');
  assert.equal(back(f).at, 'computer');
  // Back, a yes this time: the permissions come.
  f = forward(back(f), c, { computerUse: true }).flow;
  assert.equal(f.at, 'access');
});

test('renting cannot be walked back; the company follows the path', () => {
  const c = windowsStart;
  let f = begin(c);
  f = forward(f, c, { where: 'rent' }).flow;
  assert.equal(f.at, 'host');
  f = forward(f, c, { host: 'vultr' }).flow;
  assert.equal(f.at, 'host-key');
  assert.equal(company(f), 'vultr');
  assert.equal(back(f).at, 'host', 'Back on S3 goes to S2, the wizard’s own list');
  f = forward(f, c, { byHand: true }).flow;
  assert.equal(f.at, 'manual');
  assert.equal(company(f), 'vultr');
  f = back(f);
  f = forward(f, c, { byHand: false }).flow;
  assert.equal(f.at, 'host-plan');
  const r = forward(f, c);
  assert.equal(r.flow.at, 'progress');
  assert.ok(r.commit);
  assert.equal(canBack(r.flow), false);
  // Connect leaves the page: the server goes on at P1.
  const done = forward(r.flow, c);
  assert.ok(done.connect);
  assert.equal(done.flow.at, 'hello');
});

test('another hosting company: its steps, Hostinger’s API key, the coding agent', () => {
  const c = windowsStart;
  let f = forward(forward(begin(c), c, { where: 'rent' }).flow, c, { host: 'other' }).flow;
  assert.equal(f.at, 'host-other');
  const steps = forward(f, c, { other: 'hostinger' }).flow;
  assert.equal(steps.at, 'manual');
  assert.equal(company(steps), 'hostinger');
  const key = forward(steps, c, { useKey: true }).flow;
  assert.equal(key.at, 'host-key');
  assert.equal(company(key), 'hostinger');
  assert.equal(back(key).at, 'manual');
  f = forward(f, c, { other: 'agent' }).flow;
  assert.equal(f.at, 'agent');
  assert.equal(back(f).at, 'host-other');
  // A stale "by hand" from an earlier path never counts: S6's pick decides S7's company.
  const stale = { ...steps, answers: { ...steps.answers, byHand: true, host: 'hetzner' } };
  assert.equal(company(stale), 'hostinger');
});

test('where it starts: a server at P1, the desktop app at S1, a browser on a computer at P1, a screen asked for', () => {
  assert.equal(begin(browserServer).at, 'hello');
  assert.equal(begin({ ...desktopMac, onServer: true }).at, 'hello');
  assert.equal(begin(desktopMac).at, 'where');
  const browserHere = { ...browserServer, onServer: false };
  assert.equal(begin(browserHere).at, 'hello');
  assert.equal(canBack(begin(browserHere)), false, 'no Back on P1 in a browser');
  assert.equal(decode(JSON.stringify({ at: 'install', history: ['where'], answers: {} })), null, 'a saved flow on the gone install screen starts over');
  const host = begin(windowsStart, 'host', {}, ['where']);
  assert.equal(host.at, 'host');
  assert.equal(back(host).at, 'where');
  assert.equal(begin(windowsStart, 'progress').at, 'progress');
  assert.equal(begin(browserServer, 'host').at, 'hello', 'a screen that does not apply is not opened');
  assert.equal(begin(windowsStart, 'nope').at, 'where');
});

test('the phase bar: Server ticked on a server, no server phase in a browser, "This computer" when only here', () => {
  const onServer = { ...desktopMac, onServer: true };
  const st = phaseStates(begin(onServer), onServer);
  assert.deepEqual(st.map((p) => `${p.label}:${p.state}`), ['Server:done', 'You:now', 'AI account:todo', 'Extras:todo', 'Start:todo']);
  assert.deepEqual(phaseStates(begin(browserServer), browserServer).map((p) => p.id), ['you', 'ai', 'extras', 'start']);
  const here = forward(begin(desktopMac), desktopMac, { where: 'local' }).flow;
  assert.deepEqual(phaseStates(here, desktopMac).slice(0, 2).map((p) => `${p.label}:${p.state}`), ['This computer:done', 'You:now']);
  assert.deepEqual(phaseStates(begin({ ...browserServer, onServer: false }), { ...browserServer, onServer: false }).map((p) => p.id), ['you', 'ai', 'extras', 'start']);
  // No Extras screen applies: no Extras phase.
  const bare = { ...browserServer, bring: false };
  assert.deepEqual(phaseStates(begin(bare), bare).map((p) => p.id), ['you', 'ai', 'start']);
});

test('jump (an agent did the screen shown, Start over) and the saved flow', () => {
  const c = desktopMac;
  const f = forward(begin(c), c, { where: 'own' }).flow;
  assert.equal(f.at, 'command');
  const j = jump(f, 'progress');
  assert.equal(back(j).at, 'command');
  const over = jump(j, 'where', { commit: true });
  assert.equal(canBack(over), false);
  assert.deepEqual(decode(encode(j)), j);
  assert.deepEqual(decode('access'), { at: 'access', history: [], answers: {} }, 'an older app kept only the screen');
  assert.equal(decode('{"at":"nope"}'), null);
  assert.equal(decode('{'), null);
});

test('every title, main button and phase has German', () => {
  const keys = [...SCREENS.flatMap((s) => [s.title, s.primary]), ...PHASES.map((p) => p.label), 'This computer'];
  const missing = keys.filter((k) => !(k in DE));
  assert.deepEqual(missing, []);
});

test('docs/setup-flow.md is made from this data (node scripts/setup-flow-doc.mjs)', () => {
  const doc = fs.readFileSync(new URL('../docs/setup-flow.md', import.meta.url), 'utf8');
  assert.equal(doc, flowMarkdown(), 'stale: run node scripts/setup-flow-doc.mjs');
});

// Unused import guard: every screen id is a ScreenId.
const _ids: ScreenId[] = SCREENS.map((s) => s.id);
void _ids;

test('S2 recommends Hetzner in Europe and DigitalOcean elsewhere', () => {
  assert.equal(recommendedHost('Europe/Berlin'), 'hetzner');
  assert.equal(recommendedHost('Atlantic/Canary'), 'hetzner');
  assert.equal(recommendedHost('America/New_York'), 'digitalocean');
  assert.equal(recommendedHost('Asia/Singapore'), 'digitalocean');
  assert.equal(recommendedHost(''), 'digitalocean');
  assert.equal(recommendedHost(undefined), 'digitalocean');
});
