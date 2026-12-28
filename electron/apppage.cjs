// The desktop app's own page where it has no Dreamshift service (Windows): the welcome tour's "Where should your agents
// live?" (web/where.tsx), built with the web UI and shipped in resources/web (scripts/build-desktop.mjs). It loads
// from taskdesk-app://local/where.html, a scheme of the app's own that serves only the files of that folder, so the
// first start looks and works like the tour on a Mac or Linux instead of the plain start page (connect.cjs).
// Pure parts tested in apppage.test.cjs.
const path = require('node:path');
const fs = require('node:fs');

const SCHEME = 'taskdesk-app';
const ORIGIN = `${SCHEME}://local`;
const WHERE_URL = `${ORIGIN}/where.html`;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
};

/** The content type of a file name. */
function typeOf(file) {
  return TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
}

/** The file of `webDir` a request URL names, else null (another host, a path out of the folder, no such file). */
function fileFor(webDir, url, exists = (f) => fs.statSync(f, { throwIfNoEntry: false })?.isFile() === true) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== `${SCHEME}:` || u.host !== 'local') return null;
  let rel;
  try {
    rel = decodeURIComponent(u.pathname);
  } catch {
    return null;
  }
  if (rel.includes('\0')) return null;
  const root = path.resolve(webDir);
  const file = path.resolve(root, `.${path.posix.normalize(`/${rel}`)}`);
  if (file !== root && !file.startsWith(root + path.sep)) return null;
  return exists(file) ? file : null;
}

/** A page of this scheme (its top frame may use the tour's desktop calls, main.cjs). */
function isAppPage(url) {
  try {
    // protocol and host, not origin: outside Electron (the tests) a scheme it does not know has the origin "null".
    const u = new URL(url);
    return u.protocol === `${SCHEME}:` && u.host === 'local';
  } catch {
    return false;
  }
}

/** Before the app is ready: the scheme is a standard, secure one (modules, fetch, localStorage work as on https). */
function registerScheme(protocol) {
  protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
}

/** Once the app is ready: serve the files of `webDir`. */
function serve(protocol, webDir) {
  protocol.handle(SCHEME, async (req) => {
    const file = fileFor(webDir, req.url);
    if (!file) return new Response('Not found', { status: 404 });
    const body = await fs.promises.readFile(file);
    return new Response(body, { headers: { 'content-type': typeOf(file), 'cache-control': 'no-cache' } });
  });
}

module.exports = { SCHEME, ORIGIN, WHERE_URL, typeOf, fileFor, isAppPage, registerScheme, serve };
