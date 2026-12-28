import { test } from 'node:test';
import assert from 'node:assert/strict';
import { realPointerUse, realPointerRefusal, frontingCommand, frontingRefusal } from './macpointer.ts';

test('background calls pass', () => {
  assert.equal(realPointerUse('browser_click', { target_id: 't', tab_id: 'a', ref: 'p1:2' }), null);
  assert.equal(realPointerUse('click', { element_token: 's0000002a:11', delivery_mode: 'background' }), null);
  assert.equal(realPointerUse('get_desktop_state', { scope: 'desktop' }), null);
  assert.equal(realPointerUse('move_cursor', { x: 1, y: 2 }), null);
  assert.equal(realPointerUse('screenshot', undefined), null);
});

test('foreground delivery is refused on every tool', () => {
  assert.match(realPointerUse('browser_click', { delivery_mode: 'foreground' })!, /foreground/);
  assert.match(realPointerUse('browser_prepare', { delivery_mode: 'foreground' })!, /foreground/);
  assert.match(realPointerUse('press_key', { key: 'a', delivery_mode: 'foreground' })!, /foreground/);
});

test('desktop-scoped pointer actions are refused', () => {
  assert.match(realPointerUse('move_cursor', { x: 1, y: 2, scope: 'desktop' })!, /desktop/);
  assert.match(realPointerUse('click', { x: 1, y: 2, target: { kind: 'desktop', display_id: 'primary' } })!, /desktop/);
});

test('bring_to_front, set_window_frame and desktop-scoped keys are refused', () => {
  assert.match(realPointerUse('bring_to_front', { pid: 1 })!, /bring_to_front/);
  assert.match(realPointerUse('set_window_frame', { pid: 1, window_id: 2, x: 0, y: 0, width: 1, height: 1 })!, /set_window_frame/);
  assert.match(realPointerUse('hotkey', { keys: ['cmd', 'v'], scope: 'desktop' })!, /app in front/);
  assert.match(realPointerUse('type_text', { text: 'x', target: { kind: 'desktop' } })!, /desktop/);
  assert.equal(realPointerUse('hotkey', { keys: ['cmd', 'c'], pid: 1, window_id: 2 }), null);
  assert.equal(realPointerUse('launch_app', { bundle_id: 'com.apple.calculator' }), null);
  assert.match(realPointerUse('run_steps', { steps: [{ tool: 'bring_to_front', args: { pid: 1 } }] })!, /run_steps: bring_to_front/);
  assert.match(realPointerUse('run_script', { script: 'await call("bring_to_front", {pid})' })!, /bring_to_front/);
});

test('nested steps and scripts are checked', () => {
  assert.match(realPointerUse('run_steps', { steps: [{ tool: 'get_window_state', args: {} }, { tool: 'browser_click', args: { delivery_mode: 'foreground' } }] })!, /run_steps: browser_click/);
  assert.equal(realPointerUse('run_steps', { steps: [{ tool: 'click', args: { element_token: 's00000001:1' } }] }), null);
  assert.ok(realPointerUse('run_script', { script: 'await call("click", {delivery_mode: "foreground"})' }));
  assert.equal(realPointerUse('run_script', { script: 'await call("click", {element_token: t})' }), null);
});

test('the refusal is a tool error that names the person', () => {
  const r = realPointerRefusal('x', 'Sam');
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /^Refused by Dreamshift: x would take Sam's real mouse/);
});

test('AXOpen -25205 gets the panel note; other results stay as they are', async () => {
  const { withPanelNote, PANEL_NOTE } = await import('./macpointer.ts');
  const failed = { isError: true, content: [{ type: 'text', text: 'run_steps: step 1 of 1 failed\n1. click ERROR (action): AX action failed: AXUIElementPerformAction(AXOpen) returned -25205' }] };
  const out = withPanelNote('run_steps', failed);
  assert.equal(out.content.length, 2);
  assert.match(out.content[1].text, /may have run despite -25205/);
  assert.match(out.content[1].text, /action "open"/);
  assert.equal(withPanelNote('click', { content: [{ type: 'text', text: 'ok' }] }).content.length, 1);
  assert.equal(withPanelNote('get_window_state', failed), failed);
  assert.match(PANEL_NOTE, /Cmd\+Shift\+G/);
  assert.match(PANEL_NOTE, /AXRow by element_token/);
});

test('run_on_mac commands that bring a browser or app to the front are caught', () => {
  for (const c of [
    'open "https://example.com/a?b=1&c=2"',
    'open -g -a "Google Chrome" https://example.com',
    'open -na "Google Chrome" --args --user-data-dir="$HOME/x" --new-window "https://claude.ai"',
    'curl -s -m6 http://localhost:5871/x; open "http://localhost:5871/#a"; echo done',
    'open -a Safari',
    'open -b com.google.Chrome',
    "open 'imessage://+15550100'",
    'open mailto:someone@example.com',
    'cd ~ && open file:///tmp/a.html',
    'osascript -e \'tell application "Google Chrome" to activate\'',
  ]) assert.ok(frontingCommand(c), c);
});

test('other run_on_mac commands pass', () => {
  for (const c of [
    'ls ~/Downloads',
    'open ~/Downloads/report.pdf',
    'open -R ~/Downloads',
    'curl -s https://example.com/api',
    'gh pr view 12 --json url',
    'osascript -e \'tell application "Google Chrome" to close (tabs of window 1 whose URL contains "x")\'',
    'pgrep -lf "Google Chrome"',
    'kill 123 # opened earlier',
  ]) assert.equal(frontingCommand(c), null, c);
});

test('the refusal points to launch_app with urls and the front override', () => {
  const t = frontingRefusal('`open` with an address', 'Alex');
  assert.match(t, /launch_app/);
  assert.match(t, /urls/);
  assert.match(t, /front: true/);
  assert.match(t, /Alex/);
});
