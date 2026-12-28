// "Install Dreamshift" (macOS): the app started outside /Applications (from the disk image, Downloads, or translocated by
// Gatekeeper) shows one calm window instead of a system dialog: the logo, "Install Dreamshift", what it does, the button
// "Install and open" (↵). The button moves the app into /Applications (Electron's moveToApplicationsFolder), which
// relaunches it from there; the new app then ejects the disk image it came from. A person who drags the app into
// Applications by hand never sees it. Pure parts here (no Electron), tested in install.test.cjs; main.cjs runs them.

const { t: L, esc, getLang } = require('./i18n.cjs');

/** The page navigates here when the person presses Install and open (or ↵); main.cjs catches it. */
const INSTALL_URL = 'taskdesk-install://now';
/** …and here for "Not now" (Esc): the app goes on from where it is, as before. */
const LATER_URL = 'taskdesk-install://later';

/** Whether to show the window: a packaged Mac app with its own service bundle, outside /Applications, not the CI smoke
 *  test, not a run the person chose to keep where it is ("Not now"). */
function shouldOffer({ mac, bundle, packaged, smoke, inApplications, declined }) {
  return Boolean(mac && bundle && packaged && !smoke && !inApplications && !declined);
}

/** The app bundle's path from the executable's (…/Taskdesk.app/Contents/MacOS/Taskdesk). */
function bundleOf(execPath) {
  const m = String(execPath || '').match(/^(.*?\.app)\/Contents\/MacOS\/[^/]+$/);
  return m ? m[1] : null;
}

/**
 * The mounted volumes of `hdiutil info` (plain text): [{image, mounts: [mount points]}]. One block per image starts with
 * a line of `=`; the partition lines end with their mount point (a path under /Volumes).
 */
function parseHdiutilInfo(text) {
  const out = [];
  let cur = null;
  for (const line of String(text || '').split('\n')) {
    if (/^=+$/.test(line.trim())) {
      cur = null;
      continue;
    }
    const img = line.match(/^image-path\s*:\s*(.+)$/);
    if (img) {
      cur = { image: img[1].trim(), mounts: [] };
      out.push(cur);
      continue;
    }
    const dev = line.match(/^\/dev\/disk\S+\s.*?\t(\/Volumes\/.+?)\s*$/) || line.match(/^\/dev\/disk\S+\s+\S+\s+(\/Volumes\/.+?)\s*$/);
    if (cur && dev) cur.mounts.push(dev[1]);
  }
  return out;
}

/** A disk image file that is ours by its name: Dreamshift-arm64.dmg (#5182), Taskdesk.dmg, Taskdesk-x64 (1).dmg … */
const OUR_IMAGE = /(^|\/)(?:Dreamshift|Taskdesk)(-[a-z0-9]+)?( \(\d+\))?\.dmg$/i;

/**
 * The volume to eject after the move, or null. The app ran from /Volumes/<name>/Taskdesk.app: that volume, when it is a
 * mounted Dreamshift image (never a real disk or a share). Translocated
 * (Gatekeeper runs it from a random folder and the path says nothing of the image): the one mounted Dreamshift image that
 * holds a Taskdesk.app (`hasApp(mount)`), only when exactly one does. Never anything outside /Volumes.
 */
function volumeToEject({ bundle, images = [], hasApp = () => false }) {
  const direct = String(bundle || '').match(/^(\/Volumes\/[^/]+)\/[^/]+\.app$/);
  // Only a mounted Dreamshift disk image: never an external disk or a network share under /Volumes.
  if (direct) return images.some((i) => OUR_IMAGE.test(i.image) && i.mounts.includes(direct[1])) ? direct[1] : null;
  if (!/\/AppTranslocation\//.test(String(bundle || ''))) return null;
  const ours = images.filter((i) => OUR_IMAGE.test(i.image)).flatMap((i) => i.mounts).filter((m) => /^\/Volumes\/[^/]+$/.test(m) && hasApp(m));
  return ours.length === 1 ? ours[0] : null;
}

/**
 * The key "Not now" is remembered under, or null: not remembered at all for a copy on a disk image or translocated by
 * Gatekeeper (a later version mounts or translocates at the same path), only for this launch; elsewhere (Downloads)
 * for this copy and this version, so a newer download at the same path asks again.
 */
function laterKey({ bundle, version }) {
  const b = String(bundle || '');
  if (!b || b.startsWith('/Volumes/') || /\/AppTranslocation\//.test(b)) return null;
  return `${b}@${version || ''}`;
}

/** A volume path we may detach: exactly /Volumes/<name>, no `..`. */
function safeVolume(v) {
  return typeof v === 'string' && /^\/Volumes\/[^/]+$/.test(v) && !v.includes('..') ? v : null;
}

/** What to ask when a Dreamshift is already in /Applications (Electron's conflict types). True: go on without asking. */
function conflictQuestion(type) {
  if (type === 'existsAndRunning')
    return {
      message: L('Dreamshift is already open'),
      detail: L('Quit it and install the new one?'),
      buttons: [L('Quit and install'), L('Cancel')],
    };
  return true; // an older copy that is not running: replaced
}

/** The window's state as the page shows it. `phase`: ask, installing, failed. */
function installState({ phase = 'ask', error = '' } = {}) {
  if (phase === 'installing') return { phase, title: L('Installing Dreamshift…'), body: L('Dreamshift opens again from your Applications folder in a moment.'), button: null };
  if (phase === 'failed')
    return {
      phase,
      title: L('Dreamshift could not be installed'),
      body: `${error ? `${L(error)} ` : ''}${L('Drag Dreamshift into your Applications folder instead, then open it from there.')}`,
      button: L('Try again'),
    };
  return { phase: 'ask', title: L('Install Dreamshift'), body: L('Dreamshift goes into your Applications folder, starts at login and updates itself.'), button: L('Install and open') };
}

/** The install page as a data: URL, in the look of the start page (connect.cjs). It updates through window.tdState. */
function installPage(state) {
  const h = (key) => esc(L(key));
  const json = JSON.stringify(state).replace(/</g, '\\u003c');
  const html = `<!doctype html><html lang="${getLang()}"><head><meta charset="utf-8"><title>${h('Install Dreamshift')}</title><style>
  :root { --bg:#ffffff; --ink:#09090b; --muted:#52525b; --line:#e4e4e7; --accent:var(--ink); --ok:#16a34a; --bad:#b42318; --btn:#18181b; --btnink:#fafafa; }
  @media (prefers-color-scheme: dark) { :root { --bg:#09090b; --ink:#fafafa; --muted:#a1a1aa; --line:#27272a; --ok:#4ade80; --bad:#f07a6e; --btn:#fafafa; --btnink:#18181b; } }
  * { box-sizing:border-box }
  [hidden] { display:none !important }
  html,body { height:100%; margin:0 }
  body { font:14px/1.5 -apple-system,BlinkMacSystemFont,"Helvetica Neue",sans-serif; background:var(--bg); color:var(--ink);
    display:grid; place-items:center; -webkit-app-region:drag; user-select:none }
  /* Drawn in the first frame: the window shows on that frame (ready-to-show), so a card that faded in from opacity 0
     left an empty window whenever the next frames came late (#1284). It only settles into place. */
  .card { width:min(360px,86vw); text-align:center; animation:in .35s ease-out }
  @keyframes in { from { transform:translateY(6px) } to { transform:none } }
  .orb { position:relative; width:84px; height:84px; margin:0 auto 22px; color:var(--accent) }
  .orb .dot { position:absolute; inset:30px; border-radius:50%; background:currentColor }
  .orb .ring { position:absolute; inset:30px; border-radius:50%; border:2px solid currentColor; opacity:0; animation:ring 2.4s cubic-bezier(.2,.6,.3,1) infinite }
  .orb .ring:nth-child(2) { animation-delay:.8s } .orb .ring:nth-child(3) { animation-delay:1.6s }
  @keyframes ring { 0% { inset:30px; opacity:.55 } 100% { inset:0; opacity:0 } }
  body:not([data-phase=installing]) .ring { animation-play-state:paused; opacity:.18 }
  body:not([data-phase=installing]) .ring:nth-child(1) { inset:20px } body:not([data-phase=installing]) .ring:nth-child(2) { inset:10px; opacity:.1 } body:not([data-phase=installing]) .ring:nth-child(3) { inset:0; opacity:.05 }
  h1 { font-size:17px; font-weight:600; margin:0 0 6px }
  p { margin:0; color:var(--muted) }
  button { -webkit-app-region:no-drag; margin-top:20px; font:inherit; font-weight:550; padding:8px 20px; border-radius:8px; border:0; background:var(--btn); color:var(--btnink); cursor:pointer }
  button:hover { opacity:.88 } button:active { transform:scale(.98) }
  button kbd { font:11px ui-monospace,Menlo,monospace; opacity:.6; margin-left:8px }
  .note { margin-top:12px; font-size:12px; color:var(--muted); opacity:.85 }
  .later { -webkit-app-region:no-drag; margin-top:18px; font-size:12px; color:var(--muted); background:none; border:0; padding:2px 6px; font-weight:400 }
  .later:hover { color:var(--ink); opacity:1 }
  .later kbd { font-size:10.5px }
  /* Waiting text shimmers, as everywhere in Dreamshift (docs/ui.md, "Loading and motion"): no spinner. */
  .shim { -webkit-text-fill-color:transparent; background:linear-gradient(90deg, currentColor 0%, currentColor 35%, color-mix(in srgb, currentColor 35%, transparent) 50%, currentColor 65%, currentColor 100%); background-size:250% 100%; -webkit-background-clip:text; background-clip:text; animation:shim 1.6s linear infinite }
  @keyframes shim { from { background-position:100% 0 } to { background-position:-100% 0 } }
  .busy { margin-top:20px; font-size:12.5px; color:var(--muted) }
  @media (prefers-reduced-motion: reduce) { .ring, .shim { animation:none !important } .shim { -webkit-text-fill-color:currentColor; background:none } }
</style></head><body>
<div class="card" role="dialog" aria-labelledby="t" aria-describedby="b">
  <div class="orb" aria-hidden="true"><div class="ring"></div><div class="ring"></div><div class="ring"></div><div class="dot"></div></div>
  <h1 id="t"></h1><p id="b"></p>
  <button id="go" type="button"><span id="gl"></span><kbd>↵</kbd></button>
  <p class="note" id="n">${h('Your Mac may ask for your password.')}</p>
  <div class="busy" id="w" hidden><span class="shim">${h('Moving to Applications…')}</span></div>
  <div><button id="l" class="later" type="button" title="${h('Open Dreamshift from here this time')}">${h('Not now')}<kbd>esc</kbd></button></div>
</div>
<script>
  let s = ${json};
  const $ = (id) => document.getElementById(id);
  function render() {
    document.body.dataset.phase = s.phase;
    $('t').textContent = s.title; $('b').textContent = s.body;
    $('go').hidden = !s.button; $('gl').textContent = s.button || '';
    $('n').hidden = s.phase !== 'ask';
    $('w').hidden = s.phase !== 'installing';
    $('l').hidden = s.phase === 'installing';
  }
  window.tdState = (next) => { s = next; render(); };
  const go = () => { if (s.button) location.href = ${JSON.stringify(INSTALL_URL)}; };
  const later = () => { if (s.phase !== 'installing') location.href = ${JSON.stringify(LATER_URL)}; };
  $('go').onclick = go;
  $('l').onclick = later;
  addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } if (e.key === 'Escape') later(); });
  render();
  $('go').focus();
</script></body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

/** The window's size and look (a small fixed window like a macOS installer's first screen). */
const WINDOW = { width: 440, height: 400 };

module.exports = { INSTALL_URL, LATER_URL, WINDOW, shouldOffer, bundleOf, parseHdiutilInfo, volumeToEject, laterKey, safeVolume, conflictQuestion, installState, installPage };
