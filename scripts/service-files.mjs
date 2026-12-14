// The files outside server/ that the running service loads: it imports rules it shares with the web UI (web/when.ts, …)
// and the kit's libraries. The install and update scripts count a change to one of them as a change of the service, so
// the service restarts: Node keeps a module as it first read it.
//
//   node scripts/service-files.mjs [checkout]   # prints them, one path per line, relative to the checkout
//
// The scripts read it through td_service_files in scripts/update-channel.sh: when it fails or prints nothing, they restart.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.argv[2] ?? '.');
const TYPE_ONLY = /^[ \t]*(?:import|export)[ \t]+type\b[^;'"]*?\bfrom\s*['"][^'"]*['"]/gm;
const RELATIVE = /(?:\bfrom|\bimport)\s*\(?\s*['"](\.\.?\/[^'"]+)['"]/g;

const entry = path.join(root, 'server/index.ts');
// No entry point: fail, so the scripts restart instead of trusting an empty list.
if (!fs.existsSync(entry)) {
  console.error(`service-files: no ${entry}`);
  process.exit(1);
}
const seen = new Set();
const todo = [entry];
while (todo.length) {
  const file = todo.pop();
  if (seen.has(file) || !fs.existsSync(file)) continue;
  seen.add(file);
  for (const [, to] of fs.readFileSync(file, 'utf8').replace(TYPE_ONLY, '').matchAll(RELATIVE)) todo.push(path.resolve(path.dirname(file), to));
}
for (const file of [...seen].map((f) => path.relative(root, f)).sort()) if (!file.startsWith(`server${path.sep}`)) console.log(file);
