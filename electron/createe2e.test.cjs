// "Create my server" end to end against a local fake Hetzner API: the real HTTP client (cloudcreate.cjs makeHttp), the
// real flow (createflow.cjs), a real setup token and user data (setupclaim.cjs). Only the provider's address is
// rewritten to a server on this computer, so nothing is bought. Checks what goes over the wire: the token only in the
// Authorization header, the setup token inside the user data, the Ubuntu image and the region nearest the time zone.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const cc = require('./cloudcreate.cjs');
const claim = require('./setupclaim.cjs');
const { createFlow } = require('./createflow.cjs');

// Made at run time, so the secret scan does not take a made-up token for a real one.
const TOKEN = ['hz', 'fake', 'x'.repeat(40), 'SECRET'].join('');

const price = (location, gross) => ({ location, price_monthly: { net: String(gross / 1.19), gross: String(gross) } });
const LOCATIONS = [
  { name: 'fsn1', city: 'Falkenstein', country: 'DE', description: 'Falkenstein DC Park 1' },
  { name: 'hel1', city: 'Helsinki', country: 'FI', description: 'Helsinki DC Park 1' },
  { name: 'ash', city: 'Ashburn, VA', country: 'US', description: 'Ashburn, VA' },
];
const TYPES = [
  { name: 'cx23', cores: 2, memory: 4, disk: 40, architecture: 'x86', cpu_type: 'shared', locations: [{ name: 'fsn1' }, { name: 'hel1' }], prices: [price('fsn1', 4.75), price('hel1', 4.75)] },
  { name: 'cx33', cores: 4, memory: 8, disk: 80, architecture: 'x86', cpu_type: 'shared', locations: [{ name: 'fsn1' }, { name: 'hel1' }], prices: [price('fsn1', 7.73), price('hel1', 7.73)] },
  { name: 'cpx41', cores: 8, memory: 16, disk: 240, architecture: 'x86', cpu_type: 'shared', locations: [{ name: 'fsn1' }, { name: 'ash' }], prices: [price('fsn1', 30.46), price('ash', 34.9)] },
  { name: 'cax21', cores: 4, memory: 8, disk: 80, architecture: 'arm', cpu_type: 'shared', locations: [{ name: 'fsn1' }], prices: [price('fsn1', 7.73)] },
  { name: 'ccx13', cores: 2, memory: 8, disk: 80, architecture: 'x86', cpu_type: 'dedicated', locations: [{ name: 'fsn1' }], prices: [price('fsn1', 14.27)] },
];

/** A small Hetzner Cloud API: paged lists, POST /servers (one name already taken), GET /servers/<id>. */
function fakeHetzner() {
  const seen = [];
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      const body = raw ? JSON.parse(raw) : null;
      seen.push({ method: req.method, path: url.pathname, auth: req.headers.authorization, body });
      const send = (status, json) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(json));
      };
      if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { error: { code: 'unauthorized', message: 'unable to authenticate' } });
      const page = (key, list) => send(200, { [key]: list, meta: { pagination: { page: 1, per_page: 50, next_page: null } } });
      if (req.method === 'GET' && url.pathname === '/v1/locations') return page('locations', LOCATIONS);
      if (req.method === 'GET' && url.pathname === '/v1/server_types') return page('server_types', TYPES);
      if (req.method === 'POST' && url.pathname === '/v1/servers') {
        if (body.name === 'dreamshift') return send(409, { error: { code: 'uniqueness_error', message: 'server name is already used' } });
        return send(201, { server: { id: 4711, name: body.name, status: 'initializing', public_net: { ipv4: null } } });
      }
      if (req.method === 'GET' && url.pathname === '/v1/servers/4711') return send(200, { server: { id: 4711, status: 'running', public_net: { ipv4: { ip: '203.0.113.9' } } } });
      send(404, { error: { code: 'not_found', message: 'not found' } });
    });
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ srv, seen, base: `http://127.0.0.1:${srv.address().port}/v1` })));
}

function flowOn(base) {
  const models = [];
  const created = [];
  // The real fetch, only pointed at the fake instead of api.hetzner.cloud.
  const fetchImpl = (url, init) => fetch(String(url).replace(cc.PROVIDERS.hetzner.api, base), init);
  const flow = createFlow({
    emit: (m) => models.push(structuredClone(m)),
    makeToken: () => claim.makeToken(),
    userData: (c, kind) => claim.userData(c, kind, 'beta'), // a beta app (main.cjs passes ownChannel's channel)
    publicKeys: () => [],
    tz: 'Europe/Berlin',
    fetchImpl,
    onCreated: (r) => created.push(r),
    wait: async () => {},
  });
  return { flow, models, created, last: () => models.at(-1) };
}

test('Hetzner end to end over HTTP: catalog, prices, create with the setup token in the user data', async (t) => {
  const { srv, seen, base } = await fakeHetzner();
  t.after(() => srv.close());
  const { flow, models, created, last } = flowOn(base);
  flow.start({ provider: 'hetzner' });
  assert.equal(last().step, 'token');
  await flow.act('token', new URLSearchParams(), async () => ` ${TOKEN}\n`);
  const plan = last();
  assert.equal(plan.step, 'plan', plan.error);
  // Only shared x86 types; the region nearest Europe/Berlin; 4 vCPU / 8 GB recommended at its gross euro price.
  assert.deepEqual(plan.regions.map((r) => r.id), ['fsn1', 'hel1', 'ash']);
  assert.equal(plan.region, 'fsn1');
  assert.equal(plan.tier, 'rec');
  assert.equal(plan.size, 'cx33');
  assert.match(plan.price, /7\.73/);
  assert.deepEqual(
    plan.tiers.map((x) => [x.id, x.size, x.available]),
    [
      ['small', 'cx23', true],
      ['rec', 'cx33', true],
      ['team', 'cpx41', true],
    ],
  );
  await flow.act('create');
  assert.equal(created.length, 1, JSON.stringify(last()));
  const made = created[0];
  // "taskdesk" was taken: the next name; the IP came from polling the server.
  assert.deepEqual({ provider: made.server.provider, id: made.server.id, name: made.server.name, ip: made.server.ip }, { provider: 'hetzner', id: '4711', name: 'dreamshift-2', ip: '203.0.113.9' });
  const posts = seen.filter((s) => s.method === 'POST' && s.path === '/v1/servers');
  assert.equal(posts.length, 2);
  const sent = posts[1].body;
  assert.equal(sent.image, 'ubuntu-24.04');
  assert.equal(sent.location, 'fsn1');
  assert.equal(sent.server_type, 'cx33');
  assert.equal(sent.ssh_keys, undefined); // no key on this computer: none sent
  assert.ok(claim.parseToken(made.claim));
  assert.ok(sent.user_data.startsWith('#cloud-config'));
  assert.ok(sent.user_data.includes(`TASKDESK_CLAIM=${made.claim}`));
  assert.ok(sent.user_data.includes('\n      TASKDESK_UPDATE_CHANNEL=beta\n')); // the server follows the app's channel (#1104)
  // The provider token: in every request's header, in no body, in no model the page got; gone after the creation.
  assert.ok(seen.every((s) => s.auth === `Bearer ${TOKEN}`));
  assert.ok(!JSON.stringify(seen.map((s) => s.body)).includes('SECRET'));
  assert.ok(!JSON.stringify(models).includes('SECRET'));
  assert.equal(flow.hasToken(), false);
  assert.equal(last().step, 'done');
});

test('Hetzner end to end: a refused token comes back in plain words and is dropped', async (t) => {
  const { srv, base } = await fakeHetzner();
  t.after(() => srv.close());
  const { flow, models, last } = flowOn(base);
  flow.start({ provider: 'hetzner' });
  await flow.act('token', new URLSearchParams(), async () => `${TOKEN}wrong`);
  assert.equal(last().step, 'token');
  assert.match(last().error, /token/i);
  assert.ok(!last().error.includes('SECRET'));
  assert.ok(!JSON.stringify(models).includes('SECRET'));
  assert.equal(flow.hasToken(), false);
});
