#!/usr/bin/env node
// Renders the disk image's background (assets/dmg/background.svg) to background.png (660×400) and background@2x.png
// (1320×800) with headless Chrome, so the art is plain files the release only copies (scripts/mac-sign.mjs joins the
// two into one HiDPI TIFF on the Mac). Run it after a change to the SVG and commit the PNGs with background.svg.sha256
// (the SVG they were made from; scripts/mac-sign.test.mjs fails when the SVG changed and the PNGs did not, #5181):
//
//   node scripts/dmg-background.mjs [path/to/chrome]
//
// The fonts are the repository's own files (Source Serif 4 for the headline, Geist for the line below), embedded: no network.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'assets', 'dmg');
const chrome = process.argv[2] || ['google-chrome', 'chromium', 'chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((c) => spawnSync(c, ['--version'], { stdio: 'ignore' }).status === 0);
if (!chrome) throw new Error('No Chrome found: pass its path.');
function fontFaces() {
  const b64 = (f) => fs.readFileSync(path.join(root, f)).toString('base64');
  return `@font-face{font-family:'Source Serif 4';font-weight:200 900;src:url(data:font/woff2;base64,${b64('web/fonts/source-serif-4.woff2')}) format('woff2')}` +
    `@font-face{font-family:'Geist';font-weight:400;src:url(data:font/ttf;base64,${b64('android/app/src/main/res/font/geist_regular.ttf')}) format('truetype')}`;
}
const svg = fs.readFileSync(path.join(dir, 'background.svg'), 'utf8');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-dmg-art-'));
try {
  const html = path.join(tmp, 'bg.html');
  fs.writeFileSync(
    html,
    `<!doctype html><html><head><style>${fontFaces()}html,body{margin:0;overflow:hidden}svg{display:block}</style></head><body>${svg}</body></html>`,
  );
  for (const [scale, name] of [[1, 'background.png'], [2, 'background@2x.png']]) {
    const out = path.join(dir, name);
    const r = spawnSync(chrome, ['--headless=new', '--no-sandbox', '--hide-scrollbars', '--disable-gpu', `--force-device-scale-factor=${scale}`, '--window-size=660,400', '--virtual-time-budget=4000', `--screenshot=${out}`, `file://${html}`], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`Chrome failed: ${r.stderr}`);
    console.log(`Wrote ${path.relative(root, out)}`);
  }
  fs.writeFileSync(path.join(dir, 'background.svg.sha256'), `${createHash('sha256').update(svg).digest('hex')}\n`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
