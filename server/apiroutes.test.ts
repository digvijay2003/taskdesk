import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (f: string) => fs.readFileSync(path.join(here, f), 'utf8');

test("the api tool loads every route module the HTTP server registers, but errors.ts", () => {
  const index = read('index.ts');
  // The modules index.ts registers: the names in its `for (const m of [...]) m.register(router)` line, mapped to their files.
  const names = new Map<string, string>();
  for (const m of index.matchAll(/import \* as (\w+) from '\.\/routes\/(\w+)\.ts'/g)) names.set(m[1], m[2]);
  const list = /for \(const m of \[([^\]]+)\]\) m\.register\(router\)/.exec(index);
  assert.ok(list, 'index.ts registers its route modules in one list');
  const served = new Set(list[1].split(',').map((n) => names.get(n.trim())).filter((f): f is string => !!f));
  assert.ok(served.size > 10);
  served.delete('errors');
  // Person-only: agents cannot create, change or revoke incoming webhook tokens.
  served.delete('webhooks');
  // Person-only: agents cannot add people to the server.
  served.delete('peopleadmin');
  const tools = read('tools.ts');
  const body = /async function api\(\)[\s\S]*?Promise\.all\(\[([\s\S]*?)\]\)/.exec(tools);
  assert.ok(body, 'tools.ts api() imports its route modules in one Promise.all');
  const loaded = new Set([...body[1].matchAll(/import\('\.\/routes\/(\w+)\.ts'\)/g)].map((m) => m[1]));
  assert.deepEqual([...loaded].sort(), [...served].sort());
});
