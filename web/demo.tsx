// The demo page (demo.html): the real app with the sample tasks of web/demo.json, answered in the page
// (web/demomode.ts), so Taskdesk can be tried without a server of one's own; nothing leaves the device. The desktop
// app's start page opens it ("Try the demo", D; electron/connect.cjs, the welcome tour's first screen in
// web/ServerWizard.tsx). "Leave the demo" (⇧⌘L) goes back: in the desktop app to its start page
// (taskdesk-demo://leave, electron/main.cjs), in a browser to the page it came from.
// With ?practice=1 it is the welcome tour's practice (web/Practice.tsx loads it in a frame): no bar, the coach card
// on top (web/PracticeCoach.tsx), the first practice task open, and leaving skips the practice.
import { installDemo } from './demomode.ts';
import { DEMO_LEAVE_URL, LEAVE_DEMO_EVENT, leaveKey } from './demolink.ts';
import { t } from './i18n.ts';
import demoData from './demo.json' with { type: 'json' };
import { PRACTICE_MESSAGE } from './practice.ts';
import { mountCoach } from './PracticeCoach.tsx';

const query = new URLSearchParams(location.search);
const practice = query.get('practice') === '1';
// In the practice no agent finishes while someone practises (DemoState.still).
installDemo(Date.now(), { still: practice });

const inApp = query.get('app') === '1';
// Open on the sample task that asks something, or the practice's first task (the app reads ?task= once, App.tsx).
if (!query.get('task')) {
  query.set('task', practice ? demoData.practice[0].task : demoData.open);
  history.replaceState(null, '', `${location.pathname}?${query}${location.hash}`);
}
function leave() {
  if (practice) {
    window.parent.postMessage({ type: PRACTICE_MESSAGE, end: 'skip' }, location.origin);
    return;
  }
  if (inApp) location.href = DEMO_LEAVE_URL;
  else if (history.length > 1) history.back();
  else location.href = '/';
}

// The bar on top: what this is, and the way back. Before the app's own keys (main.tsx), so ⇧⌘L is always the demo's.
window.addEventListener(
  'keydown',
  (e) => {
    if (!leaveKey(e)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    leave();
  },
  true,
);
window.addEventListener(LEAVE_DEMO_EVENT, leave);
if (practice) mountCoach();
const bar = document.createElement('div');
bar.className = 'demo-bar';
bar.setAttribute('role', 'status');
const label = document.createElement('span');
label.textContent = t('Demo');
label.dataset.tip = t('Sample chats, answered right here: nothing leaves this computer.');
const button = document.createElement('button');
button.type = 'button';
button.textContent = t('Leave the demo');
button.dataset.tip = t('Leave the demo · ⇧⌘L');
const kbd = document.createElement('kbd');
kbd.textContent = '⇧⌘L';
button.append(kbd);
button.addEventListener('click', leave);
bar.append(label, button);
if (!practice) document.body.append(bar);
document.documentElement.classList.add('demo');

void import("./main.tsx");
