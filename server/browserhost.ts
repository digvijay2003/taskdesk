// The browser host (server mode): keeps the server browser's Chromes (and their Xvfb screens) running in their own
// systemd unit, taskdesk-browser.service, so a restart of taskdesk.service (every deploy) no longer closes them. A
// sign-in in the middle of a code, a filled form, a page's session storage: all of it survives a deploy.
//
// The service talks to it over a unix socket in the browser directory (0700, same user). One connection per profile:
//   → {"op":"ensure","name","bin","dir","args":[...],"env":{...},"xvfb":"/usr/bin/Xvfb"|null}\n
//   ← {"ok":true,"pid","display","adopted":bool,"lastExit":...}\n   then the connection is that Chrome's CDP pipe
//      (JSON messages ended by NUL, as with --remote-debugging-pipe). A new connection for the same profile replaces
//      the old one. When the service goes away, the host detaches its sessions and Chrome keeps running.
//   → {"op":"stop","name"}\n         closes that Chrome properly (Browser.close, then SIGTERM, SIGKILL)
//   → {"op":"status"}\n              ← {"ok":true,"browsers":[{name,pid,display,startedAt,attached}]}
//   → {"op":"proxy","config":{fallback,routes,exits,routesFile}}\n   ← {"ok":true,"port","closed"}
//      The local proxy (browserproxy.ts) all its Chromes use: started once, it keeps its port as long as the host runs;
//      new settings (each service start, each route change) apply at once, without a Chrome restart.
//
// Message ids are mapped (the host's own ids on the pipe), so an answer Chrome sends late to a service that is gone
// never reaches the next one under a reused id. It imports little from the rest of server/ (browserproxy.ts, datahome.ts)
// and kit/lib/endprocess.cjs: it changes rarely, and only a change to this file, browserproxy.ts, localhosts.ts or its
// unit restarts it (install-server.sh), which ends the browsers.
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SiteProxy, type ProxyConfig } from './browserproxy.ts';
import { endProcess } from '../kit/lib/endprocess.cjs';
import { homeData } from './datahome.ts';

type Ensure = { op: 'ensure'; name: string; bin: string; dir: string; args: string[]; env?: Record<string, string>; xvfb?: string | null };
type Exit = { code: number | null; signal: string | null; at: number; stderr: string[] };

const NAME = /^[A-Za-z0-9_.-]{1,64}$/;
/** The Xvfb screen: as large as a big monitor (same as xdisplay.ts). */
const SCREEN = '2560x1600x24';

/** One Xvfb, kept running on the same display number. */
class Display {
  display: string | null = null;
  private proc: ChildProcess | null = null;
  private starting: Promise<string | null> | null = null;
  private stopped = false;
  private readonly bin: string;
  constructor(bin: string) {
    this.bin = bin;
  }

  get(): Promise<string | null> {
    if (this.display && this.proc && this.proc.exitCode === null) return Promise.resolve(this.display);
    this.starting ??= this.run().finally(() => (this.starting = null));
    return this.starting;
  }

  private run(): Promise<string | null> {
    return new Promise((resolve) => {
      const args = [...(this.display ? [this.display] : ['-displayfd', '3']), '-screen', '0', SCREEN, '-nolisten', 'tcp', '-noreset'];
      const proc = spawn(this.bin, args, { stdio: ['ignore', 'ignore', 'pipe', 'pipe'] });
      this.proc = proc;
      let done = false;
      const finish = (v: string | null) => {
        if (done) return;
        done = true;
        if (v) this.display = v;
        resolve(v);
      };
      if (this.display) setTimeout(() => finish(this.display), 300);
      else {
        let buf = '';
        proc.stdio[3]?.on('data', (d: Buffer) => {
          buf += d.toString();
          const n = /(\d+)\s*$/.exec(buf.trim());
          if (buf.includes('\n') && n) finish(`:${n[1]}`);
        });
      }
      proc.stderr?.on('data', () => {});
      proc.on('error', (e) => {
        log(`xvfb did not start: ${e.message}`);
        finish(null);
      });
      proc.on('exit', (code, signal) => {
        finish(null);
        if (this.proc !== proc || this.stopped || !this.display) return;
        log(`xvfb ${this.display} exited (${signal ?? code}); starting it again`);
        setTimeout(() => void this.get(), 1_000).unref();
      });
      setTimeout(() => finish(null), 10_000).unref();
    });
  }

  stop() {
    this.stopped = true;
    if (this.proc) void endProcess(this.proc, { graceMs: 5_000 });
  }
}

/** One profile's Chrome over the pipe, and the service connection that uses it now. */
export class Browser {
  proc: ChildProcess | null = null;
  display: string | null = null;
  startedAt = 0;
  lastExit: Exit | null = null;
  args: string[] = [];
  private client: net.Socket | null = null;
  private gen = 0;
  private buf = '';
  private seq = 1_000_000;
  /** host id → the client's id, and which connection asked. */
  private ids = new Map<number, { id: number; gen: number }>();
  /** Sessions the current connection opened (detached when it goes, so they do not pile up in Chrome). */
  private sessions = new Set<string>();
  private stderr: string[] = [];
  private screen: Display | null = null;

  readonly name: string;
  constructor(name: string) {
    this.name = name;
  }

  alive() {
    return !!this.proc && this.proc.exitCode === null && this.proc.signalCode === null;
  }

  // Keep the alive check, display setup and spawn together. A stop waits for a pending
  // launch, and a reconnect waits for the old Chrome to exit before checking for adoption.
  private lifecycle: Promise<void> = Promise.resolve();

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.lifecycle.then(operation);
    // Report failures to the caller while allowing the next request to retry.
    this.lifecycle = result.then(() => {}, () => {});
    return result;
  }

  ensure(req: Ensure) {
    return this.enqueue(() => this.startOrAdopt(req));
  }

  private async startOrAdopt(req: Ensure): Promise<{ adopted: boolean }> {
    if (this.alive()) return { adopted: true };
    if (req.xvfb) {
      this.screen ??= new Display(req.xvfb);
      this.display = await this.screen.get();
    } else this.display = null;
    fs.mkdirSync(req.dir, { recursive: true, mode: 0o700 });
    // A Chrome that died hard leaves its singleton lock; a second start would refuse the profile.
    for (const f of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) fs.rmSync(path.join(req.dir, f), { force: true });
    const env: NodeJS.ProcessEnv = { ...(req.env ?? {}) };
    if (this.display) env.DISPLAY = this.display;
    const proc = spawn(req.bin, req.args, { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'], env });
    this.proc = proc;
    this.args = req.args;
    this.startedAt = Date.now();
    this.stderr = [];
    this.buf = '';
    this.ids.clear();
    this.sessions.clear();
    proc.stderr?.on('error', () => {});
    proc.stderr?.on('data', (d: Buffer) => {
      for (const line of d.toString('utf8').split('\n')) {
        if (!line.trim()) continue;
        this.stderr.push(line.slice(0, 300));
        if (this.stderr.length > 20) this.stderr.shift();
      }
    });
    const out = proc.stdio[3] as NodeJS.WritableStream;
    out.on('error', () => {});
    const inp = proc.stdio[4] as NodeJS.ReadableStream;
    inp.on('error', () => {});
    inp.setEncoding('utf8');
    inp.on('data', (d: string) => this.fromChrome(d));
    await new Promise<void>((resolve, reject) => {
      proc.once('spawn', () => resolve());
      proc.once('error', (e) => reject(e));
    });
    proc.on('exit', (code, signal) => {
      if (this.proc !== proc) return;
      this.lastExit = { code, signal, at: Date.now(), stderr: [...this.stderr] };
      this.proc = null;
      log(`[${this.name}] Chrome exited (${signal ?? code})`);
      // The service sees its connection close and starts it again (with its own back-off).
      this.client?.destroy();
      this.client = null;
    });
    log(`[${this.name}] Chrome started (pid ${proc.pid}${this.display ? `, window on ${this.display}` : ', headless'})`);
    return { adopted: false };
  }

  private toChrome(s: string) {
    const out = this.proc?.stdio[3] as (NodeJS.WritableStream & { destroyed?: boolean }) | undefined;
    if (!out || out.destroyed) return;
    out.write(s + '\0');
  }

  private fromChrome(d: string) {
    this.buf += d;
    let i: number;
    while ((i = this.buf.indexOf('\0')) >= 0) {
      const s = this.buf.slice(0, i);
      this.buf = this.buf.slice(i + 1);
      if (s) this.route(s);
    }
  }

  private route(s: string) {
    // Events start with "method" (Chrome writes it first); everything else is an answer to an id.
    if (s.startsWith('{"method"')) {
      if (s.startsWith('{"method":"Target.attachedToTarget"') || s.startsWith('{"method":"Target.detachedFromTarget"')) {
        try {
          const m = JSON.parse(s);
          const sid = m.params?.sessionId;
          if (typeof sid === 'string' && !m.sessionId) {
            if (m.method === 'Target.attachedToTarget') this.sessions.add(sid);
            else this.sessions.delete(sid);
          }
        } catch {}
      }
      this.client?.write(s + '\0');
      return;
    }
    let m: { id?: number; result?: { sessionId?: unknown }; sessionId?: string };
    try {
      m = JSON.parse(s);
    } catch {
      return;
    }
    if (typeof m.id !== 'number') {
      this.client?.write(s + '\0');
      return;
    }
    const who = this.ids.get(m.id);
    if (!who) return; // the host's own call (detach on disconnect)
    this.ids.delete(m.id);
    if (who.gen !== this.gen || !this.client) return; // asked by a connection that is gone
    if (!m.sessionId && typeof m.result?.sessionId === 'string') this.sessions.add(m.result.sessionId);
    m.id = who.id;
    this.client.write(JSON.stringify(m) + '\0');
  }

  /** The service's connection for this profile from now on (the old one, if any, is closed). */
  attach(sock: net.Socket, rest: Buffer) {
    this.detach();
    const gen = ++this.gen;
    this.client = sock;
    const decoder = new StringDecoder('utf8');
    let buf = '';
    const onData = (d: Buffer) => {
      if (this.gen !== gen) return;
      buf += decoder.write(d);
      let i: number;
      while ((i = buf.indexOf('\0')) >= 0) {
        const s = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!s) continue;
        let m: { id?: number };
        try {
          m = JSON.parse(s);
        } catch {
          continue;
        }
        if (typeof m.id === 'number') {
          const id = ++this.seq;
          this.ids.set(id, { id: m.id, gen });
          m.id = id;
        }
        this.toChrome(JSON.stringify(m));
      }
    };
    sock.on('data', onData);
    const gone = () => {
      if (this.gen === gen) this.detach();
    };
    sock.on('close', gone);
    sock.on('error', gone);
    if (rest.length) onData(rest);
  }

  /** The service went away: its sessions end, its pending answers are dropped; Chrome keeps running. */
  private detach() {
    const c = this.client;
    if (!c) return;
    this.client = null;
    this.gen++;
    for (const sid of this.sessions) this.call('Target.detachFromTarget', { sessionId: sid });
    this.sessions.clear();
    // A connection that waited for new tabs (auto-attach with waitForDebuggerOnStart) must not leave them paused.
    this.call('Target.setAutoAttach', { autoAttach: false, waitForDebuggerOnStart: false, flatten: true });
    this.call('Target.setDiscoverTargets', { discover: false });
    for (const [id, w] of this.ids) if (w.gen !== this.gen) this.ids.delete(id);
    c.destroy();
  }

  private call(method: string, params: Record<string, unknown>) {
    if (!this.alive()) return;
    this.toChrome(JSON.stringify({ id: ++this.seq, method, params }));
  }

  stop() {
    return this.enqueue(() => this.stopChrome());
  }

  private async stopChrome() {
    this.detach();
    const proc = this.proc;
    if (!proc || !this.alive()) return;
    const exited = new Promise<void>((r) => proc.once('exit', () => r()));
    // Browser.close quits like a person would: cookies and local storage are written to the profile first.
    this.call('Browser.close', {});
    if (await Promise.race([exited.then(() => true), sleep(5_000).then(() => false)])) return;
    await endProcess(proc, { graceMs: 5_000 });
  }

  status() {
    return { name: this.name, pid: this.proc?.pid ?? null, display: this.display, startedAt: this.startedAt, attached: !!this.client, lastExit: this.lastExit };
  }

  endScreen() {
    this.screen?.stop();
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (s: string) => console.log(`[browser-host] ${s}`);

/** The host's socket: next to the profiles (the service finds it there). */
export function hostSocket(env: NodeJS.ProcessEnv = process.env): string {
  if (env.TASKDESK_BROWSER_HOST_SOCKET) return env.TASKDESK_BROWSER_HOST_SOCKET;
  const data = env.TASKDESK_DATA ?? homeData(env.HOME ?? '/tmp');
  return path.join(data, 'browser', 'host.sock');
}

export function startHost(sockPath = hostSocket()) {
  const browsers = new Map<string, Browser>();
  let proxy: SiteProxy | null = null;
  fs.mkdirSync(path.dirname(sockPath), { recursive: true, mode: 0o700 });
  fs.rmSync(sockPath, { force: true });
  const server = net.createServer((sock) => {
    sock.on('error', () => {});
    let head = Buffer.alloc(0);
    const onHead = (d: Buffer) => {
      head = Buffer.concat([head, d]);
      const nl = head.indexOf(10);
      if (nl < 0) {
        if (head.length > 1_000_000) sock.destroy();
        return;
      }
      sock.off('data', onHead);
      const line = head.subarray(0, nl).toString('utf8');
      const rest = head.subarray(nl + 1);
      void handle(line, rest);
    };
    const reply = (o: unknown) => sock.write(JSON.stringify(o) + '\n');
    const handle = async (line: string, rest: Buffer) => {
      let req: Partial<Omit<Ensure, 'op'>> & { op?: string };
      try {
        req = JSON.parse(line);
      } catch {
        reply({ ok: false, error: 'bad request' });
        return void sock.end();
      }
      if (req.op === 'status') {
        reply({ ok: true, browsers: [...browsers.values()].map((b) => b.status()) });
        return void sock.end();
      }
      if (req.op === 'proxy') {
        const config = (req as { config?: ProxyConfig }).config;
        if (!config || typeof config !== 'object') {
          reply({ ok: false, error: 'bad proxy config' });
          return void sock.end();
        }
        try {
          proxy ??= new SiteProxy((l) => log(`[proxy] ${l}`));
          const port = await proxy.listen();
          const closed = proxy.configure(config);
          reply({ ok: true, port, closed });
        } catch (e) {
          reply({ ok: false, error: `the local proxy did not start: ${(e as Error).message}` });
        }
        return void sock.end();
      }
      if (typeof req.name !== 'string' || !NAME.test(req.name)) {
        reply({ ok: false, error: 'bad profile name' });
        return void sock.end();
      }
      if (req.op === 'stop') {
        await browsers.get(req.name)?.stop();
        reply({ ok: true });
        return void sock.end();
      }
      if (req.op !== 'ensure' || typeof req.bin !== 'string' || typeof req.dir !== 'string' || !Array.isArray(req.args)) {
        reply({ ok: false, error: 'bad request' });
        return void sock.end();
      }
      let b = browsers.get(req.name);
      if (!b) browsers.set(req.name, (b = new Browser(req.name)));
      try {
        const { adopted } = await b.ensure(req as Ensure);
        if (sock.destroyed) return;
        reply({ ok: true, pid: b.proc?.pid ?? null, display: b.display, adopted, sameArgs: JSON.stringify(b.args) === JSON.stringify(req.args), proxyArgs: b.args.filter((a) => a.startsWith('--proxy-')), lastExit: b.lastExit });
        b.attach(sock, rest);
      } catch (e) {
        reply({ ok: false, error: `Chrome did not start: ${(e as Error).message}`, lastExit: b.lastExit });
        sock.end();
      }
    };
    sock.on('data', onHead);
  });
  server.listen(sockPath, () => {
    fs.chmodSync(sockPath, 0o600);
    log(`listening on ${sockPath}`);
  });
  const shutdown = async () => {
    server.close();
    proxy?.close();
    await Promise.race([Promise.all([...browsers.values()].map((b) => b.stop())), sleep(12_000)]);
    for (const b of browsers.values()) b.endScreen();
    fs.rmSync(sockPath, { force: true });
    process.exit(0);
  };
  process.once('SIGTERM', () => void shutdown());
  process.once('SIGINT', () => void shutdown());
  return { server, browsers, proxy: () => proxy };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) startHost();
