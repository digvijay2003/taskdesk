#!/usr/bin/env node
// The server's half of a setup without SSH (docs/deploy.md, "Without SSH"): seals the install's progress with the claim
// token's key and PUTs it to the setup relay (setup-relay/), where the person's desktop app or the website's /setup
// page reads and opens it (electron/setupclaim.cjs has the other half and the format). node:crypto only, no packages.
//
//   setup-report.mjs init                       the state file and the first report (server address, provider)
//   setup-report.mjs step <id> <status> [text]  a step: pending | running | done | failed (failed adds the log's tail)
//   setup-report.mjs info meshHost=<h> ip=<ip>  facts about the server
//   setup-report.mjs join [until-ms]            an invite link, read from stdin (never an argument: ps shows those)
//   setup-report.mjs joined | expired           the end: a device joined, or the claim ran out
//   setup-report.mjs noreport <text>            the end: this release cannot report (bootstrap.sh, with the trunk's copy)
//   setup-report.mjs delete                     removes the report from the relay
//   setup-report.mjs fix                        prints how to open the ports in the firewall in front of this server,
//                                               the setup page's words for its provider (no claim needed; mesh.sh)
//
// Without a claim (/etc/taskdesk/claim) it does nothing. It never fails the install: every problem (no network, the
// relay down, TASKDESK_SETUP_RELAY=off) is one line on stderr and exit 0. It never prints the token, the key or a code.
// Files: TASKDESK_CLAIM_FILE (/etc/taskdesk/claim, 0600, the token), TASKDESK_SETUP_STATE
// (/var/lib/taskdesk-setup/state.json, 0600), TASKDESK_SETUP_LOG (/var/log/taskdesk-bootstrap.log, for the tail).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

export const AAD = 'taskdesk-setup/v1';
export const RELAY = 'https://setup-relay.taskdesk.dev/api/taskdesk-setup/v1';
export const STEP_IDS = ['start', 'code', 'install', 'network', 'person', 'harden', 'join'];
const STATUSES = ['pending', 'running', 'done', 'failed'];
const TOKEN_RE = /^tdc1_([A-Za-z0-9_-]{22})_([A-Za-z0-9_-]{43})$/;
const MAX_LOG = 30;

const b64url = (buf) => Buffer.from(buf).toString('base64url');

/** The AES key and the relay's write secret (HKDF-SHA256, salt "taskdesk-setup/v1", info "seal" / "write"). */
export function deriveKeys(key) {
  const hk = (info) => Buffer.from(crypto.hkdfSync('sha256', key, Buffer.from(AAD), Buffer.from(info), 32));
  return { aes: hk('seal'), write: b64url(hk('write')) };
}

/** The token's id from its write secret: the first 16 bytes of SHA-256(write), base64url (the relay checks it too). */
export const idOf = (write) => b64url(crypto.createHash('sha256').update(write, 'utf8').digest().subarray(0, 16));

/** The id and key of a claim token; null when the text is not one, or its id does not belong to its key. */
export function parseClaim(text) {
  const m = TOKEN_RE.exec(String(text || '').trim());
  if (!m) return null;
  const key = Buffer.from(m[2], 'base64url');
  if (key.length !== 32 || Buffer.from(m[1], 'base64url').length !== 16) return null;
  if (idOf(deriveKeys(key).write) !== m[1]) return null;
  return { id: m[1], key };
}

/** base64url(nonce 12 + AES-256-GCM ciphertext + tag 16) of the state's JSON, AAD "taskdesk-setup/v1". */
export function seal(state, aes, nonce = crypto.randomBytes(12)) {
  const c = crypto.createCipheriv('aes-256-gcm', aes, nonce);
  c.setAAD(Buffer.from(AAD));
  const ct = Buffer.concat([c.update(JSON.stringify(state), 'utf8'), c.final()]);
  return b64url(Buffer.concat([nonce, ct, c.getAuthTag()]));
}

/**
 * Which cloud this is, from the machine's DMI strings and its host name, for the firewall fix the person sees
 * (electron/setupclaim.cjs PROVIDERS). 'other' when unsure.
 */
export function guessProvider({ vendor = '', product = '', bios = '', asset = '', hostname = '' } = {}) {
  const v = `${vendor} ${product} ${bios} ${asset}`.toLowerCase();
  const h = String(hostname).toLowerCase();
  if (/amazon|\bec2\b/.test(v)) return 'aws';
  if (/google/.test(v)) return 'gcp';
  if (/microsoft corporation/.test(v) || /7783-7084-3265-9085-8269-3286-77/.test(v)) return 'azure';
  if (/hetzner/.test(v)) return 'hetzner';
  if (/digitalocean/.test(v)) return 'digitalocean';
  if (/vultr/.test(v)) return 'vultr';
  if (/scaleway/.test(v)) return 'scaleway';
  if (/linode|akamai/.test(v)) return 'linode';
  if (/upcloud/.test(v)) return 'upcloud';
  if (/ionos|1&1|profitbricks/.test(v)) return 'ionos';
  if (/\bovh/.test(v) || /\.(ovh\.net|vps\.ovh\.(net|ca|us))$/.test(h)) return 'ovh';
  if (/contabo/.test(v) || /contaboserver\.net$/.test(h) || /^vmi\d+\b/.test(h)) return 'contabo';
  if (/hostinger|hstgr/.test(v) || /hstgr\.cloud$/.test(h) || /^srv\d{5,}\b/.test(h)) return 'hostinger';
  return 'other';
}

/**
 * The setup wizard's firewall line for a provider ("Open {ports} in the firewall at {name}. … {text}",
 * web/ServerWizard.tsx), with the texts of electron/setupclaim.cjs PROVIDERS, so the install's own log says the same.
 * '' when that file is not there.
 */
export function firewallFix(provider, claimFile = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'electron', 'setupclaim.cjs')) {
  try {
    const p = createRequire(import.meta.url)(claimFile).providerOf(provider);
    return `Open 443/tcp, 8444/tcp, 3478/udp and 41642/udp in the firewall in front of the server (${p.name}): ${p.fix}`;
  } catch {
    return '';
  }
}

function readDmi(root = '/sys/class/dmi/id') {
  const r = (f) => {
    try {
      return fs.readFileSync(path.join(root, f), 'utf8').trim();
    } catch {
      return '';
    }
  };
  let hostname = '';
  try {
    hostname = execFileSync('hostname', ['-f'], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {}
  return { vendor: r('sys_vendor'), product: r('product_name'), bios: r('bios_vendor'), asset: r('chassis_asset_tag'), hostname };
}

/** The address the server uses toward the internet, when it is public (the same rule as mesh.sh public_v4). */
export function publicV4(routeLine) {
  const m = / src (\d+\.\d+\.\d+\.\d+)/.exec(String(routeLine || ''));
  if (!m) return '';
  const ip = m[1];
  const [a, b] = ip.split('.').map(Number);
  if (a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127)) return '';
  return ip;
}
function routeLine() {
  try {
    return execFileSync('ip', ['-4', 'route', 'get', '1.1.1.1'], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return '';
  }
}

/** A log line without secrets: claim tokens, Tailscale and Headscale keys, invite links, long random strings. */
export function scrub(line) {
  return String(line)
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
    .replace(/tdc1_[A-Za-z0-9_-]+/g, 'tdc1_…')
    .replace(/taskdesk:\/\/join\?\S*/g, 'taskdesk://join?…')
    .replace(/\b(tskey|hskey)-[A-Za-z0-9_-]+/g, '$1-…')
    .replace(/((?:key|token|secret|password|passwd|authkey)\s*[=:]\s*)\S+/gi, '$1…')
    .replace(/[A-Za-z0-9+/_-]{40,}={0,2}/g, '…')
    .slice(0, 300);
}

/** The last lines of the install log, scrubbed. */
export function logTail(file, n = MAX_LOG) {
  try {
    const st = fs.statSync(file);
    const fd = fs.openSync(file, 'r');
    const len = Math.min(st.size, 64 * 1024);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, st.size - len);
    fs.closeSync(fd);
    return buf.toString('utf8').split('\n').map((l) => l.replace(/\r/g, '').trimEnd()).filter((l) => l.trim()).slice(-n).map(scrub);
  } catch {
    return [];
  }
}

/** A new state: every step pending, `start` done. */
export function freshState(id, now = Date.now()) {
  return { v: 1, id, seq: 0, at: now, created: now, steps: STEP_IDS.map((s) => ({ id: s, status: s === 'start' ? 'done' : 'pending' })), current: 'The server started.', server: {} };
}

/** A step's new status (and text); the step that runs is the page's "now" line. */
export function applyStep(state, id, status, text = '', now = Date.now(), log = () => []) {
  if (!STEP_IDS.includes(id)) throw new Error(`unknown step ${id}`);
  if (!STATUSES.includes(status)) throw new Error(`unknown status ${status}`);
  const s = state.steps.find((x) => x.id === id);
  if (s.status !== status) s.since = now;
  s.status = status;
  if (text) s.text = scrub(text).slice(0, 200);
  else delete s.text;
  if (status === 'running') state.current = s.text || '';
  if (status === 'failed') {
    state.log = log();
    state.current = s.text || 'A step failed.';
  } else if (status === 'running' && state.log) delete state.log;
  return state;
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}
function readState(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}
function writeState(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(state)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/** PUT the sealed state; a relay that has a newer seq (another writer) gets one try with a seq above it. */
async function put(relay, id, keys, state, fetchImpl) {
  const send = async () =>
    fetchImpl(`${relay}/s/${id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${keys.write}` },
      body: JSON.stringify({ seq: state.seq, sealed: seal(state, keys.aes) }),
      signal: AbortSignal.timeout(10_000),
    });
  let r = await send();
  if (r.status === 409) {
    const j = await r.json().catch(() => ({}));
    if (Number.isInteger(j.seq)) {
      state.seq = j.seq + 1;
      r = await send();
    }
  }
  if (!r.ok) throw new Error(`the setup relay answered ${r.status}`);
}

/**
 * One command. Returns a short line for stderr (or '' when all went well). `deps` lets the tests run it against a fake
 * relay with their own files.
 */
export async function run(argv, env = process.env, deps = {}) {
  if (argv[0] === 'fix') {
    const fix = firewallFix(env.TASKDESK_PROVIDER || guessProvider(deps.dmi ?? readDmi()));
    if (fix) (deps.out ?? console.log)(fix);
    return '';
  }
  const fetchImpl = deps.fetch ?? globalThis.fetch;
  const now = deps.now ?? Date.now;
  const claimFile = env.TASKDESK_CLAIM_FILE || '/etc/taskdesk/claim';
  const stateFile = env.TASKDESK_SETUP_STATE || '/var/lib/taskdesk-setup/state.json';
  const logFile = env.TASKDESK_SETUP_LOG || '/var/log/taskdesk-bootstrap.log';
  const relay = String(env.TASKDESK_SETUP_RELAY || RELAY).replace(/\/+$/, '');
  if (relay === 'off') return '';
  let claim;
  try {
    claim = parseClaim(fs.readFileSync(claimFile, 'utf8'));
  } catch {
    return ''; // no claim: nothing to report
  }
  if (!claim) return 'setup report: the claim file holds no valid token';
  if (!/^https:\/\/|^http:\/\/127\.0\.0\.1[:/]/.test(relay)) return 'setup report: TASKDESK_SETUP_RELAY must be an https address';
  const keys = deriveKeys(claim.key);
  const [cmd, ...rest] = argv;
  if (cmd === 'delete') {
    const r = await fetchImpl(`${relay}/s/${claim.id}`, { method: 'DELETE', headers: { authorization: `Bearer ${keys.write}` }, signal: AbortSignal.timeout(10_000) });
    return r.ok || r.status === 404 ? '' : `setup report: delete answered ${r.status}`;
  }
  let state = readState(stateFile);
  if (!state || state.id !== claim.id) {
    state = freshState(claim.id, now());
    // When the claim came (bootstrap.sh's claim-created, root-only), not when the first report went out.
    const created = Number(String(readText(env.TASKDESK_CLAIM_CREATED || '/etc/taskdesk/claim-created')).trim());
    if (created > 0 && created <= now()) state.created = created;
  }
  switch (cmd) {
    case 'init': {
      const dmi = deps.dmi ?? readDmi();
      state.server.provider = guessProvider(dmi);
      const ip = publicV4(deps.route ?? routeLine());
      if (ip) state.server.ip = ip;
      break;
    }
    case 'step': {
      const [id, status, ...text] = rest;
      applyStep(state, id, status, text.join(' '), now(), () => logTail(logFile));
      break;
    }
    case 'info':
      for (const kv of rest) {
        const [k, ...v] = kv.split('=');
        const val = v.join('=');
        if (k === 'meshHost' && /^[a-z0-9.-]{1,253}$/.test(val)) state.server.meshHost = val;
        else if (k === 'ip' && /^\d+\.\d+\.\d+\.\d+$/.test(val)) state.server.ip = val;
        else if (k === 'current') state.current = scrub(val).slice(0, 200);
      }
      break;
    case 'join': {
      if (state.joined) return 'setup report: a device joined already; no new code';
      const code = String(deps.stdin ?? fs.readFileSync(0, 'utf8')).trim();
      if (!/^taskdesk:\/\/join\?\S+$/.test(code)) return 'setup report: no invite link on stdin';
      const until = Number(rest[0]) || now() + 30 * 60_000;
      state.join = { code, until };
      applyStep(state, 'join', 'done', '', now());
      state.current = 'Your server is ready.';
      break;
    }
    case 'joined':
      state.joined = true;
      state.joinedAt ??= now();
      delete state.join;
      state.current = 'A device joined.';
      break;
    case 'expired':
      state.expired = true;
      delete state.join;
      break;
    case 'noreport':
      // A release from before this setup: one last word for the page (bootstrap.sh runs the trunk's copy for it).
      state.noReport = scrub(rest.join(' ')).slice(0, 300) || 'This release cannot report its setup. Join over SSH: sudo taskdesk-join';
      delete state.join;
      break;
    default:
      return `setup report: unknown command ${cmd ?? ''}`;
  }
  state.seq = Math.max((state.seq || 0) + 1, now());
  state.at = now();
  writeState(stateFile, state);
  await put(relay, claim.id, keys, state, fetchImpl);
  writeState(stateFile, state); // the seq the relay took
  return '';
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run(process.argv.slice(2))
    .then((note) => note && console.error(note))
    .catch((e) => console.error(`setup report: ${e?.name === 'TimeoutError' ? 'the setup relay did not answer' : String(e?.message || e).slice(0, 200)}`))
    .finally(() => process.exit(0));
}
