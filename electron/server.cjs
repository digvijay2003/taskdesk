// Which Taskdesk service the Mac app opens. The environment wins for development; the saved address survives updates.
const fs = require('node:fs');
const path = require('node:path');
const servers = require('./servers.cjs');

const DEFAULT_URL = 'http://127.0.0.1:5270';

function normalize(value) {
  const url = new URL(String(value || '').trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('The Taskdesk server must be an http(s) address without a path, credentials, query or fragment.');
  }
  return url.origin;
}

function read(file) {
  try {
    return normalize(JSON.parse(fs.readFileSync(file, 'utf8')).url);
  } catch {
    return null;
  }
}

function readJson(file) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    return j && typeof j === 'object' ? j : {};
  } catch {
    return {};
  }
}

function writeJson(file, json) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(json, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/** Save a server as the current one; it joins the saved servers (servers.cjs) or updates its entry there. */
function write(file, value) {
  const url = normalize(value);
  writeJson(file, servers.withCurrent(readJson(file), { url }));
  return url;
}

/**
 * The server is on the Taskdesk network (docs/mesh.md): {control, target, port} from server.json, else null. The app
 * then shows the helper's proxy at http://127.0.0.1:<port> (electron/mesh.cjs).
 */
function readMesh(file) {
  try {
    const m = JSON.parse(fs.readFileSync(file, 'utf8')).mesh;
    const port = Number(m?.port);
    if (!m || !/^https?:\/\/[^/]+$/.test(m.control) || !/^[a-z0-9.-]+:\d+$/i.test(m.target) || !Number.isInteger(port) || port < 1024 || port > 65535) return null;
    // chromePort: the loopback port of the app's relay for the Chrome extension (chromerelay.cjs), kept per server.
    const chrome = Number(m.chromePort);
    return { control: m.control, target: m.target, port, ...(Number.isInteger(chrome) && chrome >= 1024 && chrome <= 65535 ? { chromePort: chrome } : {}) };
  } catch {
    return null;
  }
}

/**
 * Save a server on the Taskdesk network: the address is its proxy on this computer, the mesh entry says which. `cloud`:
 * where this app created it (Create my server: {provider, id, name, ip, consoleUrl}, never a token); without it, the
 * saved one stays while the server is the same.
 */
function writeMesh(file, { control, target, port, cloud, chromePort }) {
  const url = `http://127.0.0.1:${port}`;
  let keep = cloud && cleanCloud(cloud);
  // The Chrome relay's port stays with the same server (the extension keeps its address) unless a new one is given.
  let chrome = Number.isInteger(chromePort) && chromePort >= 1024 && chromePort <= 65535 ? chromePort : null;
  const was = readJson(file);
  // The same server: the current one, or its saved entry (a server switched back to keeps its relay port and cloud).
  const id = servers.idOf({ url, mesh: { control } });
  const sameNet = (e) => e?.mesh?.control === control && e?.mesh?.target === target;
  const same = sameNet(was) ? was : servers.listOf(was).find((e) => e.id === id && sameNet(e));
  if (same) {
    if (cloud === undefined) keep = cleanCloud(same.cloud);
    const old = Number(same.mesh.chromePort);
    if (chrome === null && Number.isInteger(old) && old >= 1024 && old <= 65535) chrome = old;
  }
  const json = servers.withCurrent(was, { url, mesh: { control, target, port, ...(chrome ? { chromePort: chrome } : {}) } });
  // withCurrent merges into the saved entry: a cloud that is no longer this server's goes from both places.
  const drop = ({ cloud: _c, ...rest }) => rest;
  const out = keep ? { ...json, cloud: keep } : drop(json);
  out.servers = json.servers.map((e) => (e.id !== id ? e : keep ? { ...e, cloud: keep } : drop(e)));
  writeJson(file, out);
  return url;
}

/** Only the fields "Delete this server" needs, each a short plain string. */
function cleanCloud(c) {
  if (!c || typeof c !== 'object' || !/^[a-z]+$/.test(String(c.provider || '')) || !/^[A-Za-z0-9-]{1,64}$/.test(String(c.id || ''))) return null;
  const s = (v) => String(v || '').slice(0, 128);
  return { provider: c.provider, id: String(c.id), name: s(c.name), ip: s(c.ip) };
}

/** The server this app created, from server.json (Create my server), or null. */
function readCloud(file) {
  try {
    return cleanCloud(JSON.parse(fs.readFileSync(file, 'utf8')).cloud);
  } catch {
    return null;
  }
}

function resolve({ env = process.env, file } = {}) {
  return env.TASKDESK_URL ? normalize(env.TASKDESK_URL) : (file && read(file)) || DEFAULT_URL;
}

/**
 * The Mac's own Taskdesk (the local service) as the private side, while the app shows a Taskdesk server: its address,
 * or null when the app already shows the local service (then there is no separate private side).
 */
function privateUrl(mainUrl, mesh = false) {
  // A server on the Taskdesk network shows at 127.0.0.1 too (its proxy), but it is a server.
  if (mesh) return DEFAULT_URL;
  try {
    const host = new URL(mainUrl).hostname;
    if (host === '127.0.0.1' || host === 'localhost' || host === '[::1]') return null;
  } catch {
    return null;
  }
  return DEFAULT_URL;
}

/**
 * The Mac folder for a private task started from the server's New task: the server's folder is not on the Mac, so the
 * same path below ~/Source here (…/Source/acme/app → ~/Source/acme/app), when it exists; else "auto".
 */
function privateCwd(cwd, home, exists) {
  if (!cwd || cwd === 'auto') return 'auto';
  if (cwd.startsWith(home + '/') && exists(cwd)) return cwd;
  const m = /\/Source\/(.+)$/.exec(cwd);
  const here = m ? path.join(home, 'Source', m[1]) : null;
  return here && exists(here) ? here : 'auto';
}

/**
 * The saved servers (servers.cjs) in server.json. `local`: the app carries its own service ("This computer" is one of
 * them). The first start after the list came brings the one server of before into it (migrate), so nobody loses it.
 */
function migrate(file, { local = false } = {}) {
  // No file yet (a new install, a failed join): nothing to keep; "This computer" is in the list without it.
  if (!fs.existsSync(file)) return false;
  const json = readJson(file);
  const list = servers.listOf(json, { local });
  if (JSON.stringify(json.servers) === JSON.stringify(list)) return false;
  writeJson(file, { ...json, servers: list });
  return true;
}

/** The list for the menu and the page: {list: [{id, name, host, current}], current}. */
function savedServers(file, opts = {}) {
  return servers.view(readJson(file), opts);
}

/** The saved entries with their addresses ({id, name, url, mesh?}) and the current id: for the watchers (watch.cjs). */
function savedEntries(file, opts = {}) {
  const json = readJson(file);
  return { list: servers.listOf(json, opts), current: servers.currentOf(json, opts) };
}

/** A small JSON file of the app (open-after-switch.json): its content, or null. */
function readSmall(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** Make the saved server `id` the current one (the app then starts again on it). False: no such server. */
function switchSaved(file, id, opts = {}) {
  const json = servers.switchTo(readJson(file), String(id), opts);
  if (!json) return false;
  writeJson(file, json);
  return true;
}

/** Forget the saved server `id`: {switched} when it was the current one (the next one, or none, is current now). */
function removeSaved(file, id, opts = {}) {
  const was = readJson(file);
  const entry = servers.listOf(was, opts).find((s) => s.id === id) || null;
  const r = servers.without(was, String(id), opts);
  if (r.json !== was) writeJson(file, r.json);
  return { entry, switched: r.switched };
}

/** The current server's own name (the page tells it, GET /api/setup's hub), kept in its saved entry. */
function nameCurrent(file, name, opts = {}) {
  const was = readJson(file);
  const json = servers.named(was, name, opts);
  if (json !== was) writeJson(file, json);
}

module.exports = { DEFAULT_URL, normalize, read, write, readMesh, writeMesh, readCloud, resolve, privateUrl, privateCwd, migrate, savedServers, savedEntries, switchSaved, removeSaved, nameCurrent, readSmall, writeJson };
