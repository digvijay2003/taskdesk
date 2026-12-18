// The desktop app's page for "Sign in to Dreamshift" (Dreamshift Cloud, the hosted version; cloudsignin.cjs is the flow).
// Like the start page (connect.cjs): a data: URL with no network of its own, updated through window.tdCloud(state)
// without a reload. Its buttons navigate to taskdesk-cloud://<action>, which main.cjs catches only while this page is
// the app's own page. `pageState` turns the flow's view into the words and buttons (pure, tested in cloudsignin.test.cjs).
'use strict';

const { t: L, esc, getLang } = require('./i18n.cjs');

/** The actions the page navigates to (main.cjs will-navigate). */
const ACTION_URL = 'taskdesk-cloud://';
/** The start page's and the menu's way in. */
const OPEN_URL = 'taskdesk-cloud://open';
const ACTIONS = ['open', 'signin', 'reopen', 'retry', 'account', 'signout', 'back'];

/** The action of a taskdesk-cloud:// address, or null. */
function actionOf(url) {
  const m = /^taskdesk-cloud:\/\/([a-z]+)\/?$/.exec(String(url || ''));
  return m && ACTIONS.includes(m[1]) ? m[1] : null;
}

const btn = (id, label, key, tip, primary = false) => ({ id, label, key, tip, primary });

/** The page's words and buttons for one view of the flow. */
function pageState(view) {
  const v = view || { step: 'start' };
  const back = btn('back', L('Back'), 'Esc', L('Back to where you were (Esc)'));
  const account = btn('account', L('Open my account'), 'A', L('Opens your Dreamshift Cloud account in your browser (A)'));
  const again = btn('retry', L('Check again'), 'R', L('Ask Dreamshift Cloud again now (R)'));
  let s;
  switch (v.step) {
    case 'browser':
      s = {
        title: L('Finish the sign-in in your browser'),
        body: L('Sign in, confirm your second factor, then click “Connect the app”. Your browser hands you back to Dreamshift.'),
        busy: true,
        buttons: [btn('reopen', L('Open the browser again'), 'O', L('Opens the sign-in page again (O)')), back],
      };
      break;
    case 'checking':
      s = { title: L('Signing in…'), body: '', busy: true, buttons: [back] };
      break;
    case 'preparing':
      s = {
        title: L('Preparing your server…'),
        body: v.ordered ? L('A new server is being ordered for you. This takes 25 minutes to 3 hours. Dreamshift connects by itself once it is ready.') : L('Dreamshift Cloud is getting your server ready. This takes a few minutes. Dreamshift connects by itself once it is ready.'),
        busy: true,
        buttons: [back],
      };
      break;
    case 'installing':
      s = { title: L('Installing Dreamshift on your server…'), body: L('This takes a few minutes. Dreamshift connects by itself once it is ready.'), busy: true, buttons: [back] };
      break;
    case 'waiting':
      s = { title: L('Your server is almost ready…'), body: L('Dreamshift connects by itself once it is ready.'), busy: true, buttons: [back] };
      break;
    case 'noplan':
      s = {
        title: L('You have no Dreamshift Cloud plan yet'),
        body: L('Pick a plan on your account page in your browser. Dreamshift goes on here by itself once your server is ordered.'),
        busy: false,
        buttons: [{ ...account, primary: true }, again, back],
      };
      break;
    case 'problem':
      s = { title: L('Your server has a problem'), body: L('Dreamshift Cloud could not set it up. Your account page says more, and support can help.'), busy: false, buttons: [{ ...account, primary: true }, again, back] };
      break;
    case 'joined':
      s = {
        title: L('Your server is connected already'),
        body: L('Another device joined it first. On that device, make an invite link in Settings › Environments › Dreamshift network and open it here.'),
        busy: false,
        buttons: [again, back],
      };
      break;
    case 'join':
      s = { title: L('Connecting to your server…'), body: '', busy: true, buttons: [] };
      break;
    case 'ready':
      s = { title: L('Your server is ready'), body: L('Connect this computer to it to start.'), busy: false, buttons: [btn('retry', L('Connect to my server'), '↵', L('Connect this computer to your server (↵)'), true), back] };
      break;
    case 'done':
      s = { title: L('Connecting to your server…'), body: '', busy: true, buttons: [] };
      break;
    default:
      s = {
        title: L('Sign in to Dreamshift'),
        body: L('Dreamshift Cloud runs your server for you. Sign in with your Dreamshift account in your browser, and this computer connects to your server.'),
        busy: false,
        buttons: [btn('signin', L('Sign in to Dreamshift'), '↵', L('Opens the sign-in in your browser (↵)'), true), back],
      };
  }
  const signedIn = Boolean(v.signedIn) && !['start', 'browser', 'checking'].includes(v.step);
  return { step: v.step || 'start', ...s, error: v.error ? L(v.error) : '', signedIn, signedInText: L('Signed in to Dreamshift Cloud'), signOut: btn('signout', L('Sign out'), 'X', L('Signs this computer out of Dreamshift Cloud (X)')) };
}

/** The page as a data: URL. */
function cloudPage(state) {
  const json = JSON.stringify(state).replace(/</g, '\\u003c');
  const html = `<!doctype html><html lang="${getLang()}"><head><meta charset="utf-8"><title>${esc(L('Dreamshift Cloud'))}</title><style>
  :root { --bg:#ffffff; --ink:#09090b; --muted:#52525b; --line:#e4e4e7; --bad:#b42318; --btn:#18181b; --btnink:#fafafa; }
  @media (prefers-color-scheme: dark) { :root { --bg:#09090b; --ink:#fafafa; --muted:#a1a1aa; --line:#27272a; --bad:#f07a6e; --btn:#fafafa; --btnink:#18181b; } }
  * { box-sizing:border-box } [hidden] { display:none !important }
  html,body { height:100%; margin:0 }
  body { font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","Helvetica Neue",sans-serif; background:var(--bg); color:var(--ink); display:grid; place-items:center; user-select:none }
  .drag { position:fixed; inset:0 0 auto 0; height:44px; -webkit-app-region:drag }
  .card { width:min(440px,86vw); text-align:center }
  .kicker { font-size:12px; letter-spacing:.02em; color:var(--muted); margin:0 0 10px }
  h1 { font-size:17px; font-weight:600; margin:0 0 6px }
  p { margin:0; color:var(--muted) }
  .err { margin-top:12px; color:var(--bad); font-size:13px }
  /* While a step runs its words shimmer, as everywhere in Dreamshift (docs/ui.md, "Loading and motion"): no spinner. */
  .shim { -webkit-text-fill-color:transparent; background:linear-gradient(90deg, currentColor 0%, currentColor 35%, color-mix(in srgb, currentColor 35%, transparent) 50%, currentColor 65%, currentColor 100%); background-size:250% 100%; -webkit-background-clip:text; background-clip:text; animation:shim 1.6s linear infinite }
  @keyframes shim { from { background-position:100% 0 } to { background-position:-100% 0 } }
  .btns { margin-top:16px; display:flex; flex-direction:column; align-items:center; gap:8px }
  button { -webkit-app-region:no-drag; font:inherit; font-weight:550; padding:7px 18px; border-radius:8px; border:1px solid var(--line); background:transparent; color:var(--ink); cursor:pointer }
  button.primary { border:0; background:var(--btn); color:var(--btnink) }
  button:hover { opacity:.88 } button:active { transform:scale(.98) }
  button kbd { font:11px ui-monospace,Menlo,monospace; opacity:.6; margin-left:8px }
  .who { margin-top:22px; font-size:12px; color:var(--muted) }
  .who button { padding:2px 8px; font-size:12px; font-weight:500; margin-left:6px }
  @media (prefers-reduced-motion: reduce) { .shim { animation:none; -webkit-text-fill-color:currentColor; background:none } }
</style></head><body>
<div class="drag"></div>
<div class="card" role="status" aria-live="polite">
  <p class="kicker">${esc(L('Dreamshift Cloud (hosted)'))}</p>
  <h1 id="t"></h1><p id="b"></p>
  <p id="e" class="err" role="alert" hidden></p>
  <div id="k" class="btns"></div>
  <div id="w" class="who" hidden><span id="wt"></span><button id="wo" type="button"></button></div>
</div>
<script>
  let s = ${json};
  const $ = (id) => document.getElementById(id);
  const go = (id) => { location.href = ${JSON.stringify(ACTION_URL)} + id; };
  function label(el, b) { el.textContent = b.label; const k = document.createElement('kbd'); k.textContent = b.key; el.append(k); el.title = b.tip; }
  function render() {
    document.body.dataset.step = s.step;
    $('t').textContent = s.title; $('b').textContent = s.body; $('b').hidden = !s.body;
    $('b').classList.toggle('shim', !!s.busy && !!s.body); $('t').classList.toggle('shim', !!s.busy && !s.body);
    $('e').textContent = s.error; $('e').hidden = !s.error;
    $('k').innerHTML = '';
    for (const b of s.buttons) { const el = document.createElement('button'); el.type = 'button'; if (b.primary) el.className = 'primary'; label(el, b); el.onclick = () => go(b.id); $('k').append(el); }
    $('w').hidden = !s.signedIn; $('wt').textContent = s.signedInText; label($('wo'), s.signOut); $('wo').onclick = () => go('signout');
    const p = document.querySelector('button.primary'); if (p) p.focus();
  }
  window.tdCloud = (next) => { s = next; render(); };
  addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key === 'Escape' ? 'Esc' : e.key === 'Enter' ? '↵' : e.key.length === 1 ? e.key.toUpperCase() : '';
    const b = s.buttons.find((x) => x.key === k) || (s.signedIn && k === s.signOut.key ? s.signOut : null);
    if (!b) return;
    e.preventDefault();
    go(b.id);
  });
  render();
</script></body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

module.exports = { ACTION_URL, OPEN_URL, ACTIONS, actionOf, pageState, cloudPage };
