import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { PAGE_CSP, pageDoc, pagePath, splitPem, start } from './pagesd.ts';
import { publishPage } from './publish.ts';

test('only published pages are served, with the sandbox and no-referrer headers', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-pagesd-'));
  fs.writeFileSync(path.join(dir, 'secret.txt'), 'no');
  const { page } = publishPage(dir, { task: 't', title: 'D', html: '<!doctype html><title>One</title><p>v1', event: 'e1' });
  publishPage(dir, { task: 't', title: 'D', html: '<p>v2</p>', event: 'e2' });
  const server = await start({ PAGES_DIR: dir, PAGES_LISTEN: '127.0.0.1:0' });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const latest = await fetch(`${base}/p/${page.key}/`);
    assert.equal(latest.status, 200);
    assert.equal(latest.headers.get('content-security-policy'), PAGE_CSP);
    assert.match(PAGE_CSP, /^sandbox allow-scripts/);
    assert.ok(!/allow-same-origin/.test(PAGE_CSP));
    assert.equal(latest.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(latest.headers.get('x-content-type-options'), 'nosniff');
    assert.match(await latest.text(), /<body><p>v2<\/p>/);
    const v1 = await fetch(`${base}/p/${page.key}/v1`);
    assert.match(await v1.text(), /<title>One<\/title>/);
    for (const p of ['/', '/api/tasks', `/p/${page.key}/meta.json`, `/p/${page.key}/v3`, `/p/${page.key}/../secret.txt`, '/p/../secret.txt', `/p/${page.key}`, '/secret.txt'])
      assert.equal((await fetch(base + p)).status, 404, p);
    assert.equal((await fetch(`${base}/p/${page.key}/`, { method: 'POST' })).status, 405);
  } finally {
    server.close();
  }
});

test('paths and pages', () => {
  assert.equal(pagePath('/d', '/p/short/'), null);
  assert.equal(pagePath('/d', '/p/AAAAAAAAAAAAAAAAAAAAAA/v0'), null);
  assert.equal(pagePath('/d', '/p/AAAAAAAAAAAAAAAAAAAAAA/v2')?.file, '/d/AAAAAAAAAAAAAAAAAAAAAA/v2.html');
  assert.equal(pageDoc('<html><body>x</body></html>').replace(/<head><style>:root\{[^}]*\}<\/style><\/head>/, ''), '<html><body>x</body></html>');
  assert.match(pageDoc('<b>x</b>'), /^<!doctype html>.*<b>x<\/b><\/body><\/html>$/);
});

test("a page keeps the app's colors (the widget tool's CSS variables), after the page's own opening tags", () => {
  const colors = /<style>:root\{--ink:#1c1917;--muted:#5c554f;--line:#e7e4de;--surface:#fff;--soft:#f4f3ef;--accent:#4a5f7a;--add:#15803d;--del:#b42318;color-scheme:light\}<\/style>/;
  assert.match(pageDoc('<svg><polyline style="stroke:var(--accent)"/></svg>'), colors);
  const page = '<!-- <head> --><!doctype html><html lang="en"><head><title>R</title></head><body>x</body></html>';
  const doc = pageDoc(page);
  assert.ok(doc.startsWith('<!-- <head> --><!doctype html><html lang="en"><head><style>:root{'), doc);
  assert.equal(doc.replace(colors, ''), page);
  assert.match(pageDoc('<!doctype html><p>x'), /^<!doctype html><head><style>:root\{/);
});

test('an autocert file splits into the key and the chain', () => {
  const pem = '-----BEGIN EC PRIVATE KEY-----\nAAA\n-----END EC PRIVATE KEY-----\n-----BEGIN CERTIFICATE-----\nBBB\n-----END CERTIFICATE-----\n-----BEGIN CERTIFICATE-----\nCCC\n-----END CERTIFICATE-----\n'; // private-scan: allow a fake PEM shape for the parser, no real key
  const r = splitPem(pem);
  assert.ok(r?.key.includes('AAA') && !r.key.includes('BBB'));
  assert.ok(r?.cert.includes('BBB') && r.cert.includes('CCC') && !r.cert.includes('AAA'));
  assert.equal(splitPem('nothing'), null);
});
