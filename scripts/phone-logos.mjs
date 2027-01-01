#!/usr/bin/env node
// The provider logos of the phone apps, made from the web's (web/Logo.tsx, tints from web/styles.css `.logo-<kind>`):
// iOS asset-catalog SVGs (template images, tinted in code) plus ios/Dreamshift/Logos.swift, Android vector drawables plus
// android/…/ui/Logos.kt. Run `node scripts/phone-logos.mjs` after a change to Logo.tsx; `--check` fails when the
// generated files are out of date (scripts/phone-logos.test.mjs runs it in `pnpm test`).
import { readFileSync, writeFileSync, mkdirSync, existsSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Each logo's paths: `d` and the drawing attributes, in the order Logo.tsx draws them. */
export function logosOf(tsx) {
  const out = [];
  for (const line of tsx.split('\n')) {
    const m = /^ {2}(?:'([\w-]+)'|(\w+)): (<.*>),$/.exec(line);
    if (!m) continue;
    const paths = [];
    for (const p of m[3].matchAll(/<path ([^>]*?)\/?>/g)) {
      const attr = Object.fromEntries([...p[1].matchAll(/(\w+)="([^"]*)"/g)].map((a) => [a[1], a[2]]));
      paths.push({ d: normalize(attr.d), fill: attr.fill, stroke: attr.stroke, strokeWidth: attr.strokeWidth, cap: attr.strokeLinecap, join: attr.strokeLinejoin, opacity: attr.fillOpacity });
    }
    out.push({ key: m[1] ?? m[2], paths });
  }
  return out;
}

/** Path data with every number apart (arc flags written together, "0 100", parse wrong on some Android versions). */
export function normalize(d) {
  const out = [];
  let i = 0;
  let cmd = '';
  let n = 0;
  const num = () => {
    const m = /^[\s,]*(-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)/i.exec(d.slice(i));
    if (!m) throw new Error(`bad path data at ${i}: ${d.slice(i, i + 20)}`);
    i += m[0].length;
    return m[1];
  };
  const flag = () => {
    const m = /^[\s,]*([01])/.exec(d.slice(i));
    if (!m) throw new Error(`bad arc flag at ${i}`);
    i += m[0].length;
    return m[1];
  };
  const counts = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
  while (i < d.length) {
    const rest = d.slice(i).replace(/^[\s,]+/, '');
    i = d.length - rest.length;
    if (!rest) break;
    if (/^[a-z]/i.test(rest)) {
      cmd = rest[0];
      n = counts[cmd.toLowerCase()];
      if (n === undefined) throw new Error(`unknown path command '${cmd}' at ${i}`);
      i++;
      out.push(cmd);
      if (n === 0) continue;
    }
    if (n === 0) throw new Error(`numbers after z at ${i}`);
    const args = [];
    for (let k = 0; k < n; k++) args.push(cmd.toLowerCase() === 'a' && (k === 3 || k === 4) ? flag() : num());
    out.push(args.join(' '));
  }
  return out.join(' ');
}

export function tintsOf(css) {
  return Object.fromEntries([...css.matchAll(/^\.logo-([\w-]+) \{ color: (#[0-9a-f]{6}); \}/gim)].map((m) => [m[1], m[2]]));
}

const svg = (l) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">\n${l.paths
    .map((p) => (p.fill === 'none' ? `  <path d="${p.d}" fill="none" stroke="#000" stroke-width="${p.strokeWidth ?? 2}" stroke-linecap="${p.cap ?? 'butt'}" stroke-linejoin="${p.join ?? 'miter'}"/>` : `  <path d="${p.d}" fill="#000" fill-rule="evenodd"${p.opacity ? ` fill-opacity="${p.opacity}"` : ''}/>`))
    .join('\n')}\n</svg>\n`;
const contents = (key) => JSON.stringify({ images: [{ filename: `logo-${key}.svg`, idiom: 'universal' }], info: { author: 'xcode', version: 1 }, properties: { 'preserves-vector-representation': true, 'template-rendering-intent': 'template' } }, null, 2) + '\n';
const res = (key) => `logo_${key.replace(/-/g, '_')}`;
const vector = (l) =>
  `<?xml version="1.0" encoding="utf-8"?>\n<!-- Made by scripts/phone-logos.mjs from web/Logo.tsx: do not edit. -->\n<vector xmlns:android="http://schemas.android.com/apk/res/android"\n    android:width="24dp"\n    android:height="24dp"\n    android:viewportWidth="24"\n    android:viewportHeight="24">\n${l.paths
    .map((p) => (p.fill === 'none' ? `    <path\n        android:pathData="${p.d}"\n        android:fillColor="#00000000"\n        android:strokeColor="#FF000000"\n        android:strokeWidth="${p.strokeWidth ?? 2}"\n        android:strokeLineCap="${p.cap ?? 'butt'}"\n        android:strokeLineJoin="${p.join ?? 'miter'}" />` : `    <path\n        android:pathData="${p.d}"\n        android:fillColor="#FF000000"\n        android:fillType="evenOdd"${p.opacity ? `\n        android:fillAlpha="${p.opacity}"` : ''} />`))
    .join('\n')}\n</vector>\n`;

export function files(tsx, css) {
  const logos = logosOf(tsx);
  const tints = tintsOf(css);
  const out = {};
  for (const l of logos) {
    const set = `ios/Dreamshift/Assets.xcassets/logo-${l.key}.imageset`;
    out[`${set}/Contents.json`] = contents(l.key);
    out[`${set}/logo-${l.key}.svg`] = svg(l);
    out[`android/app/src/main/res/drawable/${res(l.key)}.xml`] = vector(l);
  }
  const hex = (h) => h.slice(1).toUpperCase();
  out['ios/Dreamshift/Logos.swift'] = `// Made by scripts/phone-logos.mjs from web/Logo.tsx and the tints in web/styles.css: do not edit.
import SwiftUI

/// The provider logos (asset catalog \`logo-<key>\`, template images) and their brand tints, as on the web.
enum Logos {
    static let keys: Set<String> = [${logos.map((l) => `"${l.key}"`).join(', ')}]
    static let tints: [String: UInt32] = [${Object.entries(tints).map(([k, v]) => `"${k}": 0x${hex(v)}`).join(', ')}]
}
`;
  out['android/app/src/main/java/dev/taskdesk/mobile/ui/Logos.kt'] = `// Made by scripts/phone-logos.mjs from web/Logo.tsx and the tints in web/styles.css: do not edit.
package dev.taskdesk.mobile.ui

import dev.taskdesk.mobile.R

/** The provider logos (res/drawable/logo_*.xml) and their brand tints, as on the web. */
object Logos {
    val drawables: Map<String, Int> = mapOf(
${logos.map((l) => `        "${l.key}" to R.drawable.${res(l.key)},`).join('\n')}
    )
    val tints: Map<String, Long> = mapOf(${Object.entries(tints).map(([k, v]) => `"${k}" to 0xFF${hex(v)}`).join(', ')})
}
`;
  return out;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const want = files(readFileSync(join(root, 'web/Logo.tsx'), 'utf8'), readFileSync(join(root, 'web/styles.css'), 'utf8'));
  const check = process.argv.includes('--check');
  const stale = [];
  for (const [rel, text] of Object.entries(want)) {
    const p = join(root, rel);
    if (existsSync(p) && readFileSync(p, 'utf8') === text) continue;
    if (check) stale.push(rel);
    else {
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, text);
    }
  }
  if (stale.length) {
    console.error(`Out of date (run node scripts/phone-logos.mjs):\n${stale.join('\n')}`);
    process.exit(1);
  }
}
