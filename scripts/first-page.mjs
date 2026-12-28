#!/usr/bin/env node
// The first page of a fresh install in the REAL built Web UI (#5732): a test instance on an empty data folder, headless
// Chrome at a desktop and a phone width. The welcome tour's practice demo (web/demo.html?practice=1, its coach
// web/PracticeCoach.tsx) runs first there. Fails on a render error (React #185, "Maximum update depth exceeded" came
// from an endless mark-read loop between the app and the demo), on the error page, on a coach that does not show, and
// on a demo that is asked to mark a chat read again and again (the loop itself, also when the timing lets React live).
//
//   pnpm build && node scripts/first-page.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, newPage } from './headless.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(`[first-page ${new Date().toISOString().slice(11, 19)}]`, ...a);
// How often the demo may be asked to mark a chat read while the page sits still: once per chat that opens is plenty.
const SEEN_BUDGET = 6;
const WIDTHS = [1100, 390];

if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) {
  console.error('dist/index.html is missing: run `pnpm build` first.');
  process.exit(2);
}

/** Runs in every frame before its scripts: counts the demo's mark-read calls through whatever `fetch` the page sets. */
const COUNT_SEEN = `(() => {
  let current = window.fetch;
  window.__seenCalls = 0;
  const wrap = (f) => function (input, init) {
    const url = typeof input === 'string' ? input : input && input.url ? input.url : String(input);
    if (/\\/api\\/tasks\\/[^/]+\\/seen/.test(url)) window.__seenCalls++;
    return f.apply(this, arguments);
  };
  Object.defineProperty(window, 'fetch', { configurable: true, get: () => current, set: (f) => { current = typeof f === 'function' ? wrap(f) : f; } });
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

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-first-page-'));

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

async function main() {
  const { child, url } = await startInstance();
  const { browser, close } = await launch();
  const problems = [];
  const consoleErrors = [];
  browser.on((m) => {
    if (m.method !== 'Runtime.consoleAPICalled' || m.params.type !== 'error') return;
    const text = m.params.args.map((a) => a.value ?? a.description ?? '').join(' ');
    if (/React error|Maximum update depth|render error/i.test(text)) consoleErrors.push(text.split('\n')[0].slice(0, 200));
  });
  try {
    for (const width of WIDTHS) {
      const page = await newPage(browser, { width, height: 800 });
      await page.onNewDocument(COUNT_SEEN);
      await page.goto(`${url}/`, { wait: 1000 });
      // The coach shows in the practice frame; then the page sits still for a while, as a person reading it.
      let state = null;
      for (let i = 0; i < 40; i++) {
        state = await page.eval(() => {
          const f = document.querySelector('iframe');
          const d = f && f.contentDocument;
          const w = f && f.contentWindow;
          return {
            frame: !!d,
            coach: !!d && !!d.querySelector('.pr-coach'),
            error: /hit an error/i.test(document.body.innerText) || (!!d && !!d.body && /hit an error/i.test(d.body.innerText)),
            seen: w ? w.__seenCalls ?? 0 : 0,
          };
        });
        if (state.coach || state.error) break;
        await sleep(250);
      }
      await sleep(5000);
      state = await page.eval(() => {
        const f = document.querySelector('iframe');
        const d = f && f.contentDocument;
        const w = f && f.contentWindow;
        return {
          frame: !!d,
          coach: !!d && !!d.querySelector('.pr-coach'),
          chats: !!d && !!d.querySelector('.srow'),
          error: /hit an error/i.test(document.body.innerText) || (!!d && !!d.body && /hit an error/i.test(d.body.innerText)),
          seen: w ? w.__seenCalls ?? 0 : 0,
        };
      });
      log(`${width} px:`, JSON.stringify(state));
      if (!state.frame) problems.push(`${width} px: no practice demo on the first page`);
      if (state.error) problems.push(`${width} px: the error page shows`);
      if (!state.coach) problems.push(`${width} px: the coach does not show`);
      if (!state.chats) problems.push(`${width} px: the demo's chat list does not show`);
      if (state.seen > SEEN_BUDGET) problems.push(`${width} px: the demo was asked to mark a chat read ${state.seen} times (at most ${SEEN_BUDGET}): a mark-read loop`);
      for (const e of page.errors) problems.push(`${width} px: page error ${String(e).split('\n')[0].slice(0, 200)}`);
      await page.close();
    }
    for (const e of consoleErrors) problems.push(`console: ${e}`);
  } finally {
    await close().catch(() => {});
    child.kill('SIGTERM');
    await sleep(500);
    fs.rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  if (problems.length) {
    console.error(`first page: FAIL\n${[...new Set(problems)].map((p) => `  ${p}`).join('\n')}`);
    process.exit(1);
  }
  log(`first page: ok at ${WIDTHS.join(' and ')} px, the practice demo and its coach show, no render error`);
}

main().catch((e) => {
  console.error(`first-page could not run: ${e.stack || e.message}`);
  process.exit(2);
});
