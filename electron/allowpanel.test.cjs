const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const p = require('./allowpanel.cjs');

// The same cases native/allowpanel.swift runs with --selftest (CI, macOS).
const cases = JSON.parse(fs.readFileSync(path.join(__dirname, 'allowpanel.cases.json'), 'utf8'));

test('deep link per permission', () => {
  for (const c of cases.deepLink) assert.equal(p.deepLink(c.kind), c.want, c.kind);
});

test('steps: known kinds once, the ones that need a restart last', () => {
  for (const c of cases.order) assert.deepEqual(p.orderSteps(c.kinds), c.want);
});

test('panel placement beside the Settings window', () => {
  for (const c of cases.place) assert.deepEqual(p.placePanel({ win: c.win, screen: c.screen }), c.want, c.name);
});

test('panel words per state', () => {
  for (const c of cases.view) assert.deepEqual(p.panelView(c.input), c.want, JSON.stringify(c.input));
});

test('runs: ticks and clicks give the same visibility and events', () => {
  for (const c of cases.run) {
    let s = p.startState(c.steps);
    for (const [i, d] of c.do.entries()) {
      if (d.tick) {
        const r = p.nextState(s, d.tick);
        assert.equal(r.visible, d.visible, `${c.name}: step ${i} visible`);
        assert.deepEqual(r.events, d.events, `${c.name}: step ${i} events`);
        s = r.state;
      } else {
        const r = p.press(s, d.press);
        assert.deepEqual(r.events, d.events, `${c.name}: step ${i} press ${d.press}`);
        s = r.state;
      }
    }
    assert.equal(s.phase, c.phase, c.name);
  }
});

test('helper arguments: steps in order, listed only for those steps, Cua Driver check', () => {
  assert.deepEqual(p.helperArgs({ kinds: ['accessibility'], target: '/Applications/Taskdesk.app', name: 'Dreamshift' }), ['--steps', 'accessibility', '--app', '/Applications/Taskdesk.app', '--name', 'Dreamshift']);
  assert.deepEqual(
    p.helperArgs({ kinds: ['screenRecording', 'accessibility'], target: '/Applications/CuaDriver.app', name: 'Cua Driver', listed: ['accessibility', 'inputMonitoring'], cua: '/Users/a/.local/bin/cua-driver' }),
    ['--steps', 'accessibility,screenRecording', '--app', '/Applications/CuaDriver.app', '--name', 'Cua Driver', '--listed', 'accessibility', '--cua', '/Users/a/.local/bin/cua-driver'],
  );
});

test('helper events: only known ones, kinds checked', () => {
  assert.deepEqual(p.parseEvent('{"event":"granted","kind":"accessibility"}\n'), { event: 'granted', kind: 'accessibility' });
  assert.deepEqual(p.parseEvent('{"event":"granted","kind":"camera"}'), { event: 'granted' });
  assert.deepEqual(p.parseEvent('{"event":"error","message":"no window"}'), { event: 'error', message: 'no window' });
  // The helper's message is cut at 300: a whole emoji, never half of one.
  const long = p.parseEvent(JSON.stringify({ event: 'error', message: `${'a'.repeat(299)}📅tail` }));
  assert.equal(long.message, `${'a'.repeat(299)}📅`);
  assert.equal(p.parseEvent('{"event":"rm -rf"}'), null);
  assert.equal(p.parseEvent('garbage'), null);
  assert.equal(p.parseEvent(''), null);
});
