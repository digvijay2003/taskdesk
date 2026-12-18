#!/usr/bin/env node
// What N background tabs cost in a Chrome started like the server browser's (server/browser.ts args(): a real window
// on Xvfb with background throttling off), against the same Chrome with throttling on, and with the tabs frozen over
// CDP (Page.setWebLifecycleState), and with Dreamshift's own freezer (mode freezer: server/cdpmux.ts + server/tabfreeze.ts
// over Chrome's debugging pipe, as the service runs it). Pages: a heavy local page (timers, animation, rAF), a light local page, and a few
// public sites. Prints Chrome's CPU (% of one core, all its processes) and RSS/PSS per mode.
// Usage: node scripts/load/chrome-tabs.mjs [tabs=40] [seconds=30] [real=1]   (MODES=taskdesk,throttled,frozen,freezer)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

const N = Number(process.argv[2] ?? 40);
const SECS = Number(process.argv[3] ?? 30);
const REAL = process.argv[4] !== '0';
const HEAVY = `<!doctype html><title>heavy</title><style>@keyframes s{to{transform:rotate(360deg)}}.b{width:80px;height:80px;background:#08f;animation:s 1s linear infinite;display:inline-block;margin:4px}</style>
<body>${'<div class=b></div>'.repeat(60)}<pre id=o></pre><script>let n=0;setInterval(()=>{const t=performance.now();while(performance.now()-t<1);o.textContent=(++n)+' '+Math.random()},50);
(function f(){for(let i=0;i<2e4;i++)Math.sqrt(i);requestAnimationFrame(f)})();</script>`;
const LIGHT = '<!doctype html><title>light</title><h1>Hello</h1><p>A plain page.</p>';
const PUBLIC = ['https://en.wikipedia.org/wiki/Web_browser', 'https://www.theguardian.com/international', 'https://news.ycombinator.com/', 'https://github.com/trending', 'https://www.bbc.com/news'];

const srv = http.createServer((req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(req.url?.startsWith('/heavy') ? HEAVY : LIGHT));
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
const urls = Array.from({ length: N }, (_, i) => (REAL && i % 4 === 3 ? PUBLIC[i % PUBLIC.length] : i % 2 ? `${base}/heavy?${i}` : `${base}/light?${i}`));

const tree = (root) => {
  const kids = new Map();
  for (const p of fs.readdirSync('/proc').filter((d) => /^\d+$/.test(d))) {
    try {
      const ppid = Number(fs.readFileSync(`/proc/${p}/stat`, 'utf8').split(') ')[1].split(' ')[1]);
      kids.set(ppid, [...(kids.get(ppid) ?? []), Number(p)]);
    } catch {}
  }
  const out = [];
  const walk = (p) => (out.push(p), (kids.get(p) ?? []).forEach(walk));
  walk(root);
  return out;
};
const ticks = (pids) => pids.reduce((s, p) => { try { const f = fs.readFileSync(`/proc/${p}/stat`, 'utf8').split(') ')[1].split(' '); return s + Number(f[11]) + Number(f[12]); } catch { return s; } }, 0);
const mem = (pids) => pids.reduce((s, p) => { try { const r = fs.readFileSync(`/proc/${p}/smaps_rollup`, 'utf8'); return { rss: s.rss + Number(/Rss:\s+(\d+)/.exec(r)[1]), pss: s.pss + Number(/Pss:\s+(\d+)/.exec(r)[1]) }; } catch { return s; } }, { rss: 0, pss: 0 });

async function run(mode) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-load-chrome-'));
  const display = `:${90 + Math.floor(Math.random() * 9)}`;
  const xvfb = spawn('Xvfb', [display, '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 800));
  const throttleOff = mode === 'taskdesk' || mode === 'frozen' || mode === 'freezer' ? ['--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] : [];
  const pipe = mode === 'freezer';
  const chrome = spawn('google-chrome', [pipe ? '--remote-debugging-pipe' : '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--hide-scrollbars', '--disable-infobars', ...throttleOff, '--window-size=1280,800', '--no-first-run', '--no-default-browser-check', '--password-store=basic', '--disable-dev-shm-usage', '--disable-background-networking', '--disable-sync', '--no-sandbox', 'about:blank'], { env: { ...process.env, DISPLAY: display }, stdio: ['ignore', 'ignore', 'pipe', ...(pipe ? ['pipe', 'pipe'] : [])] });
  if (pipe) return freezerRun(chrome, xvfb, dir);
  let err = '';
  chrome.stderr.on('data', (d) => (err += d));
  let wsUrl = null;
  for (let i = 0; i < 100 && !wsUrl; i++) {
    await new Promise((r) => setTimeout(r, 100));
    wsUrl = /DevTools listening on (ws:\S+)/.exec(err)?.[1] ?? null;
  }
  const ws = new WebSocket(wsUrl, { perMessageDeflate: false });
  await new Promise((r) => ws.on('open', r));
  let seq = 0;
  const waits = new Map();
  ws.on('message', (d) => { const m = JSON.parse(String(d)); waits.get(m.id)?.(m); waits.delete(m.id); });
  const call = (method, params = {}, sessionId) => new Promise((r) => { const id = ++seq; waits.set(id, r); ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); });
  const targets = [];
  for (const u of urls) targets.push((await call('Target.createTarget', { url: u, background: true })).result.targetId);
  // The last tab in front, like the one a person watches.
  await call('Target.activateTarget', { targetId: targets.at(-1) });
  await new Promise((r) => setTimeout(r, 15_000));
  if (mode === 'frozen') {
    for (const t of targets.slice(0, -1)) {
      const s = (await call('Target.attachToTarget', { targetId: t, flatten: true })).result.sessionId;
      await call('Page.enable', {}, s);
      await call('Page.setWebLifecycleState', { state: 'frozen' }, s);
    }
  }
  const pids = tree(chrome.pid);
  const t0 = ticks(pids);
  await new Promise((r) => setTimeout(r, SECS * 1000));
  const used = ticks(tree(chrome.pid)) - t0;
  const m = mem(tree(chrome.pid));
  console.log(JSON.stringify({ mode, tabs: N, cpu: +((used / 100 / SECS) * 100).toFixed(1), rssMB: Math.round(m.rss / 1024), pssMB: Math.round(m.pss / 1024), procs: tree(chrome.pid).length }));
  ws.close();
  chrome.kill('SIGTERM');
  await new Promise((r) => chrome.once('exit', r));
  xvfb.kill('SIGTERM');
  // Chrome's helpers may still write into the profile for a moment after it exits.
  await new Promise((r) => setTimeout(r, 1500));
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}

// The service's own path: one pipe, the mux, the freezer (idle time 1 ms here, so one tick freezes every tab but the
// last, which stands for the one a person watches).
async function freezerRun(chrome, xvfb, dir) {
  const { CdpMux, PipeTransport } = await import('../../server/cdpmux.ts');
  const { TabFreezer } = await import('../../server/tabfreeze.ts');
  const mux = new CdpMux(new PipeTransport(chrome.stdio[3], chrome.stdio[4]));
  const { cdp } = await mux.caller('agent');
  const targets = [];
  for (const u of urls) targets.push((await cdp.call('Target.createTarget', { url: u, background: true })).targetId);
  await cdp.call('Target.activateTarget', { targetId: targets.at(-1) });
  await new Promise((r) => setTimeout(r, 15_000));
  const freezer = new TabFreezer({ mux, idleMs: 1, keep: () => [targets.at(-1)], tickMs: 3_600_000 });
  await freezer.start();
  const frozen = await freezer.tick();
  const pids = tree(chrome.pid);
  const t0 = ticks(pids);
  await new Promise((r) => setTimeout(r, SECS * 1000));
  const used = ticks(tree(chrome.pid)) - t0;
  const m = mem(tree(chrome.pid));
  console.log(JSON.stringify({ mode: 'freezer', tabs: N, frozen, cpu: +((used / 100 / SECS) * 100).toFixed(1), rssMB: Math.round(m.rss / 1024), pssMB: Math.round(m.pss / 1024), procs: tree(chrome.pid).length }));
  freezer.stop();
  chrome.kill('SIGTERM');
  await new Promise((r) => chrome.once('exit', r));
  xvfb.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 1500));
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}

for (const mode of (process.env.MODES ?? 'taskdesk,throttled,frozen,freezer').split(',')) await run(mode);
srv.close();
