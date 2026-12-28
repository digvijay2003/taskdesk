#!/usr/bin/env node
// Counts what React draws again in the REAL built Web UI when another chat changes (.claude/rules/desktop-smooth.md,
// "Task list and sidebar rows"). A test instance with fake engines, headless Chrome with a tiny React DevTools hook
// (React calls it after every commit, also in production builds): per commit it walks only the fibers React worked on
// and counts the components that ran, sorted by where they draw (a sidebar row `.srow`, the open chat's message list
// `.chat-body`, the rest of the open chat `.chat-col`).
//
// Chat B is open; chat A changes:
//   rename  one live `task` message of A (its title)
//   turn    a whole agent turn in A (busy, events, the done card, busy off)
//
//   pnpm build && node scripts/render-count.mjs [--assert] [--chats 12] [--shot after.png] [--owner]
// `--assert` fails unless a rename of A draws at most A's row, nothing of chat B and at most RENAME_BUDGET components
// in all (App's chrome is memo: web/SideChrome.tsx), and a turn in A draws nothing of B. `--owner` lists where they sit.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, newPage } from './headless.mjs';
import { startFakeEngine } from './chat-e2e-fakes.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const ASSERT = args.includes('--assert');
const CHATS = Math.max(2, Number(opt('chats', '12')));
const SHOT = opt('shot', '');
// --owner: also list where the drawn components sit below App (best with `vite build --minify false`, which keeps the names).
const OWNER = args.includes('--owner');
// --assert: at most this many components for a rename of A (App itself, A's row, what shows its counts).
const RENAME_BUDGET = 80;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(`[render-count ${new Date().toISOString().slice(11, 19)}]`, ...a);

if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) {
  console.error('dist/index.html is missing: run `pnpm build` first.');
  process.exit(2);
}

/** Runs in the page before React: React registers with it and calls onCommitFiberRoot after each commit. */
export const HOOK = `(() => {
  const s = { commits: 0, total: 0, rows: new Set(), chatList: 0, chat: 0, why: {}, mountAt: 0 };
  // Function, class, forwardRef, memo and simple memo components.
  const COMPOSITE = new Set([0, 1, 11, 14, 15]);
  const PERFORMED_WORK = 1;
  const hostOf = (f) => { while (f && f.tag !== 5 && f.tag !== 6) f = f.child; return f ? f.stateNode : null; };
  const nameOf = (f) => f.type && (typeof f.type === 'string' ? f.type + '.' + String(f.memoizedProps && f.memoizedProps.className || '').split(' ')[0] : (f.type.displayName || f.type.name || (f.type.type && (f.type.type.displayName || f.type.type.name)) || (f.type.render && f.type.render.name))) || '?';
  const visit = (next, prev, owner) => {
    if (COMPOSITE.has(next.tag) && (next.flags & PERFORMED_WORK)) {
      s.total++;
      let n = hostOf(next.child);
      if (n && n.nodeType === 3) n = n.parentElement;
      if (s.owners) s.owners[owner || 'outside App'] = (s.owners[owner || 'outside App'] || 0) + 1;
      if (n && n.closest) {
        const row = n.closest('.srow');
        if (row) {
          s.rows.add(row);
          // Which props of the row's component changed (a memo row draws again only for one of them).
          const a = next.alternate && next.alternate.memoizedProps, b = next.memoizedProps;
          if (a && b && a !== b && 'on' in b) for (const k of Object.keys(b)) if (a[k] !== b[k]) s.why[k] = (s.why[k] || 0) + 1;
        }
        else if (n.closest('.chat-body')) s.chatList++;
        else if (n.closest('.chat-col')) s.chat++;
      }
    }
    // A subtree React did not work on keeps its children: nothing in it ran.
    if (prev && next.child === prev.child) return;
    for (let c = next.child; c; c = c.sibling) {
      // --owner: the path below App (5 levels deep) a component belongs to ("App > … > aside.side > div.seg-row > SideViews").
      const o = owner ? (owner.split(' > ').length < 6 ? owner + ' > ' + nameOf(c) : owner) : nameOf(next) === 'App' ? 'App > ' + nameOf(c) : undefined;
      visit(c, c.alternate, o);
    }
  };
  window.__renderCount = {
    // How long until a clock draws on its own: the app's 30 s clock (from its first commit) or the next minute (Chat's
    // relative times). A measurement must not span one of them.
    quietFor() {
      const now = performance.now();
      const app = s.mountAt ? 30000 - ((now - s.mountAt) % 30000) : 30000;
      return Math.min(app, 60000 - (Date.now() % 60000));
    },
    reset(owners) { s.owners = owners ? {} : null; s.commits = 0; s.total = 0; s.rows = new Set(); s.chatList = 0; s.chat = 0; s.why = {}; },
    read() { return { ...(s.owners ? { owners: Object.fromEntries(Object.entries(s.owners).sort((a, b) => b[1] - a[1]).slice(0, 30)) } : {}), commits: s.commits, components: s.total, rows: s.rows.size, chatList: s.chatList, chat: s.chat, rowProps: s.why }; },
  };
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    renderers: new Map(), supportsFiber: true, isDisabled: false,
    inject(r) { this.renderers.set(1, r); return 1; },
    checkDCE() {}, onScheduleFiberRoot() {}, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {},
    onCommitFiberRoot(_id, root) { if (!s.mountAt) s.mountAt = performance.now(); s.commits++; const cur = root.current; visit(cur, cur.alternate); },
  };
})()`;

const freePort = () =>
  new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-render-count-'));
let base = '';
async function api(method, p, body) {
  const res = await fetch(`${base}${p}`, {
    method,
    headers: { 'x-taskdesk': '1', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${p}: ${res.status} ${text.slice(0, 300)}`);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function startInstance() {
  const port = await freePort();
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith('TASKDESK_') || k.startsWith('DREAMSHIFT_') || k.startsWith('CANARY_')) delete env[k];
  const home = path.join(data, 'home');
  fs.mkdirSync(home, { recursive: true });
  Object.assign(env, {
    HOME: home,
    TASKDESK_DATA: path.join(data, 'data'),
    TASKDESK_PORT: String(port),
    TASKDESK_OWN_LOOP: '1',
    TASKDESK_LOOP_CONTEXT: '128000',
    TASKDESK_CLAUDE: path.join(data, 'no-claude'),
    TASKDESK_MOBILE: '0',
    TASKDESK_BROWSER: 'off',
    TASKDESK_PUSH_RELAY: 'off',
    TASKDESK_RETRO: 'off',
    TASKDESK_CARE_REPAIR: 'off',
    TASKDESK_RELOGIN: 'off',
    TASKDESK_WHATSAPP: 'off',
    TASKDESK_TELEGRAM: 'off',
    TASKDESK_SLACK: 'off',
    TASKDESK_DISCORD: 'off',
    TASKDESK_EMAIL: 'off',
    TASKDESK_INBOX_SYNC: 'off',
    TASKDESK_VERSION_CHECK: 'off',
    TASKDESK_REPORT_URL: 'off',
    TASKDESK_HEAVY_SLOTS: 'off',
    TASKDESK_RELAY: 'off',
  });
  const logFile = fs.openSync(path.join(data, 'service.log'), 'w');
  const child = spawn(process.execPath, [path.join(ROOT, 'server/index.ts')], { env, stdio: ['ignore', logFile, logFile] });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null) throw new Error(`test instance exited (${child.exitCode}); see ${data}/service.log`);
    if (await fetch(`${url}/api/settings`, { headers: { 'x-taskdesk': '1' } }).then((r) => r.ok, () => false)) return { child, url };
    await sleep(250);
  }
  child.kill();
  throw new Error('test instance did not answer within 30 s');
}

/** Waits until a chat's turn is over (not busy, nothing queued) for a while. */
async function settle(id, timeoutMs = 45_000) {
  const t0 = Date.now();
  let idleSince = 0;
  for (;;) {
    const t = await api('GET', `/api/tasks/${id}`);
    if (t.busy || (t.queue?.length ?? 0) > 0) idleSince = 0;
    else if (!idleSince) idleSince = Date.now();
    else if (Date.now() - idleSince > 800 && Date.now() - t0 > 1500) return t;
    if (Date.now() - t0 > timeoutMs) throw new Error(`chat ${id} did not settle within ${timeoutMs} ms`);
    await sleep(200);
  }
}

async function main() {
  const fake = await startFakeEngine('fake-a');
  const { child, url } = await startInstance();
  base = url;
  const { browser, close } = await launch();
  const results = {};
  let failed = false;
  try {
    await api('POST', '/api/settings', { name: 'Render', onboarded: true, memory: 'off', lang: 'en' });
    await api('POST', '/api/providers', { kind: 'ollama', baseUrl: fake.url, models: [fake.model] });
    const work = path.join(data, 'work');
    fs.mkdirSync(work, { recursive: true });
    const ids = [];
    for (let i = 0; i < CHATS; i++) {
      const t = await api('POST', '/api/tasks', { prompt: `Chat ${i + 1}: say hello`, cwd: work, provider: 'ollama', model: fake.model });
      ids.push(t.id);
    }
    for (const id of ids) await settle(id);
    const [a, b] = ids;
    log(`${CHATS} chats ready; A=${a} B=${b} (open)`);

    const page = await newPage(browser, { width: 1280, height: 900 });
    await page.onNewDocument(HOOK);
    await page.goto(`${base}/#/t/${b}`, { wait: 2500 });
    const ready = await page.eval(() => ({ rows: document.querySelectorAll('.srow').length, chat: !!document.querySelector('.chat-body'), hook: !!window.__renderCount, open: document.querySelector('.chat-title')?.textContent?.trim() ?? '' }));
    if (!ready.hook || !ready.chat || ready.rows < CHATS) throw new Error(`page not ready: ${JSON.stringify(ready)}`);
    // The open chat must be another one than A (the app may open the top chat of its list instead of B).
    if (ready.open.startsWith('Chat 1:')) throw new Error(`chat A is open: ${ready.open}`);
    log(`open chat: ${ready.open}`);
    await sleep(1500);

    const measure = async (name, act, wait, needMs) => {
      // Away from the clocks that draw anyway (the app's 30 s tick, the minute of Chat's relative times).
      for (;;) {
        const quiet = await page.eval(() => window.__renderCount.quietFor());
        if (quiet > needMs) break;
        await sleep(quiet + 1500);
      }
      await page.eval((o) => window.__renderCount.reset(o), OWNER);
      const before = await page.metrics();
      await act();
      await wait();
      const after = await page.metrics();
      const r = await page.eval(() => window.__renderCount.read());
      // The page's main-thread script time while it ran (rough: also timers that tick anyway).
      r.scriptMs = Math.round((after.ScriptDuration - before.ScriptDuration) * 1000);
      results[name] = r;
      log(`${name}: ${JSON.stringify(r)}`);
      return r;
    };

    const rename = await measure(
      'rename',
      () => api('POST', `/api/tasks/${a}/rename`, { title: 'Renamed chat A' }),
      async () => {
        for (let i = 0; i < 50; i++) {
          if (await page.eval(() => [...document.querySelectorAll('.srow')].some((e) => e.textContent.includes('Renamed chat A')))) break;
          await sleep(100);
        }
        await sleep(800);
      },
      8_000,
    );
    const turn = await measure(
      'turn',
      () => api('POST', `/api/tasks/${a}/reply`, { text: 'One more time please', mode: 'continue' }),
      async () => {
        await sleep(500);
        await settle(a);
        await sleep(800);
      },
      20_000,
    );
    if (SHOT) await page.screenshot(path.resolve(SHOT));
    if (page.errors.length) throw new Error(`page errors: ${page.errors.join(' | ')}`);
    if (ASSERT) {
      const why = [];
      if (rename.rows > 1) why.push(`rename of A drew ${rename.rows} sidebar rows (want 1)`);
      if (rename.components > RENAME_BUDGET) why.push(`rename of A drew ${rename.components} components (want at most ${RENAME_BUDGET}: is a piece of App's chrome no longer memo? see --owner)`);
      if (rename.chatList > 0 || rename.chat > 0) why.push(`rename of A drew chat B (${rename.chatList} in its message list, ${rename.chat} around it)`);
      if (turn.chatList > 0 || turn.chat > 0) why.push(`a turn in A drew chat B (${turn.chatList} in its message list, ${turn.chat} around it)`);
      if (why.length) {
        failed = true;
        console.error(`render-count: FAIL\n  ${why.join('\n  ')}`);
      } else log('PASS');
    }
  } finally {
    await close().catch(() => {});
    // The server still writes into its data folder while it shuts down: wait for it to exit (at most 5 s), and a
    // cleanup that still races it only leaves the temp folder behind, it never fails the check (ENOTEMPTY in CI).
    const exited = child.exitCode !== null ? Promise.resolve() : new Promise((r) => child.once('exit', r));
    child.kill();
    await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
    fake.close?.();
  }
  console.log(JSON.stringify(results));
  if (!failed) {
    try {
      fs.rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch (e) {
      console.error(`render-count: left ${data} behind (${e.code || e.message})`);
    }
  }
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
