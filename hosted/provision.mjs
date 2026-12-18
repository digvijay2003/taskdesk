#!/usr/bin/env node
// Dreamshift hosted pilot: create, watch and remove one customer's private server (docs/hosted.md is the guide).
//
//   node hosted/provision.mjs create <customer> [--plan cloud|team] [--provider contabo|hetzner] [--reuse <id>]
//                                   [--owner-name "Ada"] [--channel stable] [--ssh-key ~/.ssh/id.pub]
//   node hosted/provision.mjs watch <customer>      the install's steps, then the invite link for the customer
//   node hosted/provision.mjs list                  every customer this operator made
//   node hosted/provision.mjs destroy <customer> --yes [--pool]
//
// What `create` does: a setup token (the claim of docs/deploy.md "Without SSH"), then the server with the token in its
// user data. We never SSH in and keep no SSH key on it (--ssh-key only for debugging a test server). The customer joins
// with the code `watch` prints; that also ends the token (the server deletes its report and makes no more codes). The
// customer owns their data: we keep no key, password, backup or copy of it.
//
// Secrets: the provider keys come from the kit's key store (`taskdesk secret get`); each customer's setup token goes
// there too (HOSTED_<CUSTOMER>_CLAIM), never into a file. The operator's config (~/.config/taskdesk-hosting/config.json:
// {"capEur": 30}) and the customer records (…/customers/<customer>.json: ids, IP, dates; no secrets) stay outside the
// repo.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLANS, PROVIDERS, checkSlug, secretName, userData, overCap, isUp, capOf, checkOwnerName, reuseRefusal, destroyRefusal, serverName } from './lib.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const claim = createRequire(import.meta.url)(join(ROOT, 'electron/setupclaim.cjs'));
const HOME = process.env.TASKDESK_HOSTING_DIR || join(homedir(), '.config/taskdesk-hosting');
const CUSTOMERS = join(HOME, 'customers');

// ---------- small helpers ----------

const say = (...a) => console.log(...a);
const die = (m) => {
  console.error(`provision: ${m}`);
  process.exit(1);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) out._.push(a);
    else if (a.startsWith('--no-')) out[a.slice(5)] = false;
    else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) out[a.slice(2)] = argv[++i];
    else out[a.slice(2)] = true;
  }
  return out;
}

const secret = (name) => {
  try {
    return execFileSync('taskdesk', ['secret', 'get', name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
};
const setSecret = (name, value) => execFileSync('taskdesk', ['secret', 'set', name, '--stdin'], { input: value, stdio: ['pipe', 'ignore', 'inherit'] });
const dropSecret = (name) => {
  try {
    execFileSync('taskdesk', ['secret', 'rm', name], { stdio: 'ignore' });
  } catch {}
};

const config = () => {
  const f = join(HOME, 'config.json');
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {};
};
const recordPath = (slug) => join(CUSTOMERS, `${checkSlug(slug)}.json`);
const readRecord = (slug) => (existsSync(recordPath(slug)) ? JSON.parse(readFileSync(recordPath(slug), 'utf8')) : null);
function writeRecord(rec) {
  mkdirSync(CUSTOMERS, { recursive: true, mode: 0o700 });
  writeFileSync(recordPath(rec.customer), JSON.stringify(rec, null, 2) + '\n', { mode: 0o600 });
}
const ledgerPath = () => join(HOME, 'spend.json');
const ledger = () => (existsSync(ledgerPath()) ? JSON.parse(readFileSync(ledgerPath(), 'utf8')) : []);
const addSpend = (e) => {
  mkdirSync(HOME, { recursive: true, mode: 0o700 });
  writeFileSync(ledgerPath(), JSON.stringify([...ledger(), e], null, 2) + '\n', { mode: 0o600 });
};

// ---------- HTTP per API (keys only in the Authorization header, never logged) ----------

async function call(base, auth, method, path, body, extra = {}) {
  const r = await fetch(base + path, {
    method,
    headers: { Authorization: auth, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  const text = await r.text();
  let j = null;
  try {
    j = text ? JSON.parse(text) : {};
  } catch {}
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${(j && (j.message || JSON.stringify(j.errors || j.error))) || text.slice(0, 200)}`);
  return j;
}

async function contaboHttp() {
  const need = ['CONTABO_CLIENT_ID', 'CONTABO_CLIENT_SECRET', 'CONTABO_API_USER', 'CONTABO_API_PASSWORD'].map((n) => [n, secret(n)]);
  const miss = need.filter(([, v]) => !v).map(([n]) => n);
  if (miss.length) die(`missing in the key store: ${miss.join(', ')} (taskdesk secret set <NAME>)`);
  const v = Object.fromEntries(need);
  const r = await fetch('https://auth.contabo.com/auth/realms/contabo/protocol/openid-connect/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: v.CONTABO_CLIENT_ID, client_secret: v.CONTABO_CLIENT_SECRET, username: v.CONTABO_API_USER, password: v.CONTABO_API_PASSWORD, grant_type: 'password' }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!r.ok) die(`Contabo sign-in failed: ${r.status}`);
  const auth = `Bearer ${(await r.json()).access_token}`;
  return (method, path, body) => call('https://api.contabo.com', auth, method, path, body, { 'x-request-id': crypto.randomUUID() });
}

function hetznerHttp() {
  const t = secret('HCLOUD_TOKEN');
  if (!t) die('missing in the key store: HCLOUD_TOKEN');
  return (method, path, body) => call('https://api.hetzner.cloud/v1', `Bearer ${t}`, method, path, body);
}

const providerHttp = (id) => (id === 'contabo' ? contaboHttp() : hetznerHttp());

// ---------- commands ----------

async function create(slug, o) {
  checkSlug(slug);
  const old = readRecord(slug);
  if (old && !old.destroyedAt) die(`${slug} already has a server (${old.provider} ${old.instance}); destroy it first`);
  const plan = o.plan || 'cloud';
  if (!PLANS[plan]) die(`unknown plan ${plan} (cloud, team)`);
  const providerId = o.provider || 'contabo';
  const provider = PROVIDERS[providerId];
  if (!provider) die(`unknown provider ${providerId} (contabo, hetzner)`);
  const cap = capOf(o.cap, config().capEur);
  const cost = o.reuse ? 0 : PLANS[plan][providerId].eur + PLANS[plan][providerId].setupEur;
  const over = overCap(ledger(), cost, cap);
  if (over) die(`this server's first month (€${cost.toFixed(2)}) would pass the cap on new servers: €${over.spent.toFixed(2)} started of €${cap} (--cap, or capEur in config.json)`);
  const owner = o['owner-name'] ? { id: 'admin', name: checkOwnerName(o['owner-name']) } : null;

  const http = await providerHttp(providerId);
  const name = serverName(slug);
  if (o.reuse) {
    if (!provider.reinstall) die(`${providerId} cannot reinstall a pooled server; create a new one`);
    const inst = await provider.get(http, String(o.reuse)).catch(() => null);
    const records = existsSync(CUSTOMERS) ? readdirSync(CUSTOMERS).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(CUSTOMERS, f), 'utf8'))) : [];
    const why = reuseRefusal(inst, records.filter((r) => r.provider === providerId), { allowCancelled: o['allow-cancelled'] === true });
    if (why) die(`will not reuse ${providerId} ${o.reuse}: ${why}`);
  }
  const rec = { customer: slug, plan, provider: providerId, createdAt: new Date().toISOString(), channel: o.channel || 'stable' };

  say(`1/3 Setup token`);
  const token = await claim.makeToken();
  setSecret(secretName(slug, 'CLAIM'), token);
  rec.claimId = claim.parseToken(token).id;

  say(`2/3 Server at ${providerId} (${PLANS[plan].label})`);
  const ud = userData({ claim: token, channel: rec.channel, owner });
  const sshKeys = [];
  if (o['ssh-key']) sshKeys.push(await provider.addSshKey(http, `${name}-debug-${Date.now()}`, readFileSync(String(o['ssh-key']).replace(/^~/, homedir()), 'utf8').trim()));
  rec.reused = Boolean(o.reuse);
  rec.debugSsh = sshKeys.length > 0;
  if (sshKeys.length) rec.debugKeyId = String(sshKeys[0]);
  // Record and count it before the provider call: a call that fails after the provider made the server (a timeout)
  // must not leave a server nobody knows about.
  rec.instance = o.reuse ? String(o.reuse) : null;
  writeRecord({ ...rec, pending: true });
  if (cost) addSpend({ at: rec.createdAt, customer: slug, provider: providerId, instance: rec.instance, eur: cost });
  let made;
  try {
    made = o.reuse ? await provider.reinstall(http, String(o.reuse), { name, userData: ud, sshKeys }) : await provider.create(http, { plan, name, userData: ud, sshKeys });
  } catch (e) {
    const found = o.reuse || !provider.findByName ? [] : await provider.findByName(http, name).catch(() => []);
    if (found.length) {
      writeRecord({ ...rec, instance: found[0], pending: false });
      die(`${e.message}\nbut ${providerId} has a server named ${name} (${found.join(', ')}): recorded it; watch ${slug}, or destroy ${slug} --yes`);
    }
    die(`${e.message}\nno server named ${name} at ${providerId}; the record stays pending (check the provider's panel, then delete ${recordPath(slug)})`);
  }
  rec.instance = made.id;
  writeRecord(rec);
  say(`    ${providerId} ${made.id}${o.reuse ? ' (reinstalled from the pool)' : ''}`);
  say(`3/3 Watching the install (node hosted/provision.mjs watch ${slug} picks it up again any time)`);
  await watch(slug, o);
}

async function watch(slug, o = {}) {
  const rec = readRecord(slug);
  if (!rec) die(`no customer ${slug}`);
  const token = secret(secretName(slug, 'CLAIM'));
  if (!token) die(`no setup token for ${slug} in the key store`);
  const t = claim.parseToken(token);
  const keys = await claim.deriveKeys(t.key, t.id);
  const tracker = claim.createTracker();
  const http = await providerHttp(rec.provider);
  const deadline = Date.now() + Number(o.minutes || 240) * 60_000;
  let ip = rec.ip || '';
  let last = '';
  while (Date.now() < deadline) {
    if (!ip) {
      const inst = await PROVIDERS[rec.provider].get(http, rec.instance).catch(() => null);
      if (isUp(inst)) {
        ip = inst.ip;
        writeRecord({ ...readRecord(slug), ip });
        say(`    server up: ${ip}`);
      }
    }
    const r = await fetch(claim.stateUrl(claim.RELAY, t.id), { cache: 'no-store', signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (r && r.status === 404) tracker.gone();
    else if (r && r.ok) {
      const data = await r.json().catch(() => null);
      if (data) tracker.report(await claim.open(data.sealed, keys, t.id).catch(() => null));
    }
    const v = tracker.view();
    const line = `${v.phase}: ${v.steps.map((s) => `${s.id}=${s.status}`).join(' ')}${v.body ? ` · ${v.body}` : ''}`;
    if (line !== last) say(`    ${new Date().toISOString().slice(11, 19)} ${(last = line)}`);
    if (v.phase === 'failed') {
      say(v.log.slice(-15).join('\n'));
      process.exit(1);
    }
    if (v.phase === 'ready') {
      writeRecord({ ...readRecord(slug), ip: v.server.ip || ip, meshHost: v.server.meshHost, readyAt: readRecord(slug).readyAt || new Date().toISOString() });
      say(`\nReady. Send the customer this invite link (works once, for one device, until ${new Date(v.join.until).toISOString()}):\n\n${v.join.code}\n`);
      say('They paste it on the Dreamshift desktop app’s start page (or File › Server › Add Server…), or scan it as a QR code in the phone app.');
      if (o.once !== false) return v.join.code;
    }
    if (tracker.ended) {
      say(`    setup ended: ${tracker.ended}${tracker.ended === 'joined' || tracker.ended === 'gone' ? ' (the customer connected; the server made its report and token unusable)' : ''}`);
      if (tracker.ended === 'joined' || tracker.ended === 'gone') writeRecord({ ...readRecord(slug), joinedAt: readRecord(slug).joinedAt || new Date().toISOString() });
      return null;
    }
    await sleep(15_000);
  }
  die('timed out waiting for the server (watch again later)');
}


function list() {
  if (!existsSync(CUSTOMERS)) return say('no customers yet');
  for (const f of readdirSync(CUSTOMERS).filter((x) => x.endsWith('.json'))) {
    const r = JSON.parse(readFileSync(join(CUSTOMERS, f), 'utf8'));
    const state = r.destroyedAt ? 'destroyed' : r.joinedAt ? 'joined' : r.readyAt ? 'ready' : 'installing';
    say(`${r.customer.padEnd(20)} ${state.padEnd(10)} ${r.plan.padEnd(6)} ${r.provider} ${r.instance} ${r.ip || ''}`);
  }
  const spent = ledger().reduce((s, e) => s + e.eur, 0);
  say(`\nserver spend in the ledger: €${spent.toFixed(2)} of the €${config().capEur ?? 30} cap on new servers`);
}

async function destroy(slug, o) {
  const rec = readRecord(slug);
  if (!rec) die(`no customer ${slug}`);
  if (rec.destroyedAt) die(`${slug} was destroyed at ${rec.destroyedAt}`);
  if (!rec.instance) die(`${slug} has no server id (a create that failed); check the provider's panel`);
  if (o.yes !== true) die(`this wipes ${slug}'s server (${rec.provider} ${rec.instance}) and every file on it; run again with --yes`);
  const P = PROVIDERS[rec.provider];
  const http = await providerHttp(rec.provider);
  const why = destroyRefusal(await P.get(http, rec.instance).catch(() => null), slug);
  if (why) die(`will not wipe ${rec.provider} ${rec.instance}: ${why}`);
  say(`Server ${rec.provider} ${rec.instance}: wipe${o.pool ? ' and keep in the pool' : ' and cancel'}`);
  const d = await P.destroy(http, rec.instance, { pool: Boolean(o.pool) });
  let inst = null;
  if (P.reinstall) {
    // Contabo: the blank reinstall runs for a few minutes; say "wiped" only once it is done.
    const until = Date.now() + 20 * 60_000;
    await sleep(20_000);
    while (Date.now() < until) {
      inst = await P.get(http, rec.instance).catch(() => null);
      if (inst && inst.status === 'running') break;
      await sleep(15_000);
    }
    if (!inst || inst.status !== 'running') die(`the blank reinstall of ${rec.instance} did not finish in 20 minutes (status ${inst && inst.status}); check the provider's panel`);
  }
  say(`    wiped${d.cancelled ? `, cancelled${inst && inst.cancelDate ? ` (ends ${inst.cancelDate})` : ''}` : ', in the pool'}`);
  dropSecret(secretName(slug, 'CLAIM'));
  if (rec.debugKeyId && PROVIDERS[rec.provider].dropSshKey) {
    await PROVIDERS[rec.provider].dropSshKey(http, rec.debugKeyId).catch((e) => say(`    debug key: ${e.message}`));
    say('    debug SSH key removed at the provider');
  }
  writeRecord({ ...rec, destroyedAt: new Date().toISOString(), pooled: Boolean(o.pool) });
}

const o = args(process.argv.slice(2));
const [cmd, slug] = o._;
const run = { create: () => create(slug, o), watch: () => watch(slug, o), list, destroy: () => destroy(slug, o) }[cmd];
if (!run) {
  say(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 9).join('\n').replace(/^\/\/ ?/gm, ''));
  process.exit(cmd ? 2 : 0);
}
await Promise.resolve(run()).catch((e) => die(e.message));
