// On a server the provider catalog leaves out an agent that is neither installed nor pinned: it can never be installed
// there, so neither the welcome tour nor Settings › Add offers it (one rule for every app, providers.ts providerCatalog).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-catalogpins-'));
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_DATA = path.join(tmp, 'data');
process.env.HOME = path.join(tmp, 'home');
fs.mkdirSync(process.env.HOME, { recursive: true });
for (const k of Object.keys(process.env)) if (/^TASKDESK_ACP_.+_BIN$/.test(k)) delete process.env[k];
const pins = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'deploy', 'acp-agents.json'), 'utf8')) as { agents: Record<string, { published?: string | null }> };
const { AGENTS } = await import('./acpagents.ts');
const unpinned = AGENTS.filter((a) => !pins.agents[a.id]?.published).map((a) => a.id);
const binEnv = (id: string) => `TASKDESK_ACP_${id.toUpperCase().replace(/-/g, '_')}_BIN`;
const { providerCatalog } = await import('./providers.ts');

const listed = () => providerCatalog().filter((e) => e.kind === 'acp').map((e) => e.agent);

test('a server catalog lists pinned or installed agents only', () => {
  const agents = listed();
  for (const a of AGENTS) {
    if (pins.agents[a.id]?.published) assert.ok(agents.includes(a.id), `${a.id} is pinned: listed`);
    else assert.ok(!agents.includes(a.id), `${a.id} has no pin and is not installed: not listed`);
  }
  // Every listed agent that is not installed comes with the admin's install command.
  for (const e of providerCatalog().filter((x) => x.kind === 'acp' && !x.installed)) assert.match(e.install ?? '', /install-acp-agent\.sh /);
});

test('an unpinned agent installed by hand is listed (it runs, so it can be picked)', (t) => {
  const id = unpinned[0];
  if (!id) return t.skip('every agent is pinned');
  process.env[binEnv(id)] = process.execPath;
  try {
    const e = providerCatalog().find((x) => x.kind === 'acp' && x.agent === id);
    assert.ok(e?.installed, `${id} is listed as installed`);
  } finally {
    delete process.env[binEnv(id)];
  }
  assert.ok(!listed().includes(id));
});
