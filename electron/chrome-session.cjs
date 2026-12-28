// Copies the claude.ai sign-in from a Google Chrome profile into the artifact preview session.
// Only cookies of claude.ai and its subdomains are read. Their values never leave the main process:
// they go from Chrome's cookie database straight into the Electron session. Nothing is written to disk
// except a short-lived copy of the (encrypted) database, which is deleted at once.
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

const CHROME_DIR = path.join(os.homedir(), 'Library', 'Application Support', 'Google', 'Chrome');
const PROFILE_RE = /^(Default|Profile \d+)$/;
// claude.ai itself and its subdomains, never a look-alike such as "notclaude.ai".
// Only first-party cookies: a cookie set while claude.ai was embedded on another site must not replace the sign-in.
const HOST_SQL = "(host_key = 'claude.ai' OR host_key = '.claude.ai' OR host_key LIKE '%.claude.ai') AND top_frame_site_key = ''";
const HOST_OK = /^\.?((?:[\w-]+\.)*claude\.ai)$/;
const CHROME_EPOCH_OFFSET = 11644473600; // seconds from 1601-01-01 to 1970-01-01

function run(cmd, args) {
  return new Promise((resolve, reject) =>
    execFile(cmd, args, { maxBuffer: 8 * 1024 * 1024 }, (err, out) => (err ? reject(err) : resolve(out))),
  );
}

// Chrome holds a lock on the live database; read a private copy and delete it afterwards.
async function query(profileDir, sql) {
  const src = path.join(CHROME_DIR, profileDir, 'Cookies');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dreamshift-ck-'));
  fs.chmodSync(tmp, 0o700);
  try {
    const db = path.join(tmp, 'Cookies');
    fs.copyFileSync(src, db);
    for (const ext of ['-wal', '-journal']) if (fs.existsSync(src + ext)) fs.copyFileSync(src + ext, db + ext);
    const out = await run('/usr/bin/sqlite3', ['-readonly', '-json', db, sql]);
    return out.trim() ? JSON.parse(out) : [];
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function profileNames() {
  try {
    const state = JSON.parse(fs.readFileSync(path.join(CHROME_DIR, 'Local State'), 'utf8'));
    const cache = state.profile?.info_cache || {};
    return { names: Object.fromEntries(Object.entries(cache).map(([k, v]) => [k, v.name || k])), lastUsed: state.profile?.last_used };
  } catch {
    return { names: {}, lastUsed: undefined };
  }
}

// Chrome profiles that hold a claude.ai sign-in (a sessionKey cookie). No cookie values are read here.
async function listProfiles() {
  const { names, lastUsed } = profileNames();
  let dirs = [];
  try {
    dirs = fs.readdirSync(CHROME_DIR).filter((d) => PROFILE_RE.test(d) && fs.existsSync(path.join(CHROME_DIR, d, 'Cookies')));
  } catch {
    return [];
  }
  const found = await Promise.all(
    dirs.map(async (dir) => {
      try {
        const rows = await query(dir, `SELECT max(last_access_utc) AS last FROM cookies WHERE ${HOST_SQL} AND name = 'sessionKey'`);
        const last = Number(rows[0]?.last || 0);
        return last ? { dir, name: names[dir] || dir, last, lastUsed: dir === lastUsed } : null;
      } catch {
        return null; // An unreadable profile is skipped.
      }
    }),
  );
  const out = found.filter(Boolean);
  // Chrome's last used profile first, then the most recently used claude.ai sign-in.
  out.sort((a, b) => Number(b.lastUsed) - Number(a.lastUsed) || b.last - a.last);
  return out.map(({ dir, name, lastUsed: used }) => ({ dir, name, lastUsed: used }));
}

// Chrome's cookie key, from the login Keychain. macOS asks for each new app session; click "Allow", never
// "Always Allow": that would give /usr/bin/security, and so every local process, silent access to all Chrome cookies.
// The derived key stays in memory only, for the life of the app.
let cachedKey = null;
async function chromeKey() {
  if (cachedKey) return cachedKey;
  let pass = '';
  try {
    pass = (await run('/usr/bin/security', ['find-generic-password', '-w', '-s', 'Chrome Safe Storage', '-a', 'Chrome'])).replace(/\n$/, '');
  } catch {
    throw new Error('Keychain access to “Chrome Safe Storage” was not allowed.');
  }
  if (!pass) throw new Error('Chrome Safe Storage key is empty');
  cachedKey = crypto.pbkdf2Sync(pass, 'saltysalt', 1003, 16, 'sha1');
  return cachedKey;
}

function decrypt(hex, key, dbVersion, hostKey) {
  const buf = Buffer.from(hex, 'hex');
  if (buf.length < 3) return '';
  const prefix = buf.subarray(0, 3).toString('latin1');
  if (prefix !== 'v10' && prefix !== 'v11') throw new Error('unknown cookie encryption');
  const decipher = crypto.createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '));
  let plain = Buffer.concat([decipher.update(buf.subarray(3)), decipher.final()]);
  // Since database version 24 the value starts with SHA-256(host_key).
  if (dbVersion >= 24) {
    const digest = crypto.createHash('sha256').update(hostKey).digest();
    if (plain.length >= 32 && plain.subarray(0, 32).equals(digest)) plain = plain.subarray(32);
    else throw new Error('cookie integrity check failed');
  }
  return plain.toString('utf8');
}

const SAME_SITE = { '-1': 'unspecified', 0: 'no_restriction', 1: 'lax', 2: 'strict' };

// Replaces the claude.ai cookies in `ses` with the ones from Chrome profile `dir`. Returns the number copied.
async function importInto(ses, dir) {
  if (!PROFILE_RE.test(dir)) throw new Error('invalid Chrome profile');
  const profiles = await listProfiles();
  if (!profiles.some((p) => p.dir === dir)) throw new Error('This Chrome profile has no claude.ai sign-in');
  const meta = await query(dir, "SELECT value FROM meta WHERE key = 'version'");
  const dbVersion = Number(meta[0]?.value || 0);
  const rows = await query(
    dir,
    `SELECT host_key, name, path, is_secure, is_httponly, has_expires, expires_utc, samesite, value, hex(encrypted_value) AS enc FROM cookies WHERE ${HOST_SQL} ORDER BY source_scheme ASC`,
  );
  const key = rows.some((r) => !r.value && r.enc) ? await chromeKey() : null;
  const now = Date.now() / 1000;
  const cookies = [];
  for (const r of rows) {
    if (!HOST_OK.test(r.host_key)) continue;
    let value = r.value;
    if (!value && r.enc) {
      try {
        value = decrypt(r.enc, key, dbVersion, r.host_key);
      } catch {
        if (r.name === 'sessionKey') throw new Error('The claude.ai sign-in of this Chrome profile could not be read.');
        continue; // Another unreadable cookie is skipped.
      }
    }
    const expires = r.has_expires ? Number(r.expires_utc) / 1e6 - CHROME_EPOCH_OFFSET : undefined;
    if (expires !== undefined && expires <= now) continue;
    const host = r.host_key.replace(/^\./, '');
    const c = {
      url: `https://${host}${r.path || '/'}`,
      name: r.name,
      value,
      path: r.path || '/',
      secure: !!r.is_secure,
      httpOnly: !!r.is_httponly,
      sameSite: SAME_SITE[String(r.samesite)] || 'unspecified',
    };
    if (r.host_key.startsWith('.')) c.domain = r.host_key;
    if (expires !== undefined) c.expirationDate = expires;
    cookies.push(c);
  }
  if (!cookies.some((c) => c.name === 'sessionKey')) throw new Error('No valid claude.ai sign-in in this Chrome profile');

  // Sign out of the old account first, so two sign-ins never mix: its cookies and its claude.ai site data.
  for (const c of await ses.cookies.get({})) {
    const d = (c.domain || '').replace(/^\./, '');
    if (d === 'claude.ai' || d.endsWith('.claude.ai')) {
      await ses.cookies.remove(`https://${d}${c.path || '/'}`, c.name).catch(() => {});
    }
  }
  await ses
    .clearStorageData({ origin: 'https://claude.ai', storages: ['localstorage', 'indexdb', 'cachestorage', 'serviceworkers', 'websql', 'filesystem'] })
    .catch(() => {});
  let n = 0;
  for (const c of cookies) {
    try {
      await ses.cookies.set(c);
      n++;
    } catch {
      // A cookie Electron refuses (for example a bad prefix) is skipped; the sign-in needs only sessionKey.
    }
  }
  await ses.cookies.flushStore();
  const ok = await ses.cookies.get({ name: 'sessionKey' });
  if (!ok.some((c) => /(^|\.)claude\.ai$/.test(c.domain || ''))) throw new Error('The claude.ai sign-in could not be set in the local browser.');
  return n;
}

module.exports = { listProfiles, importInto };
