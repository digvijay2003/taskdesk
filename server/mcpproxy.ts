// Shared connectors. A local (stdio) connector is one process for all sessions instead of one per session (with
// 9 sessions that was ~3.5 GB of npm/node processes). It runs in this service and reaches each session through the
// SDK's control protocol; sessions on another place get every connector this way (same logins, no key leaves this Mac).
// One upstream connection per connector serves every session (started when first needed, closed when idle);
// the answers to initialize and the */list calls are cached, so a new session does not start every server.
// Multiplayer: a person's own connectors never go through here (their session reaches their taskdesk gateway
// itself, mcp.ts personSessionMcp); this proxy only shares Dreamshift's own servers (the server browser), and never
// with the service's connector logins.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { writeFileAtomicAsync } from '../kit/lib/writeatomic.cjs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport, StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { PromptListChangedNotificationSchema, ResourceListChangedNotificationSchema, ResultSchema, ToolListChangedNotificationSchema, type JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import type { McpServerConfig, McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk';
import { cleanEnv } from './env.ts';
import { isServer } from './mode.ts';
import { isMultiplayer } from './people.ts';
import { readLive, updateLive } from './accounts.ts';
import { ReadBuffer, serializeMessage } from '@modelcontextprotocol/sdk/shared/stdio.js';
import { spawnOnMac, type MacProc } from './macchannel.ts';
import { realPointerUse, realPointerRefusal, withPanelNote, PANEL_NOTE } from './macpointer.ts';
import { userName } from './settings.ts';
import { DEFAULT_SERVICE, findSecret } from './secrets.ts';
import { APP_TOKEN_KEY, loadToken } from '../kit/lib/github.mjs';
import { placeholders } from '../kit/lib/util.mjs';
import { homeConfig, homeData } from './datahome.ts';

const DATA_DIR = process.env.TASKDESK_DATA ?? homeData();
const CACHE_FILE = path.join(DATA_DIR, 'mcp-cache.json');
const CACHE_TTL = 24 * 3600_000;
const IDLE_MS = 15 * 60_000;
const CALL_TIMEOUT = 30 * 60_000;

type Cfg = McpServerConfig & { person?: string | null; command?: string; args?: string[]; env?: Record<string, string>; url?: string; headers?: Record<string, string>; headersHelper?: string; /** Headers from a helper that ran elsewhere (a person's kit): checked, sent as they are, never expanded. */ fixedHeaders?: Record<string, string>; /** A person's connector on a shared server: no ${VAR} is filled from this service's environment. */ noExpand?: boolean; type?: string; /** type 'mac': the computer's platform when it is not a Mac (cua_pc). */ computer?: string };
type Cached = { at: number; init?: { capabilities: unknown; serverInfo: unknown; instructions?: string }; lists: Record<string, unknown> };

/** Legacy monolithic cache files larger than this are parsed and pruned off the main thread so startup stays responsive. */
const OFF_THREAD_CACHE_BYTES = 8 * 1024 * 1024;
const HASHED_CACHE_KEY = /^(.+):[0-9a-f]{12}$/;

let cache: Record<string, Cached> | null = null;
let cacheLoading: Promise<Record<string, Cached>> | null = null;

function sanitizeCache(raw: unknown): Record<string, Cached> {
  const out = raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...(raw as Record<string, Cached>) } : {};
  for (const [key, entry] of Object.entries(out)) {
    if (!Number.isFinite(entry?.at) || !entry.lists || typeof entry.lists !== 'object' || Array.isArray(entry.lists)) delete out[key];
  }
  return out;
}

/** Parses and prunes an oversized legacy mcp-cache.json in a short-lived worker thread so the main event loop never stalls. */
function loadLargeCacheOffThread(file: string, now: number): Promise<{ entries: Record<string, Cached>; pruned: number }> {
  const script = `
    const { parentPort, workerData } = require('node:worker_threads');
    const fs = require('node:fs');
    const HASHED = /^(.+):[0-9a-f]{12}$/;
    let out = {};
    let pruned = 0;
    try {
      const raw = JSON.parse(fs.readFileSync(workerData.file, 'utf8'));
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) out = raw;
      for (const [k, v] of Object.entries(out)) {
        if (!Number.isFinite(v?.at) || !v.lists || typeof v.lists !== 'object' || Array.isArray(v.lists) || !(workerData.now - v.at < workerData.keep)) {
          delete out[k];
          pruned++;
        }
      }
      const newest = new Map();
      for (const [k, v] of Object.entries(out)) {
        const m = HASHED.exec(k);
        if (!m) continue;
        const prev = newest.get(m[1]);
        if (!prev || v.at > prev.at) newest.set(m[1], { key: k, at: v.at });
      }
      for (const k of Object.keys(out)) {
        const m = HASHED.exec(k);
        if (!m) continue;
        if (newest.get(m[1])?.key !== k) {
          delete out[k];
          pruned++;
        }
      }
    } catch {
      out = {};
    }
    parentPort.postMessage({ entries: out, pruned });
  `;
  return new Promise((resolve) => {
    const w = new Worker(script, { eval: true, workerData: { file, now, keep: CACHE_KEEP } });
    let settled = false;
    const finish = (v: { entries: Record<string, Cached>; pruned: number }) => {
      if (settled) return;
      settled = true;
      resolve(v);
    };
    w.once('message', (v: { entries: Record<string, Cached>; pruned: number }) => finish(v));
    w.once('error', () => finish({ entries: {}, pruned: 0 }));
    w.once('exit', () => finish({ entries: {}, pruned: 0 }));
  });
}

async function ensureCache(): Promise<Record<string, Cached>> {
  if (cache) return cache;
  if (!cacheLoading) {
    cacheLoading = (async () => {
      let loaded: Record<string, Cached> = {};
      let pruned = 0;
      try {
        const st = await fs.promises.stat(CACHE_FILE);
        if (st.size > OFF_THREAD_CACHE_BYTES) {
          const r = await loadLargeCacheOffThread(CACHE_FILE, Date.now());
          loaded = r.entries;
          pruned = r.pruned;
        } else {
          const text = await fs.promises.readFile(CACHE_FILE, 'utf8');
          loaded = sanitizeCache(JSON.parse(text));
          pruned = pruneCache(loaded);
        }
      } catch {
        loaded = {};
      }
      cache = loaded;
      cacheLoading = null;
      if (pruned > 0) saveCache();
      return cache;
    })();
  }
  return cacheLoading;
}
const fresh = (c: Cached | undefined) => !!c && Date.now() - c.at < CACHE_TTL;

/** Reconnecting refreshes the handshake, not the age of the lists. Discard expired lists together and supersede
 *  older hashed keys for the same connector name so rotating configs never accumulate duplicates on disk. */
function currentEntry(entries: Record<string, Cached>, key: string): Cached {
  const m = HASHED_CACHE_KEY.exec(key);
  if (m) {
    const prefix = `${m[1]}:`;
    for (const k of Object.keys(entries)) {
      if (k !== key && k.startsWith(prefix) && HASHED_CACHE_KEY.test(k)) delete entries[k];
    }
  }
  if (!fresh(entries[key])) entries[key] = { at: Date.now(), lists: {} };
  return entries[key];
}

let saveTimer: NodeJS.Timeout | null = null;
let saving = false;
let saveAgain = false;
/** Entries unused this long go when the file is written: a stale entry is fetched again at its next use anyway, and
 *  without this the file only grew (one server: 48 MB, 185 of 191 entries past CACHE_TTL), rewritten whole each time.
 *  Hashed keys of the same connector (`<name>:<12-hex>`) also keep only the newest entry so rotating configs or auth
 *  headers can never multiply copies of the same tool catalog. */
const CACHE_KEEP = 2 * CACHE_TTL;
export function pruneCache(c: Record<string, Cached>, now = Date.now()): number {
  let gone = 0;
  for (const [k, v] of Object.entries(c)) {
    if (!Number.isFinite(v?.at) || !(now - v.at < CACHE_KEEP)) {
      delete c[k];
      gone++;
    }
  }
  const newest = new Map<string, { key: string; at: number }>();
  for (const [k, v] of Object.entries(c)) {
    const m = HASHED_CACHE_KEY.exec(k);
    if (!m) continue;
    const prev = newest.get(m[1]);
    if (!prev || v.at > prev.at) newest.set(m[1], { key: k, at: v.at });
  }
  for (const k of Object.keys(c)) {
    const m = HASHED_CACHE_KEY.exec(k);
    if (!m) continue;
    if (newest.get(m[1])?.key !== k) {
      delete c[k];
      gone++;
    }
  }
  return gone;
}
async function flushCacheAsync() {
  if (saving) {
    saveAgain = true;
    return;
  }
  saving = true;
  try {
    do {
      saveAgain = false;
      if (cache) pruneCache(cache);
      const data = JSON.stringify(cache ?? {});
      // A full disk (ENOSPC) or a read-only folder: the cache is only a speed-up, so it must not end the process.
      try {
        await writeFileAtomicAsync(CACHE_FILE, data);
      } catch (e) {
        console.error(`mcp-cache: ${(e as Error).message}`);
      }
    } while (saveAgain);
  } finally {
    saving = false;
  }
}
function saveCache() {
  saveTimer ??= setTimeout(() => {
    saveTimer = null;
    void flushCacheAsync();
  }, 5_000).unref();
}

/**
 * ${VAR} and ${VAR:-default} in a connector's config, as Claude Code expands them in MCP configs. Only from the
 * environment sessions get (cleanEnv): the service's own secrets (TASKDESK_SECRET_*, TASKDESK_ACCOUNT_*, CLAUDE_CODE_*,
 * the sockets) are never filled in. `env` null (a person's connector on a shared server): nothing from the service at
 * all, only the default (GHSA-hxfr-74cj-rc9j).
 */
export function expandVars(s: string, env: Record<string, string> | null): string {
  return s.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_, k: string, d?: string) => {
    const v = env && Object.hasOwn(env, k) ? env[k] : undefined;
    // ${A:-d}: the default also for an empty value, as the shell does; ${A} keeps an empty one empty.
    return v === undefined || (d !== undefined && v === '') ? (d ?? '') : v;
  });
}

/** A header name (RFC 9110 token) and the names a connector must not set: they belong to the connection itself. */
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,256}$/;
const HEADER_RESERVED = new Set(['host', 'content-length', 'transfer-encoding', 'connection', 'upgrade', 'keep-alive', 'te', 'trailer', 'proxy-authorization', 'proxy-connection']);

/**
 * The headers a helper printed (a JSON object of strings), checked before they are sent: a name must be a header
 * token and not one of the connection's own, a value a string of at most 16 KiB without CR, LF or NUL; at most 64.
 * Anything else ends the connector with an error, so nothing a helper prints can change where or how it connects.
 */
export function checkHelperHeaders(name: string, raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${name}: its headers helper did not print a JSON object`);
  const out: Record<string, string> = Object.create(null) as Record<string, string>;
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > 64) throw new Error(`${name}: its headers helper printed too many headers`);
  const names = new Set<string>();
  for (const [k, v] of entries) {
    const low = k.toLowerCase();
    if (!HEADER_NAME.test(k) || HEADER_RESERVED.has(low) || low === '__proto__' || names.has(low)) throw new Error(`${name}: its headers helper printed a header that is not allowed (${JSON.stringify(k.slice(0, 64))})`);
    names.add(low);
    if (typeof v !== 'string' || v.length > 16_384 || /[\r\n\0]/.test(v)) throw new Error(`${name}: its headers helper printed a bad value for ${k}`);
    out[k] = v;
  }
  return out;
}

/**
 * A person's connector on a shared server, for an engine that is not Claude Code (runner.ts engineServers): the headers
 * their kit printed (run as them) are checked and sent as they are, and nothing in the config is expanded with this
 * service's environment, which holds the server's own keys (GHSA-hxfr-74cj-rc9j).
 */
export function personConnectorCfg(name: string, cfg: object, kitHeaders?: unknown): McpServerConfig {
  const { headersHelper: _, ...rest } = cfg as Cfg;
  return { ...rest, noExpand: true, ...(kitHeaders === undefined ? {} : { fixedHeaders: checkHelperHeaders(name, kitHeaders) }) } as unknown as McpServerConfig;
}

/** Headers from a headersHelper command (prints a JSON object). */
function helperHeaders(name: string, cfg: Cfg): Promise<Record<string, string>> {
  if (!cfg.headersHelper) return Promise.resolve({});
  return new Promise((resolve, reject) => {
    execFile('/bin/sh', ['-c', cfg.headersHelper!], { env: cleanEnv({ CLAUDE_CODE_MCP_SERVER_NAME: name, CLAUDE_CODE_MCP_SERVER_URL: cfg.url ?? '' }), timeout: 30_000 }, (e, out) => {
      if (e) return reject(new Error(`${name}: its headers helper failed (${e.message.split('\n')[0]})`));
      let parsed: unknown;
      try {
        parsed = JSON.parse(String(out));
      } catch {
        return reject(new Error(`${name}: its headers helper did not print JSON`));
      }
      try {
        resolve(checkHelperHeaders(name, parsed));
      } catch (err) {
        reject(err as Error);
      }
    });
  });
}

type OAuthEntry = { serverName?: string; serverUrl?: string; accessToken?: string; refreshToken?: string; expiresAt?: number; clientId?: string; clientSecret?: string; redirectUri?: string };

/** The login Claude Code keeps for this connector in the Keychain ("name|hash" in mcpOAuth). */
function oauthKey(item: Record<string, unknown> | null, name: string, url: string): string | null {
  const all = (item?.mcpOAuth ?? {}) as Record<string, OAuthEntry>;
  const norm = (u?: string) => (u ?? '').replace(/\/+$/, '');
  return Object.keys(all).find((k) => k.split('|')[0] === name && norm(all[k].serverUrl) === norm(url)) ?? null;
}

/** OAuth for an HTTP connector with this computer's Claude Code login (the Keychain on a Mac, ~/.claude/.credentials.json
 *  elsewhere: readLive). A refresh is written back, so Claude Code here keeps working. */
export function keychainAuth(name: string, url: string): OAuthClientProvider {
  let kept: OAuthEntry | null = null; // a refresh the Keychain did not take
  // The SDK reads redirectUrl and clientMetadata sync, after it awaited clientInformation(): the last read's value.
  let redirectUri: string | undefined;
  const entry = async (): Promise<OAuthEntry | null> => {
    if (kept) return kept;
    const item = await readLive();
    const k = oauthKey(item, name, url);
    const e = k ? ((item!.mcpOAuth as Record<string, OAuthEntry>)[k] ?? null) : null;
    redirectUri = e?.redirectUri;
    return e;
  };
  const redirect = () => redirectUri ?? 'http://localhost/callback';
  // A refresh token the provider refused for good (invalid_grant): the SDK drops it (invalidateCredentials) and tries
  // again, which then ends in redirectToAuthorization: the call says to sign in again. A new sign-in brings another.
  let refused: string | null = null;
  return {
    get redirectUrl() {
      return redirect();
    },
    get clientMetadata() {
      return { redirect_uris: [redirect()], client_name: 'Claude Code' };
    },
    async clientInformation() {
      const e = await entry();
      return e?.clientId ? { client_id: e.clientId, ...(e.clientSecret ? { client_secret: e.clientSecret } : {}) } : undefined;
    },
    async tokens() {
      const e = await entry();
      if (!e?.accessToken) return undefined;
      return {
        access_token: e.accessToken,
        token_type: 'Bearer',
        ...(e.refreshToken && e.refreshToken !== refused ? { refresh_token: e.refreshToken } : {}),
        ...(e.expiresAt ? { expires_in: Math.max(0, Math.round((e.expiresAt - Date.now()) / 1000)) } : {}),
      };
    },
    async saveTokens(t) {
      const fresh = { accessToken: t.access_token, ...(t.refresh_token ? { refreshToken: t.refresh_token } : {}), ...(t.expires_in ? { expiresAt: Date.now() + t.expires_in * 1000 } : {}) };
      try {
        await updateLive((item) => {
          const k = oauthKey(item, name, url);
          if (!k) return;
          const all = item.mcpOAuth as Record<string, OAuthEntry>;
          all[k] = { ...all[k], ...fresh };
        });
        kept = null;
      } catch (e) {
        kept = { ...((await entry()) ?? {}), ...fresh };
        console.error(`taskdesk: ${name}: the refreshed login could not be saved to the Keychain (${(e as Error).message}); it is kept in memory`);
      }
    },
    redirectToAuthorization() {
      throw new Error(isServer() ? `${name} needs a new login on the server: in Dreamshift ⇧M → Sign in to a connector, pick ${name}.` : `${name} needs a new login on this computer: open Claude Code on it, run /mcp and pick ${name}.`);
    },
    async invalidateCredentials(scope) {
      if (scope === 'all' || scope === 'tokens') refused = (await entry())?.refreshToken ?? null;
    },
    saveCodeVerifier() {},
    codeVerifier() {
      throw new Error(`${name} needs a new login on ${isServer() ? 'the server' : 'this computer'}.`);
    },
  };
}

/**
 * A stdio MCP server that runs on the person's computer (Cua Driver: cua_mac on a Mac, cua_pc on a Windows PC or a Linux
 * desktop), its stdin and stdout over the computer channel. A Mac or a Linux desktop starts it through the login shell,
 * so its PATH finds it; the Windows desktop app by the installed driver's full path (electron/computeragent.cjs).
 */
export class MacStdioTransport implements Transport {
  onclose?: () => void;
  onerror?: (e: Error) => void;
  onmessage?: (m: JSONRPCMessage) => void;
  private proc: MacProc | null = null;
  private readonly buf = new ReadBuffer();
  private readonly o: { person: string | null; argv: string[]; label: string };
  constructor(o: { person: string | null; argv: string[]; label: string }) {
    this.o = o;
  }
  async start() {
    const p = spawnOnMac(this.o.person, { argv: this.o.argv, cwd: '~', taskId: 'mcp', label: this.o.label, kind: 'tool' });
    this.proc = p;
    p.stdout.on('data', (d: Buffer) => this.onData(d));
    p.stderr.on('data', () => {});
    p.on('error', (e: Error) => this.onerror?.(e));
    p.once('exit', () => {
      this.proc = null;
      this.onclose?.();
    });
  }
  /** One chunk of the computer process's output: every complete message to `onmessage`. Over the read buffer's limit
   *  (10 MiB unread, such as one huge tool result) `append` throws; the error goes to `onerror` and this process ends,
   *  as the SDK's own stdio transport does, so one connector fails and the service keeps running (#1864). */
  onData(d: Buffer) {
    try {
      this.buf.append(d);
    } catch (e) {
      this.onerror?.(e as Error);
      this.close().catch(() => {});
      return;
    }
    for (;;) {
      let m: JSONRPCMessage | null;
      try {
        m = this.buf.readMessage();
      } catch (e) {
        this.onerror?.(e as Error);
        continue;
      }
      if (!m) break;
      this.onmessage?.(m);
    }
  }
  async send(m: JSONRPCMessage) {
    const p = this.proc;
    if (!p) throw new Error('The computer is not connected.');
    await new Promise<void>((resolve) => p.stdin.write(serializeMessage(m), () => resolve()));
  }
  async close() {
    this.proc?.kill('SIGTERM');
  }
}

async function openTransport(name: string, cfg: Cfg, cwd: string): Promise<Transport> {
  const type: string = cfg.type ?? 'stdio';
  if (type === 'mac') {
    if (!cfg.command) throw new Error(`${name}: no command`);
    return new MacStdioTransport({ person: cfg.person ?? null, argv: [cfg.command, ...(cfg.args ?? [])], label: `${name} (MCP server)` });
  }
  if (type === 'stdio') {
    if (!cfg.command) throw new Error(`${name}: no command`);
    const env: Record<string, string> = cleanEnv();
    const from = cfg.noExpand ? null : cleanEnv();
    const expand = (s: string) => expandVars(s, from);
    for (const [k, v] of Object.entries(cfg.env ?? {})) env[k] = expand(v);
    return new StdioClientTransport({ command: expand(cfg.command), args: (cfg.args ?? []).map(expand), env, cwd, stderr: 'ignore' });
  }
  if (type === 'http' || type === 'sse') {
    const from = cfg.noExpand ? null : cleanEnv();
    const url = new URL(expandVars(cfg.url ?? '', from));
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(cfg.headers ?? {})) headers[k] = expandVars(v, from);
    // Helper output goes in after the expansion, as it is: a ${VAR} in it stays text (Claude Code does the same).
    Object.assign(headers, checkHelperHeaders(name, cfg.fixedHeaders ?? {}), await helperHeaders(name, cfg));
    const hasAuth = Object.keys(headers).some((h) => h.toLowerCase() === 'authorization');
    // Multiplayer: the service's logins belong to nobody; never lend them to a session.
    const authProvider = hasAuth || isMultiplayer() ? undefined : keychainAuth(name, url.toString());
    return type === 'sse' ? new SSEClientTransport(url, { requestInit: { headers }, authProvider }) : new StreamableHTTPClientTransport(url, { requestInit: { headers }, authProvider });
  }
  throw new Error(`${name}: connector type "${type}" is not supported on another place`);
}

type Up = { client: Promise<Client>; last: number; timer: NodeJS.Timeout | null; /** Calls running on this connection now. */ busy: number };
const ups = new Map<string, Up>();
/** The processes of the shared local connectors, stopped when the service exits. */
const pids = new Set<number>();
/** The sessions attached to each connector (by its proxy name), to hear that one of its lists changed. */
const watchers = new Map<string, Set<Transport>>();

/** How often each list changed, keyed by cache key then list method: a list call that started before a change must
 *  not cache its answer over the invalidation, or the old list stays fresh for the whole cache lifetime. In memory
 *  only: a restart starts from the cache file as it is. */
const listEpochs = new Map<string, Map<string, number>>();
const listEpoch = (cacheKey: string, method: string) => listEpochs.get(cacheKey)?.get(method) ?? 0;
function bumpListEpoch(cacheKey: string, lists: string[]) {
  let per = listEpochs.get(cacheKey);
  if (!per) listEpochs.set(cacheKey, (per = new Map()));
  for (const l of lists) per.set(l, (per.get(l) ?? 0) + 1);
}

/** The lists each list_changed notification makes stale. */
const CHANGED: [typeof ToolListChangedNotificationSchema | typeof PromptListChangedNotificationSchema | typeof ResourceListChangedNotificationSchema, string[]][] = [
  [ToolListChangedNotificationSchema, ['tools/list']],
  [PromptListChangedNotificationSchema, ['prompts/list']],
  [ResourceListChangedNotificationSchema, ['resources/list', 'resources/templates/list']],
];

/**
 * A connector said one of its lists changed (a person's local connector through the gateway's GET stream, or a remote
 * one on its own): the cached list goes, so the next list call asks the server, and every session attached hears it too.
 */
export async function listChanged(name: string, cacheKey: string, lists: string[], method: string) {
  bumpListEpoch(cacheKey, lists);
  const entries = await ensureCache();
  const entry = entries[cacheKey];
  if (entry && lists.some((l) => l in entry.lists)) {
    for (const l of lists) delete entry.lists[l];
    saveCache();
  }
  for (const t of watchers.get(name) ?? []) void t.send({ jsonrpc: '2.0', method } as JSONRPCMessage).catch(() => {});
}
process.on('exit', () => {
  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // already gone
    }
  }
});

function closeUp(key: string) {
  const u = ups.get(key);
  if (!u) return;
  if (u.timer) clearTimeout(u.timer);
  ups.delete(key);
  void u.client.then((c) => c.close()).catch(() => {});
}

/** The shared connection to a connector, started when first needed. */
function upstream(key: string, cacheKey: string, name: string, cfg: Cfg, cwd: string): Promise<Client> {
  let u = ups.get(key);
  if (!u) {
    const client = (async () => {
      const c = new Client({ name: 'taskdesk', version: '1' }, { capabilities: {} });
      for (const [schema, lists] of CHANGED) c.setNotificationHandler(schema, (n) => listChanged(name, cacheKey, lists, n.method));
      const t = await openTransport(name, cfg, cwd);
      await c.connect(t);
      const pid = t instanceof StdioClientTransport ? t.pid : null;
      if (pid) pids.add(pid);
      // A crashed or closed server is started again by the next call, not kept as a dead connection.
      c.onclose = () => {
        if (pid) pids.delete(pid);
        if (ups.get(key)?.client === client) {
          const u = ups.get(key)!;
          if (u.timer) clearTimeout(u.timer);
          ups.delete(key);
        }
      };
      const entries = await ensureCache();
      const entry = currentEntry(entries, cacheKey);
      entry.init = { capabilities: c.getServerCapabilities() ?? {}, serverInfo: c.getServerVersion() ?? { name, version: '0' }, instructions: c.getInstructions() };
      saveCache();
      return c;
    })();
    client.catch(() => {
      if (ups.get(key)?.client === client) ups.delete(key);
    });
    u = { client, last: Date.now(), timer: null, busy: 0 };
    ups.set(key, u);
  }
  u.last = Date.now();
  if (u.timer) clearTimeout(u.timer);
  armIdle(key, u, IDLE_MS + 1000);
  return u.client;
}

/** Closes the connection once it has been idle for IDLE_MS; a connection with a call running is never idle. */
function armIdle(key: string, u: Up, ms: number) {
  u.timer = setTimeout(() => {
    if (ups.get(key) !== u) return;
    const idle = u.busy > 0 ? 0 : Date.now() - u.last;
    if (idle >= IDLE_MS) closeUp(key);
    else armIdle(key, u, IDLE_MS - idle + 1000);
  }, ms);
}

/** A connector that runs on the person's Mac (not on a Windows PC or a Linux desktop): macOS-only notes apply. */
const macOs = (cfg: Cfg) => (cfg.type as string | undefined) === 'mac' && (!cfg.computer || cfg.computer === 'mac');

type Req = { jsonrpc: '2.0'; id: string | number; method: string; params?: Record<string, unknown> };

/** One request on the shared connection. A 404 for its session means the server forgot it (restart, expiry) and did not
 *  handle the request, so it is sent once more on a new connection. The old one closes after its last call: closing it
 *  earlier would fail the calls still waiting on it, which get their own 404. */
async function request(key: string, cacheKey: string, name: string, cfg: Cfg, cwd: string, m: Req, signal?: AbortSignal, again = false) {
  if (signal?.aborted) throw signal.reason ?? new Error('Cancelled');
  const client = await upstream(key, cacheKey, name, cfg, cwd);
  if (signal?.aborted) throw signal.reason ?? new Error('Cancelled');
  const running = ups.get(key);
  if (running) running.busy++;
  try {
    return await client.request({ method: m.method, params: m.params } as never, ResultSchema, { signal, timeout: CALL_TIMEOUT, resetTimeoutOnProgress: true });
  } catch (e) {
    const lost = e instanceof StreamableHTTPError && e.code === 404 && !!client.transport?.sessionId;
    if (!lost || again) throw e;
    // Another call may have opened the new connection already: that one stays.
    if (running && ups.get(key) === running) {
      if (running.timer) clearTimeout(running.timer);
      ups.delete(key);
    }
  } finally {
    if (running) {
      running.busy--;
      running.last = Date.now();
      if (!running.busy && ups.get(key) !== running) void client.close().catch(() => {});
    }
  }
  return request(key, cacheKey, name, cfg, cwd, m, signal, true);
}

async function answer(key: string, cacheKey: string, name: string, cfg: Cfg, cwd: string, m: Req, signal?: AbortSignal): Promise<{ result?: unknown; error?: { code: number; message: string; data?: unknown } }> {
  if (m.method === 'ping') return { result: {} };
  const entries = await ensureCache();
  const cached = entries[cacheKey];
  if (m.method === 'initialize') {
    if (!fresh(cached) || !cached?.init) {
      const c = await upstream(key, cacheKey, name, cfg, cwd);
      // A connector already running (its upstream kept) does not run upstream's first-start code again: renew the
      // entry here, also when pruneCache took it while the connector ran.
      const entry = currentEntry(entries, cacheKey);
      if (!entry.init) {
        entry.init = { capabilities: c.getServerCapabilities() ?? {}, serverInfo: c.getServerVersion() ?? { name, version: '0' }, instructions: c.getInstructions() };
        saveCache();
      }
    }
    let init = entries[cacheKey]!.init!;
    // Cua Driver on the person's Mac: how to get through Open/Save panels in the background (macpointer.ts; macOS only).
    if (macOs(cfg)) init = { ...init, instructions: `${init.instructions ?? ''}\n\nDreamshift: ${PANEL_NOTE}`.trim() };
    return { result: { protocolVersion: (m.params?.protocolVersion as string) ?? '2025-06-18', ...init, ...(init.instructions ? {} : { instructions: undefined }) } };
  }
  const isList = m.method.endsWith('/list') && !m.params?.cursor;
  if (isList && fresh(cached) && cached!.lists[m.method]) return { result: cached!.lists[m.method] };
  const epoch = isList ? listEpoch(cacheKey, m.method) : 0;
  const result = await request(key, cacheKey, name, cfg, cwd, m, signal);
  if (isList && listEpoch(cacheKey, m.method) === epoch) {
    const entry = currentEntry(entries, cacheKey);
    // The same list again (the common case) changes nothing on disk: no rewrite of the whole file.
    if (JSON.stringify(entry.lists[m.method]) !== JSON.stringify(result)) {
      entry.lists[m.method] = result;
      saveCache();
    }
  }
  return { result };
}

type ToolCall = { name?: string; arguments?: Record<string, unknown> };
type ToolResult = { content?: { type: string; text?: string }[]; structuredContent?: { pages?: { id?: unknown; selected?: unknown }[] }; isError?: boolean };

/** Tools of this connector that take a pageId (from the cached tools/list), or null when it has no pages. */
function pageTools(entries: Record<string, Cached>, key: string): Set<string> | null {
  const tools = (entries[key]?.lists['tools/list'] as { tools?: { name: string; inputSchema?: { properties?: Record<string, unknown> } }[] } | undefined)?.tools;
  if (!tools?.some((t) => t.name === 'select_page') || !tools.some((t) => t.name === 'new_page')) return null;
  return new Set(tools.filter((t) => t.inputSchema?.properties && 'pageId' in t.inputSchema.properties).map((t) => t.name));
}

/** The page a new_page result selected. */
function selectedPage(r: ToolResult): number | null {
  const s = r.structuredContent?.pages?.find((p) => p.selected === true && typeof p.id === 'number');
  if (s) return s.id as number;
  for (const c of r.content ?? []) {
    const m = c.type === 'text' && c.text ? /^(\d+): .*\[selected\]/m.exec(c.text) : null;
    if (m) return Number(m[1]);
  }
  return null;
}

/**
 * A connector as an SDK MCP server (raw JSON-RPC, every method), shared by every session that uses it.
 * cwd: where a stdio server starts; servers with the same config and cwd are one process.
 * A browser connector (chrome-devtools) has one "selected page" for all its clients, so each session keeps its own:
 * calls without a pageId go to the page this session last opened or selected.
 */
/** Per connector: the tool call that runs now (calls of a server browser run one at a time, see `tabs`). */
const callChains = new Map<string, Promise<unknown>>();

export type ProxyOpts = {
  /** The server browser's tabs per task: its calls run one at a time, each marked with this task while it runs. */
  tabs?: { task: string; mark: (task: string | null, tool?: string) => void };
  /** Shared cache key for initialize / tools/list when each task uses its own upstream process (e.g. browser_mac). */
  cacheKey?: string;
};

/**
 * The kit's own entry for a connector of this computer (`connectors.json`: its account, email, scopes …), or '' when
 * the kit does not manage it. A kit connector's address stays the same when its account changes (`taskdesk add google
 * --account x --email new@…`), so without this the cached initialize (whose instructions name the account) and lists
 * of the old account were served to new sessions for up to a day. Person-scoped names (`name@person`) are left out:
 * their kit is the person's own, not the one in this home.
 */
let kitFile: { path: string; mtimeMs: number; connectors: Record<string, unknown> } | null = null;
export function kitStamp(name: string, file = path.join(process.env.TASKDESK_KIT_HOME ?? homeConfig(), 'connectors.json')): string {
  if (name.includes('@')) return '';
  const base = name.split('#')[0];
  let mtimeMs: number;
  try {
    mtimeMs = fs.statSync(file).mtimeMs;
  } catch {
    return '';
  }
  if (!kitFile || kitFile.path !== file || kitFile.mtimeMs !== mtimeMs) {
    let connectors: Record<string, unknown> = {};
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { connectors?: unknown };
      if (raw?.connectors && typeof raw.connectors === 'object' && !Array.isArray(raw.connectors)) connectors = raw.connectors as Record<string, unknown>;
    } catch {
      // A half-written or broken file: treat it as no kit entry; the next change of the file reads it again.
    }
    kitFile = { path: file, mtimeMs, connectors };
  }
  const entry = kitFile.connectors[base];
  if (entry === undefined) return '';
  // Which version of each key it names: a replaced key gives another stamp. Never the value: this ends up in the name
  // of a cache entry on disk.
  const text = JSON.stringify(entry);
  const keys = [...new Set(placeholders(text))].map((n) => {
    if (n === APP_TOKEN_KEY) return `${n}@${loadToken(path.join(path.dirname(file), 'github-app.json'))?.expires_at ?? ''}`;
    const f = findSecret('', n, DEFAULT_SERVICE);
    return f ? `${n}=${f.item.id}@${f.item.updatedAt}` : '';
  });
  return text + keys.filter(Boolean).join(' ');
}

/** The kit's entry text without rotating token/key timestamps: account or scope changes still bust the list cache,
 *  while an OAuth/GitHub token renewal reuses the cached tool catalog instead of creating duplicate entries. */
function kitCacheStamp(name: string, file = path.join(process.env.TASKDESK_KIT_HOME ?? homeConfig(), 'connectors.json')): string {
  if (name.includes('@')) return '';
  const base = name.split('#')[0];
  let mtimeMs: number;
  try {
    mtimeMs = fs.statSync(file).mtimeMs;
  } catch {
    return '';
  }
  if (!kitFile || kitFile.path !== file || kitFile.mtimeMs !== mtimeMs) {
    let connectors: Record<string, unknown> = {};
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { connectors?: unknown };
      if (raw?.connectors && typeof raw.connectors === 'object' && !Array.isArray(raw.connectors)) connectors = raw.connectors as Record<string, unknown>;
    } catch {}
    kitFile = { path: file, mtimeMs, connectors };
  }
  const entry = kitFile.connectors[base];
  return entry === undefined ? '' : JSON.stringify(entry);
}

/** Config fields that identify a connector's tool catalog without rotating auth header values (OAuth tokens, API keys). */
function stableCacheCfg(cfg: Cfg): Record<string, unknown> {
  if (!cfg.headers && !cfg.fixedHeaders) return cfg as unknown as Record<string, unknown>;
  const { headers, fixedHeaders, ...rest } = cfg;
  return { ...rest, headerNames: Object.keys({ ...headers, ...fixedHeaders }).sort() };
}

export function proxyServer(name: string, config: McpServerConfig, cwd = os.homedir(), opts: ProxyOpts = {}): McpSdkServerConfigWithInstance {
  const cfg = config as Cfg;
  const stableCfg = JSON.stringify(stableCacheCfg(cfg));
  // Asked per message: a key replaced while this chat runs reaches its next call (upstream connection key).
  const keyNow = () => `${name}:${crypto.createHash('sha256').update(JSON.stringify(cfg) + (cfg.type && cfg.type !== 'stdio' ? '' : cwd) + kitStamp(name)).digest('hex').slice(0, 12)}`;
  // Separate cache key for initialize and */list: omits rotating header values and token renewal timestamps so OAuth
  // refreshes keep hitting the same cache entry instead of multiplying copies of the tool list on disk.
  const cacheKeyNow = () => `${name}:${crypto.createHash('sha256').update(stableCfg + (cfg.type && cfg.type !== 'stdio' ? '' : cwd) + kitCacheStamp(name)).digest('hex').slice(0, 12)}`;
  let page: number | null = null; // this session's page
  const inflight = new Map<string | number, AbortController>();
  const unwatchers = new Set<() => void>();
  const cancelOne = (id: string | number, reason: string) => {
    const ac = inflight.get(id);
    if (!ac) return;
    inflight.delete(id);
    ac.abort(reason);
  };
  const cancelAll = (reason: string) => {
    for (const [id, ac] of [...inflight]) {
      inflight.delete(id);
      ac.abort(reason);
    }
  };
  const instance = {
    async connect(t: Transport) {
      const prevOnClose = t.onclose;
      let mine = watchers.get(name);
      if (!mine) watchers.set(name, (mine = new Set()));
      mine.add(t);
      const unwatch = () => {
        mine.delete(t);
        if (!mine.size && watchers.get(name) === mine) watchers.delete(name);
      };
      unwatchers.add(unwatch);
      t.onclose = () => {
        unwatch();
        cancelAll('Session closed');
        prevOnClose?.();
      };
      t.onmessage = (msg: JSONRPCMessage) => {
        if ('method' in msg && !('id' in msg)) {
          if (msg.method === 'notifications/cancelled') {
            const params = (msg as { params?: { requestId?: string | number; reason?: string } }).params;
            if (params?.requestId !== undefined) cancelOne(params.requestId, params.reason ?? 'Cancelled');
          }
          return;
        }
        if (!('method' in msg) || !('id' in msg)) return; // stray responses
        let m = msg as unknown as Req;
        const key = keyNow();
        const cacheKey = opts.cacheKey ?? cacheKeyNow();
        const call = m.method === 'tools/call' ? (m.params as ToolCall | undefined) : undefined;
        // Cua Driver on the person's computer (Mac, Windows PC, Linux desktop) stays in the background: never their real
        // pointer or focus.
        const why = (cfg.type as string | undefined) === 'mac' && call?.name ? realPointerUse(call.name, call.arguments) : null;
        if (why) {
          void t.send({ jsonrpc: '2.0', id: m.id, result: realPointerRefusal(why, userName(cfg.person ?? null), macOs(cfg)) } as JSONRPCMessage).catch(() => {});
          return;
        }
        const ac = new AbortController();
        inflight.set(m.id, ac);
        const tabs = opts.tabs;
        let paged: Set<string> | null = null;
        const dispatch = async (): Promise<Awaited<ReturnType<typeof answer>>> => {
          if (call?.name) {
            const entries = await ensureCache();
            if (ac.signal.aborted) throw ac.signal.reason ?? new Error('Cancelled');
            paged = pageTools(entries, cacheKey);
            if (paged && page !== null && paged.has(call.name) && call.name !== 'close_page' && call.arguments?.pageId === undefined) {
              m = { ...m, params: { ...m.params, arguments: { ...call.arguments, pageId: page } } };
            }
          }
          return answer(key, cacheKey, name, cfg, cwd, m, ac.signal);
        };
        const run = (): Promise<Awaited<ReturnType<typeof answer>>> => {
          if (!tabs || m.method !== 'tools/call') return dispatch();
          // One call at a time per browser, so every tab a call touches belongs to its task (chrome-devtools-mcp
          // runs its tools one at a time anyway).
          const prev = callChains.get(key) ?? Promise.resolve();
          const mine = prev
            .catch(() => {})
            .then(async () => {
              if (ac.signal.aborted) throw ac.signal.reason ?? new Error('Cancelled');
              tabs.mark(tabs.task, call?.name);
              try {
                return await dispatch();
              } finally {
                tabs.mark(null);
              }
            });
          const tail = mine.catch(() => {});
          callChains.set(key, tail);
          void tail.finally(() => {
            if (callChains.get(key) === tail) callChains.delete(key);
          });
          return mine;
        };
        run()
          .then((r) => {
            if (ac.signal.aborted) return null;
            if (paged && call?.name && r.result && !(r.result as ToolResult).isError) {
              const pid = (m.params as ToolCall).arguments?.pageId;
              if (call.name === 'new_page') page = selectedPage(r.result as ToolResult) ?? page;
              else if (call.name === 'select_page' && typeof pid === 'number') page = pid;
              else if (call.name === 'close_page' && pid === page) page = null;
            }
            if (macOs(cfg) && call?.name && r.result) return { ...r, result: withPanelNote(call.name, r.result) };
            return r;
          })
          .then((r) => {
            if (!r || ac.signal.aborted) return;
            return t.send({ jsonrpc: '2.0', id: m.id, ...(r.error ? { error: r.error } : { result: r.result }) } as JSONRPCMessage);
          })
          .catch((e: unknown) => {
            if (ac.signal.aborted) return;
            const err = e as { code?: unknown; message?: string; data?: unknown };
            const code = typeof err.code === 'number' ? err.code : -32603;
            void t.send({ jsonrpc: '2.0', id: m.id, error: { code, message: err.message ?? String(e), ...(err.data !== undefined ? { data: err.data } : {}) } } as JSONRPCMessage).catch(() => {});
          })
          .finally(() => {
            if (inflight.get(m.id) === ac) inflight.delete(m.id);
          });
      };
      await t.start();
    },
    async close() {
      for (const u of unwatchers) u();
      unwatchers.clear();
      cancelAll('Proxy closed');
    },
  };
  return { type: 'sdk', name, instance } as unknown as McpSdkServerConfigWithInstance;
}

/** Stop every upstream connection (service shutdown). */
export function closeProxies() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  for (const key of [...ups.keys()]) closeUp(key);
}

const running = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * Service shutdown: SIGTERM every local connector process and wait until they are gone, SIGKILL after `ms`.
 * Some take a few seconds to shut down (chrome-devtools-mcp up to 5 s); a service that exits at once leaves them in its
 * cgroup, where systemd finds them as left-over processes at the next start (issue #249). Resolves with how many had
 * to be killed.
 */
export async function stopConnectors(ms = 6_000, set: Set<number> = pids): Promise<number> {
  const live = [...set].filter(running);
  for (const pid of live) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // already gone
    }
  }
  for (const end = Date.now() + ms; live.some(running) && Date.now() < end; ) await new Promise((r) => setTimeout(r, 50));
  let killed = 0;
  for (const pid of live.filter(running)) {
    try {
      process.kill(pid, 'SIGKILL');
      killed++;
    } catch {
      // already gone
    }
  }
  set.clear();
  return killed;
}
