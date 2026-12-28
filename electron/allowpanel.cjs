// The drag helper next to System Settings (macOS): when Dreamshift opens a Privacy pane for a permission, the native
// helper native/allowpanel.swift (built into the app as `taskdesk-allow`) shows a small floating panel beside the
// Settings window: "Turn on Dreamshift" (drag it in when it is missing), a Dreamshift icon to drag, the step, Cancel. It follows the Settings
// window, hides while Settings is not in front or a password sheet is up, and closes once the switch is on.
//
// The pure rules live here and are mirrored one to one in the Swift file: the deep link per permission, where the panel
// goes beside a window frame, the words of each state, and the state machine of one run. Both run the cases in
// electron/allowpanel.cases.json (node --test here, `taskdesk-allow --selftest` in CI on macOS): change them together.
// main.cjs starts the helper with `helperArgs` and reads its stdout lines with `parseEvent`.

/** The permissions the helper walks through, with their System Settings pane and their name in the panel. */
const KINDS = {
  accessibility: { pane: 'Privacy_Accessibility', label: 'Accessibility' },
  screenRecording: { pane: 'Privacy_ScreenCapture', label: 'Screen & System Audio Recording', restart: true },
  inputMonitoring: { pane: 'Privacy_ListenEvent', label: 'Input Monitoring' },
  microphone: { pane: 'Privacy_Microphone', label: 'Microphone', drag: false },
};

/** The deep link that opens exactly this pane, or null for a kind the helper does not handle. */
const deepLink = (kind) => (KINDS[kind] ? `x-apple.systempreferences:com.apple.preference.security?${KINDS[kind].pane}` : null);

/** Steps in the order the helper asks: the ones that need a restart (Screen Recording) last, so the restart comes once,
 *  at the end. Unknown kinds and repeats are dropped. */
function orderSteps(kinds) {
  const seen = new Set();
  const out = [];
  for (const k of kinds) if (KINDS[k] && !seen.has(k)) seen.add(k), out.push(k);
  return out.sort((a, b) => Number(!!KINDS[a].restart) - Number(!!KINDS[b].restart));
}

/** The panel's size in points (Swift uses the same). */
const PANEL = { w: 300, h: 150 };
const GAP = 12;
const MARGIN = 8;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));

/**
 * Where the panel goes beside the Settings window. All frames in top-left screen coordinates (as CGWindowList gives
 * them): `win` the Settings window, `screen` the visible frame of its screen. Right of the window when it fits, else
 * left of it, else inside the window's bottom-right corner; always on the screen.
 */
function placePanel({ win, screen, panel = PANEL }) {
  const top = clamp(win.y + 52, screen.y + MARGIN, screen.y + screen.h - panel.h - MARGIN);
  const right = win.x + win.w + GAP;
  if (right + panel.w <= screen.x + screen.w - MARGIN) return { x: right, y: top, side: 'right' };
  const left = win.x - GAP - panel.w;
  if (left >= screen.x + MARGIN) return { x: left, y: top, side: 'left' };
  return {
    x: clamp(win.x + win.w - panel.w - 16, screen.x + MARGIN, screen.x + screen.w - panel.w - MARGIN),
    y: clamp(win.y + win.h - panel.h - 16, screen.y + MARGIN, screen.y + screen.h - panel.h - MARGIN),
    side: 'inside',
  };
}

/**
 * What the panel says. `phase`: working (waiting for the switch) or restart (a permission that needs a restart is on).
 * `listed`: the app is in the pane's list already, so there is nothing to drag.
 */
function panelView({ phase, kind, index, total, listed, name }) {
  const info = KINDS[kind];
  const label = info?.label || kind;
  const step = total > 1 ? `Step ${index + 1} of ${total} · ${label}` : label;
  if (phase === 'restart')
    return { title: `${label} is on`, body: `${name} needs a restart to use it.`, step, icon: false, primary: `Restart ${name}`, secondary: 'Later' };
  if (listed || info?.drag === false)
    return { title: `Turn on ${name}`, body: `Find ${name} in the list and turn its switch on. This panel closes by itself.`, step, icon: true, primary: null, secondary: 'Cancel' };
  // Not known to be listed: macOS may have put it there itself (an app that asked for the permission once), so the
  // text fits both: turn it on, and drag it in only when it is missing.
  return { title: `Turn on ${name}`, body: 'Not in the list yet? Drag it in from here. Then turn its switch on. This panel closes by itself.', step, icon: true, primary: null, secondary: 'Cancel' };
}

/** How long the helper waits for a Settings window before it gives up (the person closed System Settings). */
const MISSING_MS = 20_000;

/** The first state of a run over `steps` (already ordered). */
function startState(steps) {
  return { steps, index: 0, phase: 'working', missingSince: null, restart: false };
}

/**
 * One tick of the helper (every 0.25 s). `tick`: {now, found (a Settings window is on screen), front (Settings is the
 * frontmost app), sheet (a password sheet is up), granted (the current step's switch is on)}.
 * Returns {state, visible, events}: events are what the helper prints ({event, kind}) and does: `open` opens the next
 * step's pane, `granted`, `done`, `cancelled`. A run that is done or cancelled ends the helper.
 */
function nextState(state, tick) {
  const events = [];
  let s = { ...state };
  if (s.phase === 'working') {
    // Every switch that is on moves on at once (also several in one tick: already on when the run starts).
    while (s.phase === 'working' && tick.granted?.[s.steps[s.index]]) {
      const kind = s.steps[s.index];
      events.push({ event: 'granted', kind });
      if (KINDS[kind].restart) s.restart = true;
      if (s.index + 1 < s.steps.length) {
        s.index += 1;
        events.push({ event: 'open', kind: s.steps[s.index] });
      } else if (s.restart) s.phase = 'restart';
      else {
        s.phase = 'done';
        events.push({ event: 'done' });
      }
    }
    if (s.phase === 'working') {
      if (tick.found) s.missingSince = null;
      else if (s.missingSince === null) s.missingSince = tick.now;
      else if (tick.now - s.missingSince > MISSING_MS) {
        s.phase = 'cancelled';
        events.push({ event: 'cancelled' });
      }
    }
  }
  const visible = s.phase === 'restart' || (s.phase === 'working' && !!tick.found && !!tick.front && !tick.sheet);
  return { state: s, visible, events };
}

/** The person's click in the panel: cancel, restart or later. */
function press(state, button) {
  if (button === 'restart' && state.phase === 'restart') return { state: { ...state, phase: 'done' }, events: [{ event: 'restart' }, { event: 'done' }] };
  if (button === 'later' && state.phase === 'restart') return { state: { ...state, phase: 'done' }, events: [{ event: 'done' }] };
  if (button === 'cancel' && state.phase === 'working') return { state: { ...state, phase: 'cancelled' }, events: [{ event: 'cancelled' }] };
  return { state, events: [] };
}

/**
 * The helper's arguments. `target`: the app bundle the person drags (Taskdesk.app, or CuaDriver.app for Cua Driver's
 * permissions), `name` its name in the panel, `listed` the kinds it is in the list for already, `cua` the cua-driver
 * binary when the switches belong to Cua Driver (the helper then reads them with `cua-driver permissions status`,
 * since a check in the helper itself would read Dreamshift's own).
 */
function helperArgs({ kinds, target, name, listed = [], cua = null }) {
  const steps = orderSteps(kinds);
  const args = ['--steps', steps.join(','), '--app', target, '--name', name];
  const known = listed.filter((k) => steps.includes(k));
  if (known.length) args.push('--listed', known.join(','));
  if (cua) args.push('--cua', cua);
  return args;
}

/** One stdout line of the helper as {event, kind?}; null for anything else. */
function parseEvent(line) {
  try {
    const j = JSON.parse(String(line).trim());
    if (!j || typeof j.event !== 'string' || !['shown', 'open', 'granted', 'done', 'cancelled', 'restart', 'error'].includes(j.event)) return null;
    const out = { event: j.event };
    if (typeof j.kind === 'string' && KINDS[j.kind]) out.kind = j.kind;
    // By characters, not UTF-16 units: the panel never shows half an emoji.
    if (j.event === 'error' && typeof j.message === 'string') out.message = [...j.message].slice(0, 300).join('');
    return out;
  } catch {
    return null;
  }
}

/** The kinds the helper guides for Dreamshift itself (Microphone tries macOS' own prompt first when not-determined). */
const SELF_KINDS = ['accessibility', 'inputMonitoring', 'microphone'];
/** Cua Driver's two permissions (CuaDriver.app). */
const CUA_KINDS = ['accessibility', 'screenRecording'];

module.exports = { KINDS, SELF_KINDS, CUA_KINDS, PANEL, GAP, MISSING_MS, deepLink, orderSteps, placePanel, panelView, startState, nextState, press, helperArgs, parseEvent };
