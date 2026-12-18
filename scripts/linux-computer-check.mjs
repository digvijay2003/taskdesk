#!/usr/bin/env node
// "Run on your computer" (electron/computeragent.cjs) in the packaged Linux app: the AppImage, started against a
// stand-in for the server's computer channel (/macchannel on 127.0.0.1), says hello as a Linux computer that can
// spawn, runs a command and a spawned script the server marks `auto` (the person's "without asking"), and leaks no
// AppImage variables into them. Needs a display (xvfb-run).
//
//   node scripts/linux-computer-check.mjs dist-desktop/a/Taskdesk-x86_64.AppImage
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { WebSocketServer } = require('ws');
const image = path.resolve(process.argv[2] || '');
const fail = (why) => {
  console.error(`FAIL: ${why}`);
  process.exit(1);
};

const srv = http.createServer((_q, r) => r.end('<!doctype html><title>Dreamshift</title><div id="root">stand-in</div>'));
const wss = new WebSocketServer({ noServer: true });
srv.on('upgrade', (req, sock, head) => {
  if (req.url !== '/macchannel' || req.headers.origin) return sock.destroy();
  wss.handleUpgrade(req, sock, head, (ws) => wss.emit('connection', ws));
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const port = srv.address().port;

const timer = setTimeout(() => fail('no answer from the app within 120 s'), 120_000);
// A home of its own: the app writes its menu entry and sign-in start there, not into the caller's.
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-computer-'));
const app = spawn(image, [], { env: { ...process.env, HOME: home, XDG_CONFIG_HOME: '', XDG_DATA_HOME: '', TASKDESK_URL: `http://127.0.0.1:${port}`, TASKDESK_COMPUTER_CHANNEL: 'on' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
app.stdout.on('data', (d) => (log += d));
app.stderr.on('data', (d) => (log += d));
app.on('exit', (code) => fail(`the app exited (${code}) before the checks were done\n${log.slice(-3000)}`));

wss.on('connection', (ws) => {
  const out = {};
  ws.on('message', (raw) => {
    const m = JSON.parse(String(raw));
    if (m.t === 'hello') {
      if (m.platform !== 'linux' || !m.caps?.includes('spawn')) fail(`hello ${JSON.stringify(m)}`);
      console.log(`ok: hello from ${m.platform}, app ${m.version}, caps ${m.caps.join(',')}`);
      ws.send(JSON.stringify({ t: 'ready' }));
      ws.send(JSON.stringify({ t: 'run', id: 'r1', auto: true, command: 'echo "kernel=$(uname -s) appimage=${APPIMAGE:-none} appdir=${APPDIR:-none}"', task: { id: 't1', title: 'check' } }));
    } else if (m.t === 'result' && m.id === 'r1') {
      ws.send(JSON.stringify({ t: 'ack', id: 'r1' }));
      if (m.exitCode !== 0 || !/kernel=Linux appimage=none appdir=none/.test(m.output)) fail(`run: ${JSON.stringify(m)}`);
      console.log(`ok: command ran: ${m.output.trim()}`);
      ws.send(JSON.stringify({ t: 'spawn', id: 's1', auto: true, script: 'read x; echo "got $x"', task: { id: 't1', title: 'check' } }));
      ws.send(JSON.stringify({ t: 'stdin', id: 's1', d: Buffer.from('hello\n').toString('base64') }));
      ws.send(JSON.stringify({ t: 'stdin-end', id: 's1' }));
    } else if (m.t === 'out' && m.id === 's1') {
      out.s1 = (out.s1 || '') + Buffer.from(m.d, 'base64').toString();
    } else if (m.t === 'exit' && m.id === 's1') {
      if (m.code !== 0 || !/got hello/.test(out.s1 || '')) fail(`spawn: ${JSON.stringify(m)} ${out.s1}`);
      console.log('ok: spawned process ran with stdin');
      clearTimeout(timer);
      app.removeAllListeners('exit');
      app.kill('SIGTERM');
      srv.close();
      console.log('Run on your computer works in the packaged app.');
      process.exit(0);
    }
  });
});
