// The files outside server/ that the running service loads: it imports rules it shares with the web UI (web/when.ts, …)
// and the kit's libraries. The install and update scripts count a change to one of them as a change of the service, so
// the service restarts: Node keeps a module as it first read it.
//
//   node scripts/service-files.mjs [checkout]   # prints them, one path per line, relative to the checkout
//
// The scripts read it through td_service_files in scripts/update-channel.sh: when it fails or prints nothing, they restart.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const TYPE_ONLY = /^[ \t]*(?:import|export)[ \t]+type\b[^;'"]*?\bfrom\s*['"][^'"]*['"]/gm;
const RELATIVE_IMPORT = /(?:\bfrom|\bimport)\s*\(?\s*['"](\.\.?\/[^'"]+)['"]/g;
const RELATIVE_REQUIRE = /\b(?:createRequire\s*\((?:[^()]|\([^()]*\))*\)\s*|require\s*)\(\s*(['"])(\.\.?\/[^'"]+)\1\s*(?:,\s*)?\)/g;

const checkout = path.resolve(process.argv[2] ?? '.');
const entry = 'server/index.ts';
// No entry point: fail, so the scripts restart instead of trusting an empty list.
if (!fs.existsSync(path.join(checkout, entry))) {
  console.error(`service-files: no ${path.join(checkout, entry)}`);
  process.exit(1);
}
// Node's CommonJS resolver returns real paths, including for a symlinked checkout.
const root = fs.realpathSync(checkout);
const seen = new Set();
const todo = [path.join(root, entry)];
while (todo.length) {
  const file = todo.pop();
  if (seen.has(file) || !fs.existsSync(file)) continue;
  seen.add(file);
  const source = fs.readFileSync(file, 'utf8').replace(TYPE_ONLY, '');
  for (const [, to] of source.matchAll(RELATIVE_IMPORT)) todo.push(path.resolve(path.dirname(file), to));
  for (const [, , to] of source.matchAll(RELATIVE_REQUIRE)) {
    try {
      todo.push(createRequire(file).resolve(to));
    } catch (error) {
      if (error.code !== 'MODULE_NOT_FOUND') throw error;
    }
  }
}
for (const file of [...seen].map((f) => path.relative(root, f)).sort()) if (!file.startsWith(`server${path.sep}`)) console.log(file);
