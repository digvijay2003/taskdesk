// The phone apps' hidden web view for "Create my server" (TAS-291, docs/phone-setup.md): a small CommonJS require for
// electron/phonesetup.cjs and the desktop app's files it uses (cloudcreate, createflow, createdlist, setupwatch,
// setupclaim), with the little of Node they touch (Buffer for base64 and hex, crypto.randomBytes, process.env), and the
// bridge to the app. The app puts the files' text into `DreamshiftPhone.files` before this runs (iOS: a user script,
// Android: an asset page), then calls `DreamshiftPhone.receive(msg)`; this page posts its messages back with `post`.
// `TaskdeskPhone` is the same object under its old name: the phone apps still call `TaskdeskPhone.receive`.
//
// From the app: {type: 'start', saved, tz, channel, raw} | {type: 'act', action, params, token?} | {type: 'reply', id,
// status, body, error?} | {type: 'setupStart'} | {type: 'forget', joined} | {type: 'stop'}.
// To the app: {type: 'request', id, url, method, headers, body} | the messages of phonesetup.cjs (model, watch, join,
// end, persist, texts) | {type: 'state', state} | {type: 'ready'} | {type: 'error', message}.
// The provider token comes in only with an `act` of action `token` and lives in phonesetup.cjs's memory only.
// Tested in phonesetup.test.cjs (runs this file in a vm with the real files).
(function (root) {
  'use strict';
  const old = root.TaskdeskPhone;
  const T = root.DreamshiftPhone || old || {};
  T.files = T.files || {};
  if (old && old !== T && old.files) for (const k of Object.keys(old.files)) if (!(k in T.files)) T.files[k] = old.files[k];
  if (old && old !== T && typeof old.post === 'function' && typeof T.post !== 'function') T.post = old.post;
  root.DreamshiftPhone = T;
  // Old name kept (the iPhone and Android apps call TaskdeskPhone.receive; electron/phonesetup.test.cjs).
  // COMPAT-UNTIL 2027-07-01: the old bridge name TaskdeskPhone
  root.TaskdeskPhone = T;

  // ---------- the little of Node the files use ----------
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function utf8(s) {
    return new TextEncoder().encode(String(s));
  }
  function toB64(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
      out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? B64[n & 63] : '=');
    }
    return out;
  }
  function fromB64(s) {
    const clean = String(s).replace(/[^A-Za-z0-9+/]/g, '');
    const out = [];
    for (let i = 0; i < clean.length; i += 4) {
      const n = (B64.indexOf(clean[i]) << 18) | (B64.indexOf(clean[i + 1]) << 12) | ((B64.indexOf(clean[i + 2]) & 63) << 6) | (B64.indexOf(clean[i + 3]) & 63);
      out.push((n >> 16) & 255);
      if (clean[i + 2] !== undefined) out.push((n >> 8) & 255);
      if (clean[i + 3] !== undefined) out.push(n & 255);
    }
    return new Uint8Array(out);
  }
  function wrap(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    b.toString = (enc) => {
      if (enc === 'hex') return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
      if (enc === 'base64') return toB64(b);
      if (enc === 'base64url') return toB64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      return new TextDecoder().decode(b);
    };
    return b;
  }
  const Buffer = {
    from(v, enc) {
      if (typeof v !== 'string') return wrap(new Uint8Array(v));
      if (enc === 'base64') return wrap(fromB64(v));
      if (enc === 'base64url') return wrap(fromB64(v.replace(/-/g, '+').replace(/_/g, '/')));
      if (enc === 'hex') return wrap(new Uint8Array((v.match(/../g) || []).map((h) => parseInt(h, 16))));
      return wrap(utf8(v));
    },
    isBuffer: (v) => v instanceof Uint8Array,
  };
  const nodeCrypto = {
    randomBytes: (n) => wrap(root.crypto.getRandomValues(new Uint8Array(n))),
    // Only for an SSH key's fingerprint, and a phone sends none (phonesetup.cjs publicKeys: []).
    createHash: () => {
      throw new Error('No SSH keys on the phone.');
    },
  };
  const shims = {
    'node:crypto': nodeCrypto,
    // createflow.cjs's fileStore and createdlist.cjs's file list: the phone passes its own stores, never these.
    'node:fs': {},
    'node:path': { join: (...a) => a.join('/'), dirname: (p) => String(p).replace(/\/[^/]*$/, '') },
    // setupwatch.cjs's STUN check: a web view has no UDP (phonesetup.cjs passes its own `stun`).
    'node:dgram': {},
  };

  const cache = {};
  function req(name) {
    if (shims[name]) return shims[name];
    const file = String(name).replace(/^\.\//, '');
    if (cache[file]) return cache[file].exports;
    const src = T.files[file];
    if (typeof src !== 'string') throw new Error(`Missing ${file}`);
    const module = { exports: {} };
    cache[file] = module;
    const process = { env: {}, pid: 0, platform: 'phone' };
    // eslint-disable-next-line no-new-func
    new Function('module', 'exports', 'require', 'Buffer', 'process', src)(module, module.exports, req, Buffer, process);
    return module.exports;
  }
  T.require = req;
  T.node = { Buffer, crypto: nodeCrypto }; // tests

  // ---------- the bridge to the app ----------
  function post(msg) {
    const text = JSON.stringify(msg);
    if (root.webkit && root.webkit.messageHandlers && root.webkit.messageHandlers.taskdesk) root.webkit.messageHandlers.taskdesk.postMessage(text);
    else if (root.TaskdeskAndroid && root.TaskdeskAndroid.post) root.TaskdeskAndroid.post(text);
    else if (typeof T.post === 'function') T.post(text);
  }
  let next = 1;
  const waiting = new Map();
  function request(r) {
    const id = next++;
    return new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      post({ type: 'request', id, url: r.url, method: r.method, headers: r.headers, body: r.body });
    });
  }

  let setup = null;
  T.receive = function (raw) {
    let msg;
    try {
      msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return;
    }
    try {
      if (msg.type === 'reply') {
        const w = waiting.get(msg.id);
        if (!w) return;
        waiting.delete(msg.id);
        if (msg.error) w.reject(new Error(String(msg.error)));
        else w.resolve({ status: Number(msg.status) || 0, body: typeof msg.body === 'string' ? msg.body : '' });
        return;
      }
      if (msg.type === 'start') {
        if (setup) setup.stop();
        const { phoneSetup } = req('phonesetup.cjs');
        setup = phoneSetup({ request, emit: post, saved: msg.saved || {}, tz: msg.tz || 'UTC', channel: msg.channel || '' });
        setup.start(msg.raw || {});
        return post({ type: 'state', state: setup.state() });
      }
      if (!setup) return;
      if (msg.type === 'act') {
        Promise.resolve(setup.act(String(msg.action), msg.params || {}, msg.action === 'token' ? String(msg.token || '') : ''))
          .then((r) => post({ type: 'state', state: setup.state(), ...(r === 'leave' ? { leave: true } : {}) }))
          .catch((e) => post({ type: 'error', message: String((e && e.message) || e) }));
        return;
      }
      if (msg.type === 'setupStart') {
        Promise.resolve(setup.setupStart())
          .then(() => post({ type: 'state', state: setup.state() }))
          .catch((e) => post({ type: 'error', message: String((e && e.message) || e) }));
        return;
      }
      if (msg.type === 'forget') {
        setup.forget({ joined: !!msg.joined });
        return post({ type: 'state', state: setup.state() });
      }
      if (msg.type === 'stop') {
        setup.stop();
        setup = null;
      }
    } catch (e) {
      post({ type: 'error', message: String((e && e.message) || e) });
    }
  };
  post({ type: 'ready' });
})(typeof window !== 'undefined' ? window : globalThis);
