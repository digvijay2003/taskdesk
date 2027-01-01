// "Create my server": the flow behind the welcome tour's server wizard (web/ServerWizard.tsx), no Electron. main.cjs hands
// it the page's actions over IPC (create:*) and sends every model it emits to the page (create:state); this file keeps the provider token in memory only (never in the model, a file or a log),
// asks the provider (cloudcreate.cjs) and, once the machine exists, hands over to the setup watcher (onCreated).
// Tested in createflow.test.cjs with a fake provider.
'use strict';

const fs = require('node:fs');
const cc = require('./cloudcreate.cjs');
const { memoryList } = require('./createdlist.cjs');

/** A Hostinger VPS's size line, a key with {placeholders} like the busy and error texts. */
const SPEC = '{cpus} vCPU · {mem} GB · {disk} GB disk';
const specVars = (v) => ({ cpus: v.vcpus, mem: v.memGb, disk: v.diskGb });

/** After a create call without an answer, no new create for this long: the provider may list its server late. */
const COOLDOWN_MS = 5 * 60_000;
/** A setup token older than this is not put into a new server again. */
const CLAIM_MAX_AGE_MS = 24 * 3600_000;
/** Hostinger's post-install script holds the setup token: deleted at the server's first report, at the latest now. */
const SCRIPT_MAX_MS = 30 * 60_000;

// One create at a time, never two billable servers for one click (PR #650 review): a Create runs once (`running`, set
// before the first await, so a double click, a second window or the setup agent's call cannot start another), and its
// pending record ({id, provider, claim, at, sent, vpsId?, server?}) stays on disk from the click until the server is
// handed to the setup watcher. The record's request id marks the server at the provider (cloudcreate.cjs `find`), so a
// Create after a dropped answer or an app restart finds the server of the try before instead of making a second one.
// The record holds no provider token; the claim (the setup token) is what setup.json keeps anyway.

/** The pending record on disk (main.cjs: create-pending.json in the app's user data, mode 600). */
function fileStore(file) {
  return {
    read() {
      try {
        const r = JSON.parse(fs.readFileSync(file, 'utf8'));
        return r && cc.validRequestId(r.id) && cc.PROVIDERS[r.provider] && typeof r.claim === 'string' ? r : null;
      } catch {
        return null;
      }
    },
    write(rec) {
      // Loaded here, not at the top: the phone apps run this file without it and keep
      // their data in memory (scripts/phonesetup-bundle.mjs).
      require('./writeatomic.cjs').writeFileAtomic(file, JSON.stringify(rec), { mode: 0o600 });
    },
    clear() {
      fs.rmSync(file, { force: true });
    },
  };
}

/** In memory only (tests, and a flow without a file). */
function memoryStore() {
  let rec = null;
  return { read: () => (rec ? structuredClone(rec) : null), write: (r) => void (rec = structuredClone(r)), clear: () => void (rec = null) };
}

/** One line per provider on the picker: what it does here, and what to know first. */
const NOTES = {
  hetzner: 'Germany, Finland, the US and Singapore. Prices in euros.',
  digitalocean: 'North America, Europe, Asia and Australia.',
  vultr: 'Worldwide. Its API key works only from IP addresses you allow.',
  linode: 'North America, Europe, Asia and South America.',
  hostinger: 'Sets up a VPS you already bought. Buying stays in hPanel.',
};

/** Shown on the picker but not pickable yet. TODO: Dreamshift Cloud (a server Dreamshift runs for you, a future plan):
 *  once it exists it becomes a provider of its own in cloudcreate.cjs and leaves this list. */
const SOON = [{ id: 'taskdesk', name: 'Dreamshift Cloud', note: 'Coming soon: a server Dreamshift runs for you, no cloud account needed.' }];

/** A preset from the app (`createServerStart`, `openCreateServer`, POST /api/setup/create-server): a known provider and a size tier
 *  ('small' | 'rec' | 'team'), else nothing. Anything else is dropped, never shown. */
function presetOf(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  if (typeof r.provider === 'string' && Object.prototype.hasOwnProperty.call(cc.PROVIDERS, r.provider)) out.provider = r.provider;
  if (typeof r.size === 'string' && cc.TIERS.some((t) => t.id === r.size)) out.size = r.size;
  return out;
}

/**
 * deps: {emit(model), makeToken(), userData(claim, kind), publicKeys() → [{name,text}], tz, fetchImpl?, http?
 * (provider, token) → http (tests), onCreated({claim, server}), wait?, store? (fileStore; memoryStore by default),
 * created? (createdlist.cjs; the servers made and not joined yet), newRequestId?, now?, setTimer?, lookupFor?}
 */
function createFlow(deps) {
  const store = deps.store || memoryStore();
  const created = deps.created || memoryList();
  const setTimer = deps.setTimer || ((fn, ms) => setTimeout(fn, ms).unref?.());
  let janitor = null; // Hostinger: {provider, http, scriptId, serverId}: the only provider token kept after a create
  const newId = deps.newRequestId || (() => cc.newRequestId());
  const now = deps.now || (() => Date.now());
  let running = false; // a Create is under way: nothing resets, leaves or starts another until it ends
  const makeHttp = deps.http || ((provider, token) => cc.makeHttp(provider, token, { fetchImpl: deps.fetchImpl, device: deps.device || 'computer' }));
  let secret = ''; // the provider token: memory only, dropped on leave() and after the creation
  let http = null;
  let catalog = null;
  let vpsRaw = []; // Hostinger: the VPS waiting for setup, with their data center (the page shows less)
  let gen = 0; // a newer action wins over an older answer
  let preset = {}; // presetOf(): the size picked for the person ahead (they can still change it)
  let m = base();

  function base() {
    return {
      step: 'provider',
      providers: cc.ORDER.map((id) => ({ id, name: cc.PROVIDERS[id].name, note: NOTES[id], kind: cc.PROVIDERS[id].kind })),
      soon: SOON,
      provider: cc.ORDER[0],
      error: '',
      busy: '',
    };
  }
  const emit = () => deps.emit(view());
  // `busy` and `error` in `m` are keys (English with {placeholders}), `busyVars`/`errorVars` their values: a patch that
  // sets one without its values clears the old values. view() gives the page the filled English plus key and values.
  const set = (patch) => {
    const next = { ...patch };
    if ('busy' in next && !('busyVars' in next)) next.busyVars = {};
    if ('error' in next && !('errorVars' in next)) next.errorVars = {};
    m = { ...m, ...next };
    emit();
  };
  /** An error the page shows: a ProviderError carries its key and values, any other error its message as the key. */
  const errorOf = (err) => (err && err.key ? { error: err.key, errorVars: err.vars || {} } : { error: err?.message || String(err), errorVars: {} });
  const p = () => cc.PROVIDERS[m.provider];

  /** The pending record as the page shows it (no claim), or null. */
  function pendingView() {
    const rec = running ? null : store.read();
    if (!rec) return null;
    return { provider: rec.provider, providerName: cc.PROVIDERS[rec.provider].name, at: rec.at, sent: !!rec.sent, server: rec.server ? { id: rec.server.id, name: rec.server.name } : null, same: rec.provider === m.provider, blocked: rec.blocked || '', consoleUrl: cc.PROVIDERS[rec.provider].consoleUrl(rec.server?.id || '') };
  }

  /** `busy`/`error` as the page reads them: `busy` the English text (the desktop page and older phone apps show it),
   *  `busyKey` + `busyVars` for `tr(key, vars)` (same for `error`). */
  function said(field) {
    const key = m[field] || '';
    const vars = m[field + 'Vars'] || {};
    return { [field]: cc.fill(key, vars), [field + 'Key']: key, [field + 'Vars']: vars };
  }

  /** The model the page draws (no token: only its masked form). */
  function view() {
    const prov = p();
    const out = { ...m, ...said('busy'), ...said('error'), providerName: prov.name, kind: prov.kind, tokenUrl: prov.tokenUrl, tokenHelp: (cc.factsOf(m.provider, deps.device) || prov).tokenHelp, buyUrl: prov.buyUrl || '', creating: running, pending: pendingView() };
    if (m.step === 'plan' && catalog) {
      out.regions = catalog.regions.map((r) => ({ id: r.id, label: r.label }));
      // `instead`: the size this one stands in for here (it costs more), with its own name and the place's: the page says
      // "{instead} is not offered in {place}, so this is the {sizeLabel}, which costs more."
      const reg = catalog.regions.find((r) => r.id === m.region);
      const place = String(reg?.label || m.region || '').split(',')[0].trim();
      out.tiers = cc.tiersIn(catalog.sizes, m.region).map((t) => ({ id: t.id, label: t.label, note: t.note, available: !!t.size, price: t.price == null ? '' : cc.formatPrice(t.price, catalog.currency), size: t.size ? t.size.id : '', sizeLabel: t.size ? t.size.label : '', instead: t.instead ? t.instead.label : '', place: t.instead ? place : '' }));
      const tier = out.tiers.find((t) => t.id === m.tier);
      out.price = tier && tier.available ? tier.price : '';
      out.size = tier && tier.available ? tier.size : '';
    }
    return out;
  }

  function sshKey() {
    try {
      return cc.pickPublicKey(deps.publicKeys ? deps.publicKeys() : []);
    } catch {
      return null;
    }
  }

  async function useToken(token) {
    const t = String(token || '').trim();
    if (t.length < 8) return set({ error: 'Paste the whole API token.' });
    const my = ++gen;
    secret = t;
    http = makeHttp(m.provider, secret);
    set({ tokenMasked: cc.maskToken(t), busy: 'Reading your {provider} account…', busyVars: { provider: p().name }, error: '' });
    try {
      const key = sshKey();
      if (p().kind === 'setup') {
        const vps = await p().waiting(http);
        if (my !== gen) return;
        vpsRaw = vps;
        return set({ step: 'plan', busy: '', vps: vps.map((v) => ({ id: v.id, hostname: v.hostname, plan: v.plan, spec: cc.fill(SPEC, specVars(v)), specKey: SPEC, specVars: specVars(v), ip: v.ip })), vpsId: vps[0]?.id || '', sshKey: key ? { file: key.file, md5: key.md5 } : null, useKey: !!key });
      }
      catalog = await p().catalog(http);
      if (my !== gen) return;
      if (!catalog.regions.length) throw new cc.ProviderError('stock', '{provider} offers no region with a fitting size to this account right now.', 0, { provider: p().name });
      const region = cc.pickRegion(catalog.regions, catalog.sizes, deps.tz);
      const want = preset.size && cc.pickSize(catalog.sizes, region, preset.size) ? preset.size : '';
      const tier = want || (cc.pickSize(catalog.sizes, region, 'rec') ? 'rec' : 'small');
      set({ step: 'plan', busy: '', region, tier, sshKey: key ? { file: key.file, md5: key.md5 } : null, useKey: !!key });
    } catch (err) {
      if (my !== gen) return;
      secret = '';
      http = null;
      set({ busy: '', ...errorOf(err), tokenMasked: '' });
    }
  }

  /** Hostinger: delete the post-install script (it holds the setup token) and drop the last provider token. */
  async function dropScripts() {
    const j = janitor;
    janitor = null;
    if (!j) return;
    try {
      await cc.PROVIDERS[j.provider].dropScript(j.http, j.scriptId);
      created.update(j.provider, j.serverId, { scriptDropped: true });
    } catch {
      // Stays listed (createdlist.cjs): the start notice tells the person to delete it in hPanel.
    }
  }

  /** Once per click and per app: `running` is set before the first await, so an overlapping Create returns at once. */
  async function create() {
    if (running || m.busy || m.step !== 'plan') return;
    // An earlier try's error goes first: the screens wait for a new one (or `creating`), and the same error again
    // must still read as this try's answer.
    if (m.error) set({ error: '' });
    const v = view();
    let vps = null;
    if (p().kind === 'setup') {
      vps = vpsRaw.find((x) => x.id === m.vpsId);
      if (!vps) return set({ error: 'Pick the VPS to set up.' });
    } else if (!v.size) {
      return set({ error: 'This size is not sold in this region. Pick another one.' });
    }
    let rec = store.read();
    if (rec && rec.provider !== m.provider) {
      return set({ error: 'A server creation at {provider} did not finish, and it may have made a server. Check your {provider} console, then choose Forget it, or go back and create it at {provider}: Dreamshift finds that server instead of making a second one.', errorVars: { provider: cc.PROVIDERS[rec.provider].name } });
    }
    if (rec && rec.blocked) {
      return set({ error: '{provider} does not show the server of the try before. Check its console (delete the server there if it is still listed), then choose Forget it.', errorVars: { provider: cc.PROVIDERS[rec.provider].name } });
    }
    if (rec && vps && rec.vpsId && rec.vpsId !== vps.id) {
      return set({ error: 'The setup of another VPS did not finish. Pick that VPS again, or check hPanel and choose Forget it.' });
    }
    running = true;
    const provider = m.provider;
    const myHttp = http;
    const kind = p().kind === 'setup' ? 'bash' : 'cloud';
    set({ step: 'creating', busy: 'Starting', progress: [], error: '' });
    const fresh = async () => ({ claim: await deps.makeToken(), at: now() });
    let server = null;
    let sentNow = false;
    try {
      const retry = !!(rec && rec.sent);
      if (!rec) {
        rec = { id: newId(), provider, ...(await fresh()), sent: false, ...(vps ? { vpsId: vps.id } : {}) };
        store.write(rec);
      } else if (!rec.sent && now() - (rec.at || 0) > CLAIM_MAX_AGE_MS) {
        // Nothing went out with the old setup token, but it is old: a new one.
        store.write((rec = { ...rec, ...(await fresh()) }));
      }
      // After a create call without an answer the provider may list the server late: no new create for a while.
      const mayCreate = !(rec.sent && !rec.server && now() - (rec.sentAt || rec.at || 0) < COOLDOWN_MS);
      const key = m.useKey ? sshKey() : null;
      server = await cc.createServer({
        provider,
        http: myHttp,
        region: m.region,
        size: v.size,
        vps,
        // Hostinger runs a post-install script (a shell script); the others take cloud-config.
        userData: await deps.userData(rec.claim, kind),
        key,
        requestId: rec.id,
        retry,
        knownId: rec.server ? rec.server.id : '',
        mayCreate,
        // The lookup missed: the next server gets a new setup token (the old one may sit in a server we never see).
        onMiss: async () => {
          store.write((rec = { ...rec, ...(await fresh()), sent: false }));
          return await deps.userData(rec.claim, kind);
        },
        onSent: () => {
          sentNow = true;
          store.write((rec = { ...rec, sent: true, sentAt: now() }));
        },
        onMade: (made) => {
          store.write((rec = { ...rec, sent: true, server: { id: String(made.id), name: made.name || '' } }));
          // Listed until this computer joins it or the person deleted it (createdlist.cjs).
          created.add({ provider, id: String(made.id), name: made.name || '', consoleUrl: cc.PROVIDERS[provider].consoleUrl(String(made.id)), at: now(), ...(made.scriptId ? { scriptId: made.scriptId } : {}) });
        },
        onStep: (key, vars = {}) => set({ busy: key, busyVars: vars, progress: [...new Set([...(m.progress || []), cc.fill(key, vars)])] }),
        wait: deps.wait,
        ...(deps.lookupFor != null ? { lookupFor: deps.lookupFor } : {}),
      });
    } catch (err) {
      running = false;
      if (err && err.kind === 'gone' && rec) store.write((rec = { ...rec, blocked: 'gone' }));
      // Surely nothing made (the provider refused this create call, or no create call went out): the next Create starts fresh.
      // A server id the provider gave (an error while waiting for its IP) or an earlier create whose retry lookup failed stays.
      else if (rec && !rec.server && (!rec.sent || (sentNow && !err.maybeMade && !cc.mayHaveMade(err)))) store.clear();
      // The note goes around the error as one key ({error} the provider's English, already filled), so it reads as a sentence.
      const said = errorOf(err);
      if (err && err.maybeMade) return set({ step: 'plan', busy: '', error: '{error} It may have made the server anyway. Dreamshift checks for it again before it makes anything; wait a few minutes, then press Create.', errorVars: { error: cc.fill(said.error, said.errorVars) } });
      return set({ step: 'plan', busy: '', ...said });
    }
    // The server exists. The provider token goes now; only Hostinger's script janitor keeps it, for at most 30 min.
    secret = '';
    http = null;
    catalog = null;
    if (server.scriptId) {
      created.update(provider, server.id, { scriptId: server.scriptId });
      janitor = { provider, http: myHttp, scriptId: server.scriptId, serverId: server.id };
      setTimer(() => void dropScripts(), SCRIPT_MAX_MS);
    }
    running = false;
    try {
      await deps.onCreated({ claim: rec.claim, server: { ...server, price: v.price || '', region: m.region || '', size: v.size || '' }, dropScript: server.scriptId ? () => dropScripts() : null });
    } catch (err) {
      // Not handed over: the record stays (the next Create picks the same server up) and the server stays listed.
      return set({ step: 'failed', busy: '', error: 'The server exists at {provider} ({name}), but Dreamshift could not open its setup: {error}. Open Create my server again to go on with it, or delete it in the provider’s console (File menu).', errorVars: { provider: cc.PROVIDERS[provider].name, name: server.name || server.id, error: err?.message || String(err) } });
    }
    // Handed over: setup.json has the server, created-servers.json keeps it until the join.
    store.clear();
    set({ step: 'done', busy: '' });
  }

  function back() {
    if (running) return;
    gen++;
    if (m.step === 'plan' || m.step === 'token') {
      secret = '';
      http = null;
      catalog = null;
      return set({ step: m.step === 'plan' ? 'token' : 'provider', error: '', busy: '', tokenMasked: '' });
    }
    return 'leave';
  }

  return {
    view,
    /** Opens the picker; with a preset provider (presetOf) it goes straight to its token step (Back returns to the list). */
    start(raw) {
      // A Create under way keeps its page (a reload, a second Create my server, the setup agent's call).
      if (running) return emit();
      // A new start never keeps the token of an earlier visit.
      gen++;
      secret = '';
      http = null;
      catalog = null;
      vpsRaw = [];
      preset = presetOf(raw);
      m = base();
      if (preset.provider) m = { ...m, provider: preset.provider, step: 'token', tokenMasked: '' };
      emit();
    },
    /** One action of the page; 'leave' when the person leaves the flow (main.cjs goes back). */
    async act(action, params = new URLSearchParams(), readToken = async () => '') {
      if (action === 'provider') {
        const id = params.get('id');
        if (!cc.PROVIDERS[id]) return;
        if (m.step !== 'provider') return;
        return set({ provider: id, error: '' });
      }
      if (action === 'next' && m.step === 'provider') return set({ step: 'token', error: '', tokenMasked: '' });
      if (action === 'token' && m.step === 'token') return useToken(await readToken());
      // The wizard's key screen waits for a view with step 'plan' or an error: a key that comes while the flow is not
      // at its token step (started over, the hosting list again) never ends silently. A key on the plan step keeps it.
      if (action === 'token' && !running && m.step !== 'plan' && m.step !== 'creating') return set({ error: 'Pick the hosting company again, then paste the key.', busy: '' });
      if (action === 'region' && m.step === 'plan' && catalog && catalog.regions.some((r) => r.id === params.get('id'))) return set({ region: params.get('id'), error: '' });
      if (action === 'tier' && m.step === 'plan' && cc.TIERS.some((t) => t.id === params.get('id'))) return set({ tier: params.get('id'), error: '' });
      if (action === 'vps' && m.step === 'plan' && (m.vps || []).some((v) => v.id === params.get('id'))) return set({ vpsId: params.get('id'), error: '' });
      if (action === 'key' && m.step === 'plan' && m.sshKey) return set({ useKey: params.get('on') === '1' });
      if (action === 'reload' && m.step === 'plan' && p().kind === 'setup' && secret) return useToken(secret);
      if (action === 'create') return create();
      // Forget it asks twice: the first press says what it means, the second (sure=1) forgets the try.
      if (action === 'forget' && !running && store.read()) {
        if (params.get('sure') !== '1') return set({ confirmForget: true, error: '' });
        store.clear();
        return set({ confirmForget: false, error: '' });
      }
      if (action === 'unforget') return set({ confirmForget: false });
      if (action === 'back') return back();
      if (action === 'cancel') {
        if (running) return;
        gen++;
        secret = '';
        http = null;
        catalog = null;
        return 'leave';
      }
    },
    /** Drop everything (the window closed, or the person left the flow). */
    leave() {
      // The window closed or the page left while a Create runs: it goes on (the server and its id must not get lost);
      // onCreated saves it, and the token goes when it ends.
      if (running) return;
      gen++;
      secret = '';
      http = null;
      catalog = null;
      vpsRaw = [];
      preset = {};
      m = base();
    },
    hasToken: () => Boolean(secret),
    /** A provider token still in memory for Hostinger's script (at most SCRIPT_MAX_MS after the create). */
    holdsScriptToken: () => Boolean(janitor),
    /** The server reported (main.cjs): Hostinger's script with the setup token goes, and the token with it. */
    dropScripts,
    /** A Create is under way (main.cjs: no other setup page takes the window meanwhile). */
    creating: () => running,
  };
}

module.exports = { createFlow, NOTES, SOON, presetOf, fileStore, memoryStore, COOLDOWN_MS, CLAIM_MAX_AGE_MS, SCRIPT_MAX_MS };
