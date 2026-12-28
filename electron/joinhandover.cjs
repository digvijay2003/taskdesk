// The move of the person's setup from this computer to their new server, at the join (server/joinhandover.ts has the
// design; joinServer in main.cjs calls it). The app showed its own service until now (the welcome tour, the first
// setup session); right after the join, while the join helper's proxy to the server is up, it reads what the person set
// up here from this computer's service and hands it to the server as the person:
//
//   1. GET  <local>/api/join-handover/bundle   this computer's service (name, settings, tour, checklist, the setup
//                                              session's chat, connectors with their keys, memory, CLAUDE.md), only
//                                              with the one-time key this app wrote right before (armHandover)
//   2. POST <server>/api/join-handover         through the join helper's proxy (its secret header): the server applies it
//   3. POST <local>/api/join-handover/done     this computer's setup session says where it goes on
//
// The bundle stays in memory: never written to a file, never logged (it carries connector keys). A service without
// these calls (older on either side) is no failure: the server's own tour and "Import from your computer" are there
// as before. Pure enough to test with a fake fetch (joinhandover.test.cjs).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const LOCAL_SERVICE = 'http://127.0.0.1:5270';
/** The header the local service wants for the bundle: the one-time key this app wrote right before (armHandover). */
const HANDOVER_HEADER = 'x-taskdesk-handover';
const KEY_FILE = 'join-handover.key';
const dataDirOf = (env = process.env) => env.TASKDESK_DATA || require('./dreamshift-paths.cjs').homeDataDir(os.homedir());

/**
 * The bundle carries every connector key: the local service hands it out only with a one-time key that this app
 * writes into the service's data folder right before (0600, only this user; the service takes it once and only while
 * it is younger than 2 minutes, routes/joinhandover.ts `takeHandoverKey`). Returns the key.
 */
function armHandover(dataDir = dataDirOf()) {
  const file = path.join(dataDir, KEY_FILE);
  try {
    fs.unlinkSync(file);
  } catch {}
  const key = crypto.randomBytes(32).toString('base64url');
  fs.writeFileSync(file, key, { mode: 0o600, flag: 'wx' });
  return key;
}
/** The key is gone after the move (the service deletes it when it takes it; this covers a move that never asked). */
function disarmHandover(dataDir = dataDirOf()) {
  try {
    fs.unlinkSync(path.join(dataDir, KEY_FILE));
  } catch {}
}

/** Whether this join moves a setup: the app showed a Dreamshift service on this computer (not another server). */
function movesSetup({ url, mesh }) {
  if (mesh) return false;
  try {
    const host = new URL(url).hostname;
    return host === '127.0.0.1' || host === 'localhost' || host === '[::1]';
  } catch {
    return false;
  }
}

/** The local service's base address: the app's own URL when it showed one, else the default port. */
function localBase(url) {
  try {
    const u = new URL(url);
    if (['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) return u.origin;
  } catch {}
  return LOCAL_SERVICE;
}

async function call(fetchImpl, url, { method = 'GET', headers = {}, body, timeoutMs }) {
  const res = await fetchImpl(url, {
    method,
    headers: { 'x-taskdesk': '1', ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    cache: 'no-store',
    signal: AbortSignal.timeout(timeoutMs),
  });
  let json = null;
  try {
    json = await res.json();
  } catch {}
  return { status: res.status, json };
}

/**
 * Moves the setup. `server`: the server's address as this app reaches it (the join helper's proxy), `serverHeaders`:
 * its secret. Answers { state: 'moved', task, moved, signIn, failed } | { state: 'skipped', why } | { state: 'failed', why }.
 * Never throws; `why` never holds a key (only status codes and the services' own error texts).
 */
async function moveSetup({ local, server, serverHeaders = {}, localKey = '', serverName = '', fetchImpl = fetch, timeoutMs = 120_000, log = () => {} }) {
  let bundle = null;
  try {
    const r = await call(fetchImpl, `${local}/api/join-handover/bundle`, { headers: localKey ? { [HANDOVER_HEADER]: localKey } : {}, timeoutMs: Math.min(timeoutMs, 60_000) });
    if (r.status === 404) return { state: 'skipped', why: 'this computer’s Dreamshift is older (no move)' };
    if (r.status !== 200 || !r.json || r.json.v !== 1) return { state: 'failed', why: `this computer’s Dreamshift answered ${r.status}${r.json?.error ? `: ${r.json.error}` : ''}` };
    bundle = r.json;
  } catch (err) {
    return { state: 'skipped', why: `no Dreamshift service on this computer (${err?.name === 'TimeoutError' ? 'timed out' : 'not reachable'})` };
  }
  log(`read the setup of this computer (${bundle.task ? `setup session with ${bundle.task.events?.length ?? 0} messages` : 'no setup session'}${bundle.kit ? ', connectors and memory' : ''})`);
  let out;
  try {
    const r = await call(fetchImpl, `${server}/api/join-handover`, { method: 'POST', headers: serverHeaders, body: { bundle }, timeoutMs });
    bundle = null;
    if (r.status === 404) return { state: 'skipped', why: 'the server’s Dreamshift is older (no move); Import from your computer there brings it over' };
    if (r.status !== 200 || !r.json) return { state: 'failed', why: `the server answered ${r.status}${r.json?.error ? `: ${r.json.error}` : ''}` };
    out = r.json;
  } catch (err) {
    return { state: 'failed', why: `the server did not answer (${err?.name === 'TimeoutError' ? 'timed out' : err?.message || err})` };
  } finally {
    bundle = null;
  }
  try {
    await call(fetchImpl, `${local}/api/join-handover/done`, { method: 'POST', body: { server: serverName, ...(out.task ? { task: out.task } : {}) }, timeoutMs: 10_000 });
  } catch {}
  return { state: 'moved', task: out.task ?? null, moved: out.moved ?? [], signIn: out.signIn ?? [], failed: out.failed ?? [] };
}

module.exports = { LOCAL_SERVICE, HANDOVER_HEADER, KEY_FILE, movesSetup, localBase, moveSetup, armHandover, disarmHandover };
