const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const cs = require('./cloudsignin.cjs');
const cp = require('./cloudpage.cjs');
const i18n = require('./i18n.cjs');
const { until } = require('../server/testuntil.ts');

const TOKEN = `tdk_${'A'.repeat(43)}`;
const JOIN = 'taskdesk://join?control=https%3A%2F%2Fexample.com&target=taskdesk-x&key=k1';

test('the gates: only on edge; the cloud address only https, or http on this computer', () => {
  assert.equal(cs.available('edge'), true);
  for (const c of ['stable', 'beta', '', null, undefined, 'trunk']) assert.equal(cs.available(c), false, String(c));
  assert.equal(cs.cloudBase({}), 'https://app.dreamshift.dev');
  assert.equal(cs.cloudBase({ TASKDESK_CLOUD_URL: 'http://127.0.0.1:8787/x' }), 'http://127.0.0.1:8787');
  assert.equal(cs.cloudBase({ TASKDESK_CLOUD_URL: 'https://cloud.example.com' }), 'https://cloud.example.com');
  assert.equal(cs.cloudBase({ TASKDESK_CLOUD_URL: 'http://cloud.example.com' }), 'https://app.dreamshift.dev');
  assert.equal(cs.cloudBase({ TASKDESK_CLOUD_URL: 'not a url' }), 'https://app.dreamshift.dev');
});

test('PKCE: 32 random bytes for state and verifier, the challenge is base64url(SHA-256(verifier))', () => {
  const p = cs.newPending({ now: 5 });
  assert.match(p.state, /^[A-Za-z0-9_-]{43}$/);
  assert.match(p.verifier, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(p.state, p.verifier);
  assert.equal(p.challenge, crypto.createHash('sha256').update(p.verifier).digest('base64url'));
  // RFC 7636 appendix B.
  assert.equal(cs.challengeOf('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  const u = new URL(cs.connectUrl('https://app.dreamshift.dev', p));
  assert.equal(u.pathname, '/desktop/connect');
  assert.equal(u.searchParams.get('state'), p.state);
  assert.equal(u.searchParams.get('code_challenge'), p.challenge);
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(u.searchParams.get('code_verifier'), null, 'the verifier never goes into the browser');
});

test('the link: only for the pending sign-in, within 10 min, with a code; a foreign or replayed link is refused', () => {
  const p = cs.newPending({ now: 1000 });
  const link = (state, code = 'c0de') => `taskdesk://cloud-signin?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`;
  assert.deepEqual(cs.checkLink(link(p.state), p, 2000), { code: 'c0de', state: p.state });
  assert.throws(() => cs.checkLink(link(p.state), null, 2000), /No sign-in is waiting/);
  assert.throws(() => cs.checkLink(link('x'.repeat(43)), p, 2000), /not from the sign-in this app started/);
  assert.throws(() => cs.checkLink(link(p.state), p, 1000 + cs.PENDING_MS + 1), /took too long/);
  assert.throws(() => cs.checkLink(link(p.state, ''), p, 2000), /no code/);
  assert.throws(() => cs.checkLink('taskdesk://join?x', p, 2000), /not a Dreamshift sign-in link/);
  assert.equal(cs.isSignInLink('taskdesk://cloud-signin?code=a&state=b'), true);
  assert.equal(cs.isSignInLink('taskdesk://cloud-signinx?code=a'), false);
});

test('decide: no plan, join, joined elsewhere, problem, and the states to wait in', () => {
  const sub = { plan: 'solo', status: 'active' };
  assert.deepEqual(cs.decide({ subscription: null, server: null, join: null }), { kind: 'noplan' });
  assert.deepEqual(cs.decide({ subscription: sub, server: { state: 'ready', joined: false }, join: { code: JOIN, until: 1 } }), { kind: 'join', code: JOIN });
  assert.deepEqual(cs.decide({ subscription: sub, server: { state: 'ready', joined: true }, join: null }), { kind: 'joined' });
  assert.deepEqual(cs.decide({ subscription: sub, server: { state: 'problem' }, join: null }), { kind: 'problem' });
  assert.deepEqual(cs.decide({ subscription: sub, server: { state: 'installing' }, join: null }), { kind: 'installing' });
  assert.deepEqual(cs.decide({ subscription: sub, server: { state: 'preparing', ordered: true }, join: null }), { kind: 'preparing', ordered: true });
  assert.deepEqual(cs.decide({ subscription: sub, server: null, join: null }), { kind: 'preparing', ordered: false });
  assert.deepEqual(cs.decide({ subscription: sub, server: { state: 'ready' }, join: null }), { kind: 'waiting' });
  // Only an invite link joins.
  assert.deepEqual(cs.decide({ subscription: sub, server: { state: 'ready' }, join: { code: 'https://evil.example' } }), { kind: 'waiting' });
});

test('the token store: sealed with safeStorage, never plain text; without a keyring memory only', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-cloud-'));
  const file = path.join(dir, 'cloud-token.bin');
  const safe = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(`sealed:${Buffer.from(s).toString('hex')}`), decryptString: (b) => Buffer.from(String(b).slice(7), 'hex').toString() };
  const a = cs.tokenStore({ file, safeStorage: safe });
  assert.equal(a.read(), null);
  assert.equal(a.write(TOKEN), true);
  assert.ok(!fs.readFileSync(file, 'utf8').includes(TOKEN), 'not on disk in plain text');
  assert.equal(cs.tokenStore({ file, safeStorage: safe }).read(), TOKEN);
  a.clear();
  assert.equal(fs.existsSync(file), false);
  assert.equal(a.write('not a token'), false);
  const none = cs.tokenStore({ file, safeStorage: { isEncryptionAvailable: () => false } });
  assert.equal(none.write(TOKEN), false);
  assert.equal(none.read(), TOKEN, 'kept in memory');
  assert.equal(fs.existsSync(file), false, 'nothing written');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the token store: never signed in, safeStorage (the Keychain on a Mac) is not touched', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-cloud-'));
  let asked = 0;
  const touch = () => {
    asked += 1;
    return true;
  };
  const s = cs.tokenStore({ file: path.join(dir, 'cloud-token.bin'), safeStorage: { isEncryptionAvailable: touch, decryptString: touch, getSelectedStorageBackend: touch } });
  assert.equal(s.read(), null);
  assert.equal(s.has(), false);
  assert.equal(asked, 0, 'safeStorage asked without a token file');
  fs.rmSync(dir, { recursive: true, force: true });
});

/** A fake Dreamshift Cloud on 127.0.0.1: the token exchange with PKCE, the server view, sign-out. */
async function fakeCloud(views) {
  const codes = new Map();
  const seen = [];
  let revoked = false;
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, auth: req.headers.authorization || '', body });
      const send = (status, obj) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(obj));
      };
      if (req.url === '/api/desktop/token' && req.method === 'POST') {
        const b = JSON.parse(body || '{}');
        const want = codes.get(b.code);
        codes.delete(b.code); // one use, also when wrong
        if (!want || want.state !== b.state || crypto.createHash('sha256').update(String(b.code_verifier)).digest('base64url') !== want.challenge) return send(400, { error: 'the code is not valid (any more)' });
        return send(200, { token: TOKEN });
      }
      if (req.url.startsWith('/api/desktop/')) {
        if (req.headers.authorization !== `Bearer ${TOKEN}` || revoked) return send(401, { error: 'sign in again' });
        if (req.url === '/api/desktop/server') return send(200, views.length > 1 ? views.shift() : views[0]);
        if (req.url === '/api/desktop/signout') {
          revoked = true;
          return send(200, { ok: true });
        }
      }
      send(404, { error: 'not found' });
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  return {
    base,
    seen,
    revoke: () => (revoked = true),
    /** What the sign-in page does: a code bound to the state and challenge of the connect URL, then the app link. */
    approve(connectUrl) {
      const u = new URL(connectUrl);
      const code = crypto.randomBytes(16).toString('hex');
      codes.set(code, { state: u.searchParams.get('state'), challenge: u.searchParams.get('code_challenge') });
      return `taskdesk://cloud-signin?code=${code}&state=${encodeURIComponent(u.searchParams.get('state'))}`;
    },
    close: () => new Promise((r) => srv.close(r)),
  };
}

function harness(cloud, { join = async () => true, active } = {}) {
  const views = [];
  const opened = [];
  const joins = [];
  const timers = [];
  const logs = [];
  const log = console.log;
  console.log = (...a) => logs.push(a.join(' '));
  const flow = cs.cloudFlow({
    base: cloud.base,
    emit: (v) => views.push(v),
    openExternal: (u) => opened.push(u),
    store: cs.tokenStore({ file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'td-cloud-')), 'token.bin'), safeStorage: null }),
    join: async (code) => (joins.push(code), join(code)),
    setTimer: (fn) => (timers.push(fn), timers.length),
    clearTimer: () => {},
    // Cut at 80: never half of an emoji.
    name: `${'n'.repeat(79)}📅tail`,
    ...(active ? { active } : {}),
  });
  return { flow, views, opened, joins, timers, logs, last: () => views[views.length - 1], restore: () => (console.log = log) };
}

test('against a fake cloud: sign in, exchange with the verifier, wait while installing, then join with the invite link', async () => {
  const sub = { plan: 'solo', status: 'active' };
  const cloud = await fakeCloud([
    { subscription: sub, server: { state: 'installing', joined: false }, join: null },
    { subscription: sub, server: { state: 'ready', joined: false }, join: { code: JOIN, until: Date.now() + 60_000 } },
  ]);
  const h = harness(cloud);
  try {
    h.flow.start();
    assert.equal(h.last().step, 'start');
    h.flow.signIn();
    assert.equal(h.last().step, 'browser');
    assert.equal(h.opened.length, 1);
    const link = cloud.approve(h.opened[0]);
    assert.equal(await h.flow.onLink(link), true);
    // The token request carried the verifier for the challenge the browser got, and this computer's name.
    const tokenReq = JSON.parse(cloud.seen.find((r) => r.url === '/api/desktop/token').body);
    assert.equal(cs.challengeOf(tokenReq.code_verifier), new URL(h.opened[0]).searchParams.get('code_challenge'));
    assert.equal(tokenReq.name, 'n'.repeat(79));
    assert.equal(h.last().step, 'installing');
    assert.equal(h.last().signedIn, true);
    assert.equal(h.timers.length, 1, 'asks again in 10 s');
    await h.timers[0]();
    assert.deepEqual(h.joins, [JOIN]);
    assert.equal(h.last().step, 'done');
    // A replay of the same link: nothing waits any more.
    assert.equal(await h.flow.onLink(link), false);
    // Neither the token, the code nor the verifier went to a log or into a view.
    const said = JSON.stringify(h.views) + h.logs.join('\n');
    assert.ok(!said.includes(TOKEN));
    assert.ok(!said.includes(tokenReq.code_verifier));
    assert.ok(!said.includes(new URL(link.replace('taskdesk://cloud-signin', 'https://x/')).searchParams.get('code')));
  } finally {
    h.restore();
    await cloud.close();
  }
});

test('a wrong state or a code without its verifier gets no token', async () => {
  const cloud = await fakeCloud([{ subscription: null, server: null, join: null }]);
  const h = harness(cloud);
  try {
    h.flow.signIn();
    const good = cloud.approve(h.opened[0]);
    const foreign = good.replace(/state=[^&]+/, `state=${'y'.repeat(43)}`);
    assert.equal(await h.flow.onLink(foreign), false);
    assert.equal(h.last().step, 'browser', 'the sign-in still waits for the real link');
    assert.match(h.last().error, /not from the sign-in this app started/);
    assert.equal(cloud.seen.length, 0, 'nothing sent for a foreign link');
    // The exchange itself refuses a verifier that does not match (another app caught the code).
    await assert.rejects(cs.exchange({ base: cloud.base, code: 'nope', state: 's', verifier: 'v'.repeat(43) }), /did not work/);
  } finally {
    h.restore();
    await cloud.close();
  }
});

test('no plan: says so and opens the account page once; a 401 drops the token and offers the sign-in again', async () => {
  const cloud = await fakeCloud([{ subscription: null, server: null, join: null }]);
  const h = harness(cloud);
  try {
    h.flow.signIn();
    await h.flow.onLink(cloud.approve(h.opened[0]));
    assert.equal(h.last().step, 'noplan');
    assert.equal(h.opened[1], `${cloud.base}/`);
    await h.timers[0]();
    assert.equal(h.opened.length, 2, 'the account page opens once');
    cloud.revoke();
    await h.flow.retry();
    assert.equal(h.last().step, 'start');
    assert.equal(h.last().signedIn, false);
    assert.match(h.last().error, /signed out/);
  } finally {
    h.restore();
    await cloud.close();
  }
});

test('sign out ends the token at the cloud and here; the person may cancel the join dialog', async () => {
  const sub = { plan: 'solo', status: 'active' };
  const cloud = await fakeCloud([{ subscription: sub, server: { state: 'ready' }, join: { code: JOIN, until: 1 } }]);
  const h = harness(cloud, { join: async () => false });
  try {
    h.flow.signIn();
    await h.flow.onLink(cloud.approve(h.opened[0]));
    assert.equal(h.last().step, 'ready', 'Cancel in the dialog: the page offers Connect again');
    await h.flow.signOut();
    assert.ok(cloud.seen.some((r) => r.url === '/api/desktop/signout' && r.auth === `Bearer ${TOKEN}`));
    assert.equal(h.last().step, 'start');
    assert.equal(h.last().signedIn, false);
  } finally {
    h.restore();
    await cloud.close();
  }
});

test('the page: every step has words and buttons with keys and tips, in German too', () => {
  const steps = ['start', 'browser', 'checking', 'preparing', 'installing', 'waiting', 'noplan', 'problem', 'joined', 'join', 'ready', 'done'];
  for (const step of steps) {
    const s = cp.pageState({ step, signedIn: true });
    assert.ok(s.title, step);
    for (const b of s.buttons) {
      assert.ok(b.key && b.tip && b.tip.includes(`(${b.key})`), `${step}.${b.id} names its key in the tip`);
      assert.ok(cp.ACTIONS.includes(b.id), b.id);
    }
    i18n.setLang('de');
    try {
      const de = cp.pageState({ step, signedIn: true });
      assert.notEqual(de.title, s.title, `${step} has German`);
    } finally {
      i18n.setLang('en');
    }
  }
  assert.equal(cp.actionOf('taskdesk-cloud://signin'), 'signin');
  assert.equal(cp.actionOf('taskdesk-cloud://rm-rf'), null);
  const html = decodeURIComponent(cp.cloudPage(cp.pageState({ step: 'start' })).split(',')[1]);
  assert.match(html, /Sign in to Dreamshift/);
});

test('every error text of the flow has German', () => {
  const src = fs.readFileSync(path.join(__dirname, 'cloudsignin.cjs'), 'utf8');
  const texts = [...src.matchAll(/new CloudError\('\w+', (?:[^,]*\? )?'([^']+)'(?: : '([^']+)')?/g)].flatMap((m) => [m[1], m[2]]).filter(Boolean);
  assert.ok(texts.length >= 8, `found ${texts.length}`);
  for (const t of texts) assert.ok(t in i18n.DE, `no German: ${t}`);
});

test('the gates in the app: the start page shows the entry only with `cloud`, main.cjs sets it only on edge', () => {
  const connect = require('./connect.cjs');
  const state = connect.pageState({ url: 'https://example.com', reason: { kind: 'noservice' }, mac: false });
  const html = decodeURIComponent(connect.offlinePage(state).split(',')[1]);
  assert.match(html, /\$\('cl'\)\.hidden = !\(s\.ask && s\.cloud\)/);
  assert.match(html, /s\.ask && s\.cloud && e\.key === 'c'/);
  assert.match(html, /taskdesk-cloud:\/\/open/);
  const main = fs.readFileSync(path.join(__dirname, 'main.cjs'), 'utf8');
  assert.match(main, /const cloudOn = \(\) => cloudSignIn\.available\(ownChannel\.now\(\)\)/);
  assert.match(main, /cloud: cloudOn\(\)/);
  assert.match(main, /function openCloud\(\) \{\n  if \(!win \|\| !cloudOn\(\)\) return;/);
  assert.match(main, /function cloudAction\(action\) \{\n  if \(!cloudOn\(\)\) return;/);
  assert.match(main, /function dreamshiftCloudItems\(\) \{\n  if \(!cloudOn\(\)\) return \[\];/);
  assert.match(main, /ipcMain\.handle\('cloud:available', \(e\) => \(fromWizard\(e\) \? cloudOn\(\) : false\)\)/);
});

test('polling stops with the page: no timer while it is not shown, and pause keeps a waiting sign-in', async () => {
  const sub = { plan: 'solo', status: 'active' };
  const cloud = await fakeCloud([{ subscription: sub, server: { state: 'installing' }, join: null }]);
  let shown = true;
  const h = harness(cloud, { active: () => shown });
  try {
    h.flow.signIn();
    const link = cloud.approve(h.opened[0]);
    // The window closed while the browser was open: the sign-in still waits, and its link goes on.
    h.flow.pause();
    assert.equal(h.flow.waiting(), true);
    await h.flow.onLink(link);
    assert.equal(h.last().step, 'installing');
    assert.equal(h.timers.length, 1);
    // The page went away (window closed, or the wizard / Add Server took it): the next check sets no timer.
    shown = false;
    await h.timers[0]();
    assert.equal(h.timers.length, 1, 'no polling without the page');
    // pause() also makes an answer that was on its way change nothing.
    shown = true;
    const before = h.views.length;
    const running = h.flow.retry();
    h.flow.pause();
    await running;
    assert.equal(h.timers.length, 1);
    assert.ok(h.views.length <= before + 1, 'no step after the pause');
  } finally {
    h.restore();
    await cloud.close();
  }
});

test('a stray or wrong link does not cancel a sign-in that waits; only an expired one ends it', async () => {
  const cloud = await fakeCloud([{ subscription: null, server: null, join: null }]);
  const h = harness(cloud);
  try {
    h.flow.signIn();
    const good = cloud.approve(h.opened[0]);
    assert.equal(await h.flow.onLink('taskdesk://cloud-signin?code=x&state=' + 'z'.repeat(43)), false);
    assert.equal(await h.flow.onLink('taskdesk://cloud-signin'), false);
    assert.equal(h.flow.waiting(), true, 'still waiting');
    assert.equal(h.last().step, 'browser', 'the page stays on the browser step');
    assert.match(h.last().error, /not from the sign-in this app started/);
    // The real link still works.
    assert.equal(await h.flow.onLink(good), true);
    assert.equal(h.last().step, 'noplan');
  } finally {
    h.restore();
    await cloud.close();
  }
  // Expired: the sign-in ends and the page goes back to Sign in.
  let t = 1000;
  const flow = cs.cloudFlow({ base: 'http://127.0.0.1:9', emit: () => {}, openExternal: () => {}, store: cs.tokenStore({ file: '/nonexistent/x', safeStorage: null }), join: async () => true, now: () => t, setTimer: () => 0, clearTimer: () => {} });
  flow.signIn();
  t += cs.PENDING_MS + 1;
  assert.equal(await flow.onLink('taskdesk://cloud-signin?code=x&state=y'), false);
  assert.equal(flow.waiting(), false);
  assert.equal(flow.view().step, 'start');
});

test('while the join dialog is open, no second check and no second dialog', async () => {
  const sub = { plan: 'solo', status: 'active' };
  const cloud = await fakeCloud([{ subscription: sub, server: { state: 'ready' }, join: { code: JOIN, until: 1 } }]);
  let answer;
  const h = harness(cloud, { join: () => new Promise((r) => (answer = r)) });
  try {
    h.flow.signIn();
    const signing = h.flow.onLink(cloud.approve(h.opened[0]));
    await until('the join dialog opens', () => answer);
    assert.equal(h.last().step, 'join');
    const polls = cloud.seen.filter((r) => r.url === '/api/desktop/server').length;
    // File › Dreamshift Cloud again, and the page's Retry: nothing new.
    h.flow.start();
    await h.flow.retry();
    assert.equal(h.joins.length, 1, 'one dialog');
    assert.equal(cloud.seen.filter((r) => r.url === '/api/desktop/server').length, polls, 'no new check');
    assert.equal(h.last().step, 'join');
    answer(true);
    await signing;
    assert.equal(h.last().step, 'done');
  } finally {
    h.restore();
    await cloud.close();
  }
});
