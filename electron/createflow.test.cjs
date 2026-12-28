// "Create my server": the flow behind the page with a fake provider (no network). The token must never show up in any
// model the page gets, and leaves memory on Back, Cancel and after the creation.
const test = require('node:test');
const assert = require('node:assert');
const cc = require('./cloudcreate.cjs');
const createFlowMod = require('./createflow.cjs');
const { createFlow, memoryStore } = createFlowMod;
const { memoryList, createdList } = require('./createdlist.cjs');
const { until } = require('../server/testuntil.ts');

// Made at run time, so the secret scan does not take a made-up token for a real one.
const TOKEN = ['dop', 'v1', 'fake' + 'x'.repeat(16) + 'SECRET'].join('_');

function fakeDO({ fail } = {}) {
  const calls = [];
  const http = async (method, path, body) => {
    calls.push({ method, path, body });
    if (fail && path.startsWith(fail.path)) throw fail.error;
    if (path.startsWith('/regions')) return { regions: [{ slug: 'nyc3', name: 'New York 3', available: true }, { slug: 'fra1', name: 'Frankfurt 1', available: true }] };
    if (path.startsWith('/sizes')) return { sizes: [{ slug: 's-4vcpu-8gb', vcpus: 4, memory: 8192, disk: 160, price_monthly: 48, regions: ['nyc3', 'fra1'], available: true }, { slug: 's-2vcpu-4gb', vcpus: 2, memory: 4096, disk: 80, price_monthly: 24, regions: ['fra1'], available: true }] };
    if (path === '/tags') return { tag: {} };
    if (path === '/droplets') return { droplet: { id: 42 } };
    if (path === '/droplets/42') return { droplet: { status: 'new', networks: { v4: [{ type: 'public', ip_address: '192.0.2.7' }] } } };
    throw new Error(`no route ${method} ${path}`);
  };
  return { http, calls };
}

function setup(over = {}) {
  const models = [];
  const created = [];
  const prov = over.fake || fakeDO();
  const tokens = [];
  const flow = createFlow({
    emit: (m) => models.push(structuredClone(m)),
    makeToken: () => 'tdc1_CLAIM',
    userData: (claim, kind) => `${kind}:${claim}`,
    publicKeys: () => over.keys || [],
    tz: 'Europe/Berlin',
    http: (provider, token) => (tokens.push(token), prov.http),
    onCreated: (r) => created.push(r),
    wait: async () => {},
  });
  return { flow, models, created, prov, tokens, last: () => models.at(-1) };
}

const q = (s) => new URLSearchParams(s);

test('the whole way: provider, token, defaults, the exact price, create, hand-over', async () => {
  const { flow, models, created, prov, tokens, last } = setup();
  flow.start();
  assert.equal(last().step, 'provider');
  assert.equal(last().providers.length, 5);
  await flow.act('provider', q('id=digitalocean'));
  await flow.act('next');
  assert.equal(last().step, 'token');
  await flow.act('token', q(''), async () => `  ${TOKEN}\n`);
  assert.deepEqual(tokens, [TOKEN]);
  const plan = last();
  assert.equal(plan.step, 'plan');
  assert.equal(plan.region, 'fra1'); // nearest to Europe/Berlin
  assert.equal(plan.tier, 'rec');
  assert.equal(plan.price, '$48.00');
  assert.equal(plan.size, 's-4vcpu-8gb');
  assert.equal(plan.tokenMasked, 'dop_••••••••CRET');
  assert.deepEqual(plan.tiers.map((t) => [t.id, t.available, t.price]), [['small', true, '$24.00'], ['rec', true, '$48.00'], ['team', false, '']]);
  await flow.act('tier', q('id=small'));
  assert.equal(last().price, '$24.00');
  assert.equal(plan.tiers.find((t) => t.id === 'small').instead, '', 'the usual size, sold here: nothing to explain');
  await flow.act('region', q('id=nyc3'));
  assert.equal(last().size, 's-4vcpu-8gb'); // no 2/4 in nyc3: the next bigger one
  // ... and S4 says why it costs more: the size it stands in for, the place and its own name.
  const small = last().tiers.find((t) => t.id === 'small');
  assert.deepEqual([small.instead, small.place, small.sizeLabel, small.price], ['s-2vcpu-4gb', 'New York 3', 's-4vcpu-8gb', '$48.00']);
  assert.equal(last().tiers.find((t) => t.id === 'rec').instead, '');
  await flow.act('tier', q('id=team'));
  assert.equal(last().price, ''); // no 8/16 at all
  await flow.act('create');
  assert.match(last().error, /not sold in this region/);
  await flow.act('tier', q('id=rec'));
  assert.ok(flow.hasToken());
  await flow.act('create');
  assert.equal(created.length, 1);
  assert.equal(created[0].claim, 'tdc1_CLAIM');
  assert.deepEqual({ ...created[0].server }, { provider: 'digitalocean', id: '42', name: 'dreamshift', ip: '192.0.2.7', consoleUrl: 'https://cloud.digitalocean.com/droplets/42', price: '$48.00', region: 'nyc3', size: 's-4vcpu-8gb' });
  assert.equal(prov.calls.find((c) => c.path === '/droplets').body.user_data, 'cloud:tdc1_CLAIM');
  assert.equal(flow.hasToken(), false);
  assert.equal(last().step, 'done');
  // The token is in no model the page ever got.
  assert.ok(!JSON.stringify(models).includes('SECRET'));
  assert.ok(!JSON.stringify(models).includes('0123456789'));
});

test('a refused token: plain words, the token dropped, the field asked again', async () => {
  const fake = fakeDO({ fail: { path: '/regions', error: cc.plainError('digitalocean', 401, { id: 'unauthorized', message: 'Unable to authenticate you' }) } });
  const { flow, last } = setup({ fake });
  flow.start();
  await flow.act('provider', q('id=digitalocean'));
  await flow.act('next');
  await flow.act('token', q(''), async () => TOKEN);
  assert.equal(last().step, 'token');
  assert.match(last().error, /did not accept this API token/);
  // Key + values for the phone apps' and the desktop app's tr(): no name inside the key.
  assert.equal(last().errorKey, '{provider} did not accept this API token. Check that you copied all of it, and that it is not expired or deleted.');
  assert.deepEqual(last().errorVars, { provider: 'DigitalOcean', message: 'Unable to authenticate you' });
  assert.equal(flow.hasToken(), false);
  await flow.act('token', q(''), async () => 'x');
  assert.match(last().error, /whole API token/);
  assert.equal(last().errorKey, 'Paste the whole API token.');
  assert.deepEqual(last().errorVars, {}, 'a new error drops the values of the one before');
});

test('busy and error texts go out as key + values: the English filled, the key with {placeholders}', async () => {
  let release;
  const gate = new Promise((r) => (release = r));
  const slow = fakeDO();
  const inner = slow.http;
  slow.http = async (m, p, b) => (p.startsWith('/regions') && (await gate), inner(m, p, b));
  const { flow, models, last } = setup({ fake: slow });
  flow.start();
  await flow.act('provider', q('id=digitalocean'));
  await flow.act('next');
  const reading = flow.act('token', q(''), async () => TOKEN);
  await until('the busy text', () => last().busy);
  assert.equal(last().busy, 'Reading your DigitalOcean account…');
  assert.equal(last().busyKey, 'Reading your {provider} account…');
  assert.deepEqual(last().busyVars, { provider: 'DigitalOcean' });
  release();
  await reading;
  assert.equal(last().busy, '');
  assert.equal(last().busyKey, '');
  assert.deepEqual(last().busyVars, {});
  await flow.act('create');
  const steps = models.filter((x) => x.step === 'creating' && x.busyKey === 'Creating the server at {provider}');
  assert.ok(steps.length, 'the create step as a key');
  assert.equal(steps[0].busy, 'Creating the server at DigitalOcean');
  assert.deepEqual(steps[0].busyVars, { provider: 'DigitalOcean' });
  assert.ok(steps[0].progress.includes('Creating the server at DigitalOcean'), 'progress keeps the English for the desktop page');
  for (const x of models) {
    for (const f of ['busy', 'error']) assert.equal(x[f], cc.fill(x[f + 'Key'], x[f + 'Vars']), `${f} is its key filled`);
    assert.ok(!/\{\w+\}/.test(x.busy + x.error), 'no placeholder left in the English');
  }
});

test('a failed creation stays on the plan with the reason; Back and Cancel forget the token', async () => {
  const fake = fakeDO({ fail: { path: '/droplets', error: cc.plainError('digitalocean', 422, { id: 'unprocessable_entity', message: 'You have reached the droplet limit' }) } });
  const { flow, last, created } = setup({ fake });
  flow.start();
  await flow.act('provider', q('id=digitalocean'));
  await flow.act('next');
  await flow.act('token', q(''), async () => TOKEN);
  await flow.act('create');
  assert.equal(created.length, 0);
  assert.equal(last().step, 'plan');
  assert.match(last().error, /limit/);
  assert.ok(flow.hasToken());
  await flow.act('back');
  assert.equal(last().step, 'token');
  assert.equal(flow.hasToken(), false);
  await flow.act('back');
  assert.equal(last().step, 'provider');
  assert.equal(await flow.act('back'), 'leave');
  assert.equal(await flow.act('cancel'), 'leave');
});

test('Create again after a failed try: the old error goes first, so the screens read the next answer as new', async () => {
  const fake = fakeDO({ fail: { path: '/droplets', error: cc.plainError('digitalocean', 422, { id: 'unprocessable_entity', message: 'You have reached the droplet limit' }) } });
  const { flow, models, last } = setup({ fake });
  flow.start();
  await flow.act('provider', q('id=digitalocean'));
  await flow.act('next');
  await flow.act('token', q(''), async () => TOKEN);
  await flow.act('create');
  const old = last().error;
  assert.match(old, /limit/);
  const from = models.length;
  await flow.act('create');
  const after = models.slice(from);
  assert.equal(after[0].error, '', 'the first view after the second Create has no error');
  assert.equal(after[0].step, 'plan');
  assert.equal(last().error, old); // the same refusal again, after the cleared view
});

test('the SSH key: offered when ~/.ssh has one, on by default, can be turned off', async () => {
  const pub = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl demo@example.com';
  const fake = fakeDO();
  const base = fake.http;
  fake.http = async (m, p, b) => (p === '/account/keys' ? { ssh_key: { id: 9 } } : base(m, p, b));
  const { flow, last } = setup({ fake, keys: [{ name: 'id_ed25519.pub', text: pub }] });
  flow.start();
  await flow.act('provider', q('id=digitalocean'));
  await flow.act('next');
  await flow.act('token', q(''), async () => TOKEN);
  assert.equal(last().sshKey.file, 'id_ed25519.pub');
  assert.equal(last().useKey, true);
  await flow.act('key', q('on=0'));
  assert.equal(last().useKey, false);
  await flow.act('create');
  assert.equal(fake.calls.find((c) => c.path === '/droplets')?.body?.ssh_keys, undefined);
});

test('Hostinger: no VPS waiting shows the way to buy one; a waiting VPS gets the script, never a purchase', async () => {
  let vms = [];
  const calls = [];
  const fake = {
    http: async (method, path, body) => {
      calls.push({ method, path, body });
      if (path === '/api/vps/v1/virtual-machines' && method === 'GET') return vms;
      if (path === '/api/vps/v1/templates') return [{ id: 7, name: 'Ubuntu 24.04 LTS' }];
      if (path === '/api/vps/v1/post-install-scripts') return { id: 3 };
      if (path.endsWith('/setup')) return { id: 1 };
      if (method === 'DELETE') return {};
      throw new Error(`no route ${path}`);
    },
  };
  const { flow, last, created } = setup({ fake });
  flow.start();
  await flow.act('provider', q('id=hostinger'));
  await flow.act('next');
  await flow.act('token', q(''), async () => 'hostinger-token-123456');
  assert.equal(last().step, 'plan');
  assert.deepEqual(last().vps, []);
  assert.equal(last().buyUrl, 'https://www.hostinger.com/vps-hosting');
  vms = [{ id: 1, hostname: 'srv1.example.com', state: 'initial', plan: 'KVM 2', cpus: 2, memory: 8192, disk: 102400, data_center_id: 9, ipv4: [{ address: '192.0.2.9' }] }];
  await flow.act('reload');
  assert.equal(last().vpsId, '1');
  await flow.act('create');
  assert.equal(created[0].server.ip, '192.0.2.9');
  assert.equal(calls.find((c) => c.path === '/api/vps/v1/post-install-scripts').body.content, 'bash:tdc1_CLAIM');
  assert.equal(calls.find((c) => c.path.endsWith('/setup')).body.data_center_id, 9);
  assert.ok(!calls.some((c) => c.method === 'POST' && c.path === '/api/vps/v1/virtual-machines'));
  await created[0].dropScript();
  assert.ok(calls.some((c) => c.method === 'DELETE' && c.path === '/api/vps/v1/post-install-scripts/3'));
});

test('a preset from the app: the provider opens at its token step, the size is picked ahead, junk is dropped', async () => {
  const { presetOf } = require('./createflow.cjs');
  assert.deepEqual(presetOf({ provider: 'digitalocean', size: 'small' }), { provider: 'digitalocean', size: 'small' });
  assert.deepEqual(presetOf({ provider: 'aws', size: 'huge' }), {});
  assert.deepEqual(presetOf({ provider: '__proto__', size: 'toString' }), {});
  assert.deepEqual(presetOf(null), {});
  const { flow, last } = setup();
  flow.start({ provider: 'digitalocean', size: 'small' });
  assert.equal(last().step, 'token');
  assert.equal(last().provider, 'digitalocean');
  await flow.act('token', q(''), async () => TOKEN);
  assert.equal(last().tier, 'small');
  assert.equal(last().size, 's-2vcpu-4gb');
  await flow.act('back');
  await flow.act('back');
  assert.equal(last().step, 'provider');
  flow.leave();
  flow.start();
  assert.equal(last().step, 'provider');
  assert.equal(last().soon[0].name, 'Dreamshift Cloud');
});

// ---------- one server per Create (PR #650 review: overlapping Creates made two billable servers) ----------

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fileStore } = require('./createflow.cjs');

/** A DigitalOcean account that keeps its droplets: POST makes one (with its tags), GET by tag finds it. `drop` drops
 *  the answer of the next N create calls after the droplet is made (a timeout), `hideFor` keeps a new droplet out of
 *  the list for N lookups (the API is a moment behind). */
function doAccount({ drop = 0, hideFor = 0, refuse = null } = {}) {
  const droplets = [];
  const calls = [];
  let hidden = 0;
  const http = async (method, p, body) => {
    calls.push({ method, path: p, body });
    if (p.startsWith('/regions')) return { regions: [{ slug: 'fra1', name: 'Frankfurt 1', available: true }] };
    if (p.startsWith('/sizes')) return { sizes: [{ slug: 's-4vcpu-8gb', vcpus: 4, memory: 8192, disk: 160, price_monthly: 48, regions: ['fra1'], available: true }] };
    if (method === 'POST' && p === '/tags') return { tag: { name: body.name } };
    if (method === 'POST' && p === '/droplets') {
      await new Promise((r) => setTimeout(r, 5));
      if (refuse) throw refuse;
      const d = { id: 100 + droplets.length, name: body.name, tags: body.tags, networks: { v4: [{ type: 'public', ip_address: `192.0.2.${100 + droplets.length}` }] } };
      droplets.push(d);
      hidden = hideFor;
      if (drop > 0) {
        drop--;
        throw new cc.ProviderError('network', 'DigitalOcean cannot be reached from this computer right now.');
      }
      return { droplet: { id: d.id } };
    }
    if (method === 'GET' && p.startsWith('/droplets?tag_name=')) {
      if (hidden > 0) {
        hidden--;
        return { droplets: [] };
      }
      const tag = decodeURIComponent(p.split('tag_name=')[1].split('&')[0]);
      return { droplets: droplets.filter((d) => (d.tags || []).includes(tag)) };
    }
    const one = /^\/droplets\/(\d+)$/.exec(p);
    if (one) return { droplet: { status: 'new', ...droplets.find((d) => String(d.id) === one[1]) } };
    throw new Error(`no route ${method} ${p}`);
  };
  return { http, calls, droplets, reveal: () => void (hidden = 0), posts: () => calls.filter((c) => c.method === 'POST' && c.path === '/droplets').length };
}

function flowWith(account, { store, makeToken, now, created, onCreated, setTimer } = {}) {
  const models = [];
  const done = [];
  let n = 0;
  const flow = createFlow({
    emit: (m) => models.push(structuredClone(m)),
    makeToken: makeToken || (async () => `tdc1_CLAIM${++n}`),
    userData: (claim, kind) => `${kind}:${claim}`,
    publicKeys: () => [],
    tz: 'Europe/Berlin',
    http: () => account.http,
    onCreated: onCreated || ((r) => done.push(r)),
    wait: async () => {},
    ...(store ? { store } : {}),
    ...(now ? { now } : {}),
    ...(created ? { created } : {}),
    ...(setTimer ? { setTimer } : {}),
  });
  return { flow, models, created: done, last: () => models.at(-1) };
}

async function toPlan(flow) {
  flow.start({ provider: 'digitalocean' });
  await flow.act('token', q(''), async () => TOKEN);
}

const tmpStore = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-create-'));
  return { file: path.join(dir, 'create-pending.json'), dir };
};

test('a double click (makeToken still pending) makes one server', async () => {
  const account = doAccount();
  let release;
  const slow = new Promise((r) => (release = r));
  const { flow, created, last } = flowWith(account, { makeToken: async () => (await slow, 'tdc1_SLOW') });
  await toPlan(flow);
  const a = flow.act('create');
  const b = flow.act('create'); // the second click, while the first waits for its setup token
  assert.equal(last().step, 'creating', 'the page leaves the plan at once: no Create button to press again');
  assert.equal(last().creating, true);
  release();
  await Promise.all([a, b]);
  assert.equal(account.posts(), 1);
  assert.equal(created.length, 1);
  assert.equal(account.droplets.length, 1);
});

test('two windows at once: a second Create my server and its Create while one runs change nothing', async () => {
  const account = doAccount();
  const { flow, created, last } = flowWith(account);
  await toPlan(flow);
  const first = flow.act('create');
  // The setup agent's POST /api/setup/create-server (or a reload) opens the page again with another preset.
  flow.start({ provider: 'hetzner' });
  assert.equal(last().step, 'creating', 'the running Create keeps its page');
  assert.equal(last().provider, 'digitalocean');
  const second = flow.act('create');
  assert.equal(await flow.act('back'), undefined, 'no Back while it runs');
  assert.equal(await flow.act('cancel'), undefined, 'no Cancel while it runs');
  flow.leave(); // the window closed: the server must not get lost
  await Promise.all([first, second]);
  assert.equal(account.posts(), 1);
  assert.equal(created.length, 1, 'handed over although the window closed');
  assert.equal(created[0].server.id, '100');
  assert.equal(flow.hasToken(), false);
});

test('a dropped answer: the server made anyway is found and used, never a second one', async () => {
  const account = doAccount({ drop: 1 });
  const { flow, created } = flowWith(account);
  await toPlan(flow);
  await flow.act('create');
  assert.equal(account.posts(), 1);
  assert.equal(created.length, 1);
  assert.equal(created[0].server.id, '100');
  const post = account.calls.find((c) => c.method === 'POST' && c.path === '/droplets');
  assert.equal(post.body.tags.length, 1);
  assert.match(post.body.tags[0], /^taskdesk-req-[0-9a-f]{16}$/);
});

test('retry after a dropped answer the provider does not list yet: no create for a while, then the same request with a new setup token', async () => {
  const account = doAccount({ drop: 1, hideFor: 1000 });
  const { file } = tmpStore();
  const store = fileStore(file);
  let clock = 1_000_000;
  const { flow, created, last } = flowWith(account, { store, now: () => clock });
  await toPlan(flow);
  await flow.act('create');
  assert.equal(created.length, 0);
  assert.equal(last().step, 'plan');
  assert.match(last().error, /may have made the server anyway/);
  assert.match(last().errorKey, /^\{error\} It may have made the server anyway/);
  assert.ok(last().errorVars.error && !last().errorVars.error.includes('{'), 'the provider error inside, filled');
  assert.ok(account.calls.filter((c) => c.path.startsWith('/droplets?tag_name=')).length >= 10, 'looked for it for a while');
  const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(rec.sent, true);
  assert.equal(rec.provider, 'digitalocean');
  assert.equal((fs.statSync(file).mode & 0o777).toString(8), '600');
  assert.ok(!fs.readFileSync(file, 'utf8').includes(TOKEN), 'no provider token on disk');
  assert.equal(last().pending.same, true);
  // Pressed again at once: it looks again, finds nothing, and creates nothing (too soon to be sure).
  clock += 60_000;
  await flow.act('create');
  assert.equal(account.posts(), 1);
  assert.match(last().error, /Wait a few minutes/);
  // It shows up now: the next Create takes it.
  account.reveal();
  await flow.act('create');
  assert.equal(account.posts(), 1);
  assert.equal(created.length, 1);
  assert.equal(created[0].server.id, '100');
  assert.equal(created[0].claim, rec.claim, 'the setup token inside that server');
  assert.equal(fs.existsSync(file), false, 'done: the record goes');
});

test('after the wait a sure miss creates once more, with the same request id but a new setup token', async () => {
  const account = doAccount({ drop: 1, hideFor: 1000 });
  const store = memoryStore();
  let clock = 1_000_000;
  const { flow, created } = flowWith(account, { store, now: () => clock });
  await toPlan(flow);
  await flow.act('create');
  const first = store.read();
  account.droplets.length = 0; // it never came: the provider dropped it
  clock += createFlowMod.COOLDOWN_MS + 1;
  await flow.act('create');
  assert.equal(account.posts(), 2);
  assert.equal(created.length, 1);
  assert.notEqual(created[0].claim, first.claim, 'a new setup token for the new server');
  const posts = account.calls.filter((c) => c.method === 'POST' && c.path === '/droplets');
  assert.deepEqual(posts[1].body.tags, posts[0].body.tags, 'the same request id');
});

test('the app closed halfway: after a restart Create finds the server of the try before', async () => {
  const account = doAccount();
  const { file } = tmpStore();
  // The first run: the record says the create call went out (the app quit before the answer).
  fileStore(file).write({ id: 'ab12cd34ef567890', provider: 'digitalocean', claim: 'tdc1_EARLIER', at: 1, sent: true });
  account.droplets.push({ id: 7, name: 'taskdesk', tags: ['taskdesk-req-ab12cd34ef567890'], networks: { v4: [{ type: 'public', ip_address: '192.0.2.7' }] } });
  const { flow, created, last } = flowWith(account, { store: fileStore(file) });
  await toPlan(flow);
  assert.equal(last().pending.provider, 'digitalocean');
  assert.equal(last().pending.sent, true);
  await flow.act('create');
  assert.equal(account.posts(), 0);
  assert.equal(created[0].server.id, '7');
  assert.equal(created[0].claim, 'tdc1_EARLIER');
});

test('an unfinished try at another provider blocks Create there until it is checked; Forget it clears it', async () => {
  const account = doAccount();
  const store = memoryStore();
  store.write({ id: 'ab12cd34ef567890', provider: 'hetzner', claim: 'tdc1_X', at: 1, sent: true });
  const { flow, created, last } = flowWith(account, { store });
  await toPlan(flow);
  assert.equal(last().pending.same, false);
  await flow.act('create');
  assert.equal(account.posts(), 0);
  assert.match(last().error, /at Hetzner did not finish/);
  assert.match(last().errorKey, /^A server creation at \{provider\} did not finish/);
  assert.deepEqual(last().errorVars, { provider: 'Hetzner' });
  await flow.act('forget');
  assert.equal(last().confirmForget, true, 'asks first');
  assert.ok(last().pending);
  await flow.act('forget', q('sure=1'));
  assert.equal(last().pending, null);
  await flow.act('create');
  assert.equal(account.posts(), 1);
  assert.equal(created.length, 1);
});

test('a sure refusal (422) leaves no record: the next Create is a new request', async () => {
  const account = doAccount({ refuse: new cc.ProviderError('other', 'DigitalOcean answered with an error (422).', 422) });
  const store = memoryStore();
  const { flow, last } = flowWith(account, { store });
  await toPlan(flow);
  await flow.act('create');
  assert.equal(store.read(), null);
  assert.doesNotMatch(last().error, /may have made/);
  // A lookup that cannot answer never leads to a blind create.
  store.write({ id: 'ab12cd34ef567890', provider: 'digitalocean', claim: 'tdc1_X', at: 1, sent: true });
  const broken = doAccount();
  const inner = broken.http;
  broken.http = async (m, p, b) => {
    if (p.startsWith('/droplets?tag_name=')) throw new cc.ProviderError('network', 'down');
    return inner(m, p, b);
  };
  const f2 = flowWith(broken, { store });
  await toPlan(f2.flow);
  await f2.flow.act('create');
  assert.equal(broken.posts(), 0);
  assert.ok(store.read(), 'kept for the next try');
});

test('an error after the provider made the server (its IP poll) keeps the record: the next Create takes that server', async () => {
  const account = doAccount();
  const inner = account.http;
  let fail = true;
  account.http = async (m, p, b) => {
    if (fail && /^\/droplets\/\d+$/.test(p)) throw new cc.ProviderError('token', 'refused', 401);
    return inner(m, p, b);
  };
  const store = memoryStore();
  const { flow, created } = flowWith(account, { store });
  await toPlan(flow);
  // DigitalOcean's create answer has no IP, so the poll runs and fails.
  await flow.act('create');
  assert.equal(created.length, 0);
  assert.equal(store.read().server.id, '100');
  fail = false;
  await flow.act('create');
  assert.equal(account.posts(), 1);
  assert.equal(created[0].server.id, '100');
});

// ---------- review round 2 ----------

test('a known server id is never created again: gone at the provider blocks Create until Forget it twice', async () => {
  const account = doAccount();
  const store = memoryStore();
  store.write({ id: 'ab12cd34ef567890', provider: 'digitalocean', claim: 'tdc1_X', at: 1, sent: true, sentAt: 1, server: { id: '77', name: 'taskdesk' } });
  // No droplet 77 in this account (deleted, or another project's token): GET /droplets/77 answers 404.
  const inner = account.http;
  account.http = async (m, p, b) => {
    if (p === '/droplets/77') throw new cc.ProviderError('other', 'not found', 404);
    return inner(m, p, b);
  };
  const { flow, created, last } = flowWith(account, { store });
  await toPlan(flow);
  await flow.act('create');
  assert.equal(account.posts(), 0, 'no create');
  assert.equal(account.calls.filter((c) => c.path.startsWith('/droplets?tag_name=')).length, 0, 'not even a tag lookup: the id is known');
  assert.match(last().error, /does not show the server of the try before/);
  assert.match(last().errorKey, /^\{provider\} does not show the server of the try before \(id \{id\}\)/);
  assert.deepEqual(last().errorVars, { provider: 'DigitalOcean', id: '77' });
  assert.equal(store.read().blocked, 'gone');
  await flow.act('create');
  assert.equal(account.posts(), 0, 'still blocked');
  assert.match(last().error, /choose Forget it/);
  await flow.act('forget');
  await flow.act('create');
  assert.equal(account.posts(), 0, 'one press of Forget it is not enough');
  await flow.act('forget', q('sure=1'));
  await flow.act('create');
  assert.equal(account.posts(), 1);
  assert.equal(created.length, 1);
});

test('the created list: the server is listed as soon as its id is known and stays after the hand-over', async () => {
  const account = doAccount();
  const { dir } = tmpStore();
  const list = createdList(path.join(dir, 'created-servers.json'));
  const { flow } = flowWith(account, { created: list });
  await toPlan(flow);
  await flow.act('create');
  const [e] = list.read();
  assert.equal(e.provider, 'digitalocean');
  assert.equal(e.id, '100');
  assert.equal(e.consoleUrl, 'https://cloud.digitalocean.com/droplets/100');
  assert.equal((fs.statSync(path.join(dir, 'created-servers.json')).mode & 0o777).toString(8), '600');
  assert.ok(!fs.readFileSync(path.join(dir, 'created-servers.json'), 'utf8').includes('tdc1_'), 'no setup token in the list');
  // Only the join (main.cjs) or the person's "I deleted it" removes it.
  list.remove('digitalocean', '100');
  assert.deepEqual(list.read(), []);
  assert.equal(fs.existsSync(path.join(dir, 'created-servers.json')), false);
});

test('the app quit after the create call went out: the server is listed by the time the id came back', async () => {
  const account = doAccount();
  const list = memoryList();
  const { flow } = flowWith(account, { created: list });
  await toPlan(flow);
  // The IP poll fails after the provider gave the id: the flow ends, the server is still listed.
  const inner = account.http;
  account.http = async (m, p, b) => {
    if (/^\/droplets\/\d+$/.test(p)) throw new cc.ProviderError('token', 'refused', 401);
    return inner(m, p, b);
  };
  await flow.act('create');
  assert.equal(list.read().length, 1);
});

test('an unsent record older than a day gets a new setup token', async () => {
  const account = doAccount();
  const store = memoryStore();
  store.write({ id: 'ab12cd34ef567890', provider: 'digitalocean', claim: 'tdc1_OLD', at: 1, sent: false });
  const { flow, created } = flowWith(account, { store, now: () => 1 + createFlowMod.CLAIM_MAX_AGE_MS + 1 });
  await toPlan(flow);
  await flow.act('create');
  assert.equal(created.length, 1);
  assert.notEqual(created[0].claim, 'tdc1_OLD');
});

test('a new start drops the token of the visit before', async () => {
  const { flow } = flowWith(doAccount());
  await toPlan(flow);
  assert.equal(flow.hasToken(), true);
  flow.start();
  assert.equal(flow.hasToken(), false);
});

test('onCreated throws: an error on the page, not done; the record and the list keep the server, no rejection', async () => {
  const account = doAccount();
  const store = memoryStore();
  const list = memoryList();
  const { flow, last } = flowWith(account, { store, created: list, onCreated: () => { throw new Error('disk full'); } });
  await toPlan(flow);
  await flow.act('create'); // resolves
  assert.equal(last().step, 'failed');
  assert.match(last().error, /could not open its setup: disk full/);
  assert.equal(store.read().server.id, '100');
  assert.equal(list.read().length, 1);
  assert.equal(flow.hasToken(), false);
});

test('Hostinger: the script with the setup token goes at the first report or after 30 minutes, and the token with it', async () => {
  const calls = [];
  const http = async (method, p, body) => {
    calls.push({ method, path: p, body });
    if (p === '/api/vps/v1/virtual-machines' && method === 'GET') return [{ id: 1, hostname: 'srv1', state: 'initial', plan: 'KVM 2', cpus: 2, memory: 8192, disk: 102400, data_center_id: 9, ipv4: [{ address: '192.0.2.9' }] }];
    if (p === '/api/vps/v1/templates') return [{ id: 7, name: 'Ubuntu 24.04 LTS' }];
    if (p === '/api/vps/v1/post-install-scripts' && method === 'POST') return { id: 3 };
    if (p.endsWith('/setup')) return { id: 1 };
    if (method === 'DELETE') return {};
    throw new Error(`no route ${method} ${p}`);
  };
  const timers = [];
  const list = memoryList();
  const { flow, created } = flowWith({ http }, { created: list, setTimer: (fn, ms) => timers.push({ fn, ms }) });
  flow.start({ provider: 'hostinger' });
  await flow.act('token', q(''), async () => 'hostinger-token-123456');
  await flow.act('create');
  assert.equal(created.length, 1);
  assert.equal(flow.hasToken(), false);
  assert.equal(flow.holdsScriptToken(), true);
  assert.equal(list.read()[0].scriptId, '3');
  assert.equal(timers[0].ms, 30 * 60_000);
  await timers[0].fn(); // no report in 30 minutes
  await new Promise((r) => setImmediate(r));
  assert.ok(calls.some((c) => c.method === 'DELETE' && c.path === '/api/vps/v1/post-install-scripts/3'));
  assert.equal(flow.holdsScriptToken(), false);
  assert.equal(list.read()[0].scriptDropped, true);
});

// The tour drives the flow over IPC (main.cjs create:*): Create is not awaited there, so `creating` must be true in the
// view right after the call; the soon list and an unknown action change nothing (moved here when the separate create page was removed).
test('IPC caller: creating is true at once after Create, Dreamshift Cloud stays coming soon, no token in a view', async () => {
  const { flow, models, last } = setup();
  flow.start({ provider: 'digitalocean' });
  assert.equal(last().step, 'token');
  assert.deepEqual(flow.view().soon.map((s) => s.id), ['taskdesk']);
  assert.ok(!flow.view().providers.some((p) => p.id === 'taskdesk'));
  await flow.act('token', q(''), async () => TOKEN);
  assert.equal(last().step, 'plan');
  const run = flow.act('create');
  assert.equal(flow.view().creating, true);
  assert.equal(flow.creating(), true);
  // A second Create and a new start while it runs change nothing.
  await flow.act('create');
  flow.start({ provider: 'hetzner' });
  assert.equal(flow.view().provider, 'digitalocean');
  await run;
  assert.equal(last().step, 'done');
  assert.equal(await flow.act('nonsense'), undefined);
  assert.ok(!JSON.stringify([...models, flow.view()]).includes('SECRET'));
});

// The wizard's key screen (web/ServerWizard.tsx S3) waits for the view main.cjs's create:token returns (act, then
// view()) or emits: a good key must end at step 'plan', a bad one or a key out of turn with an error, never silence.
test('create:token contract: a good key ends at plan, a bad or out-of-turn key ends with an error', async () => {
  const token = async (flow, t) => {
    await flow.act('token', q(''), async () => t);
    return flow.view();
  };
  const good = setup();
  good.flow.start({ provider: 'digitalocean' });
  const ok = await token(good.flow, TOKEN);
  assert.equal(ok.step, 'plan');
  assert.equal(ok.error, '');
  assert.equal(good.last().step, 'plan', 'emitted too');

  const short = setup();
  short.flow.start({ provider: 'digitalocean' });
  const bad = await token(short.flow, 'x');
  assert.notEqual(bad.step, 'plan');
  assert.ok(bad.error);

  const off = setup();
  off.flow.start();
  assert.equal(off.last().step, 'provider');
  const early = await token(off.flow, TOKEN);
  assert.notEqual(early.step, 'plan');
  assert.match(early.error, /hosting company again/);
  assert.deepEqual(off.tokens, [], 'the key is not used out of turn');
});

test('a retry lookup 4xx keeps the pending record so the next retry finds the server instead of making a second one', async () => {
  const account = doAccount({ drop: 1, hideFor: 99 });
  const baseHttp = account.http;
  let denyLookup = false;
  account.http = async (method, p, body) => {
    if (denyLookup && method === 'GET' && p.startsWith('/droplets?tag_name=')) throw cc.plainError('digitalocean', 403, { id: 'forbidden', message: 'Forbidden' });
    return baseHttp(method, p, body);
  };
  const store = memoryStore();
  const { flow, created, last } = flowWith(account, { store });
  await toPlan(flow);
  // First try creates the droplet, drops the answer, and cannot see it yet: record stays with sent: true.
  await flow.act('create');
  assert.equal(account.droplets.length, 1);
  assert.equal(store.read().sent, true);

  // Retry fails on the lookup with 403 (e.g. token revoked / missing read scope): pending record must not be cleared.
  denyLookup = true;
  await flow.act('create');
  assert.equal(last().step, 'plan');
  assert.equal(store.read()?.sent, true, 'pending record kept after lookup 403');

  // Once the token works again, the next retry finds the existing droplet instead of creating a second one.
  denyLookup = false;
  account.reveal();
  await flow.act('create');
  assert.equal(last().step, 'done');
  assert.equal(account.posts(), 1, 'no second POST /droplets');
  assert.equal(account.droplets.length, 1);
  assert.equal(created.length, 1);
});
