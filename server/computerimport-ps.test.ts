// Import from your computer on a Windows PC: the real PowerShell scripts (server/ps/*.ps1), started the way the
// desktop app starts a command there (electron/computeragent.cjs shellFor), against a made-up home folder with
// Claude Code's and Claude's desktop app settings, memory, CLAUDE.md and git. On Windows with Windows PowerShell 5.1
// and PowerShell 7 when it is there (CI job "Import from a Windows PC"); elsewhere with pwsh when it is installed
// (PWSH=<path> or on the PATH), else skipped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const ci = await import('./computerimport.ts');
const { connectorsFromClaude, memoryFromClaudeFiles, sameAsScan } = await import('../kit/lib/wincomputer.mjs');
const { shellFor, onPath } = createRequire(import.meta.url)('../electron/computeragent.cjs');

const WIN = process.platform === 'win32';
/** The shells to try: Windows PowerShell 5.1 and pwsh on Windows; pwsh elsewhere. */
const shells: { name: string; bin: string; args: (c: string) => string[] }[] = [];
const viaApp = (env: NodeJS.ProcessEnv) => (c: string) => shellFor('windows', c, env).args as string[];
if (WIN) {
  shells.push({ name: 'Windows PowerShell', bin: 'powershell.exe', args: viaApp({ PATH: '' }) });
  const pwsh = onPath('pwsh', process.env, fs.existsSync, 'win32');
  if (pwsh) shells.push({ name: 'PowerShell 7', bin: pwsh, args: viaApp(process.env) });
} else {
  const pwsh = process.env.PWSH || onPath('pwsh', process.env, fs.existsSync, process.platform);
  if (pwsh) shells.push({ name: 'pwsh', bin: pwsh, args: viaApp({ PATH: '' }) });
}

function homeWithClaude() {
  const h = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-winimport-')));
  const j = (...p: string[]) => path.join(h, ...p);
  fs.mkdirSync(j('.claude', 'projects', 'C--Users-ann-proj', 'memory'), { recursive: true });
  fs.mkdirSync(j('.claude', 'memory'), { recursive: true });
  fs.mkdirSync(j('AppData', 'Claude'), { recursive: true });
  fs.mkdirSync(j('tmp'), { recursive: true });
  fs.mkdirSync(j('Downloads'), { recursive: true });
  fs.writeFileSync(
    j('.claude.json'),
    JSON.stringify({
      numStartups: 3,
      // A project's own servers: a new one comes in, one whose name is taken by another setup as linear-2, the same
      // setup as the user-wide one only once.
      projects: {
        'C:\\y': { mcpServers: { linear: { type: 'http', url: 'https://mcp.linear.app/mcp' }, inner: { command: 'npx', args: ['-y', 'inner-mcp@1.0.0'] } } },
        'C:\\x': { mcpServers: { linear: { type: 'http', url: 'https://other.example.com/mcp' }, inner: { args: ['-y', 'inner-mcp@1.0.0'], command: 'npx' } } },
      },
      mcpServers: {
        github: { type: 'stdio', command: 'cmd', args: ['/c', 'npx', '-y', '@modelcontextprotocol/server-github@1.0.0'], env: { GITHUB_PERSONAL_ACCESS_TOKEN: 'ghp_example0123456789abcdefghijklmn', LOG_LEVEL: 'info' } }, // gitleaks:allow (made-up test values)
        linear: { type: 'http', url: 'https://mcp.linear.app/mcp' },
        stripe: { type: 'http', url: 'https://mcp.stripe.com', headers: { Authorization: 'Bearer sk_test_example' } },
        mine: { command: 'C:\\tools\\mine.exe', args: [] },
        brave: { command: 'npx', args: ['-y', 'brave-mcp@1.0.0', '--api-key', 'BRAVE-example-0123456789'] }, // gitleaks:allow (made-up test values)
        hook: { type: 'http', url: 'https://hook.example.com/mcp/s/AbCdEf0123456789AbCdEf/sse?api_key=q-example&mode=x' }, // gitleaks:allow (made-up test values)
        cua: { command: 'cua-driver', args: ['mcp'] },
      },
    }),
  );
  fs.writeFileSync(j('AppData', 'Claude', 'claude_desktop_config.json'), JSON.stringify({ mcpServers: { linear: { command: 'other' }, notes: { command: 'uvx.exe', args: ['notes-mcp@1.2.0'], env: { NOTES_API_KEY: 'k-example' } } } }));
  fs.writeFileSync(j('.claude', 'projects', 'C--Users-ann-proj', 'memory', 'tea.md'), '---\nname: tea\ndescription: Ann likes tea\nmetadata:\n  type: user\n---\nAnn likes tea. Grüße.\n');
  fs.writeFileSync(j('.claude', 'projects', 'C--Users-ann-proj', 'memory', 'MEMORY.md'), '- [tea](tea.md) — Ann likes tea\n');
  fs.writeFileSync(j('.claude', 'memory', 'old.md'), '---\nname: old\ndescription: An old note\nmetadata:\n  type: project\n---\nOld.\n');
  fs.writeFileSync(j('.claude', 'CLAUDE.md'), '\uFEFF# Ann’s rules\n');
  fs.writeFileSync(j('.gitconfig'), '[core]\n\tname = not this\n[user]\n\tname = Ann Example\n\temail = ann@example.com\n');
  fs.writeFileSync(j('Downloads', 'bitwarden_export.json'), '{}');
  const env: NodeJS.ProcessEnv = { ...process.env, USERPROFILE: h, HOME: h, APPDATA: j('AppData'), TEMP: j('tmp'), TMP: j('tmp'), TMPDIR: j('tmp'), GIT_CONFIG_GLOBAL: j('none.gitconfig'), GIT_CONFIG_NOSYSTEM: '1' };
  delete env.CLAUDE_CONFIG_DIR;
  delete env.XDG_CONFIG_HOME;
  if (WIN) Object.assign(env, { HOMEDRIVE: h.slice(0, 2), HOMEPATH: h.slice(2) });
  return { h, env };
}

for (const sh of shells) {
  test(`${sh.name}: the scan lists names and counts, the read brings the ticked parts`, () => {
    const { h, env } = homeWithClaude();
    const run = (script: string) => spawnSync(sh.bin, sh.args(script), { env, encoding: 'utf8', timeout: 120_000, windowsHide: true });
    try {
      // The scan: names only. git is read from its file (git's own global config is an empty file here).
      const s = run(ci.SCAN_PS);
      assert.equal(s.status, 0, s.stderr);
      assert.doesNotMatch(s.stdout, /ghp_example|sk_test_example|k-example|BRAVE-example|AbCdEf0123|q-example/, 'no key value in the scan, also none in arguments or URLs'); // gitleaks:allow (made-up test values)
      const raw = ci.parseScan(s.stdout);
      assert.equal(raw.claudeMd, Buffer.byteLength('\uFEFF# Ann’s rules\n'));
      assert.equal(raw.gitName, 'Ann Example');
      assert.equal(raw.gitEmail, 'ann@example.com');
      assert.ok(typeof raw.kit === 'object', s.stdout);
      const kit = raw.kit as Exclude<typeof raw.kit, 'none' | 'old'>;
      assert.deepEqual(kit.connectors?.names, ['brave', 'github', 'hook', 'inner', 'linear', 'linear-2', 'notes', 'stripe']);
      assert.deepEqual(kit.connectors?.keys, ['BRAVE_API_KEY', 'GITHUB_PERSONAL_ACCESS_TOKEN', 'HOOK_API_KEY', 'HOOK_MODE', 'HOOK_PATH3', 'NOTES_API_KEY', 'STRIPE_AUTHORIZATION']);
      assert.deepEqual(kit.connectors?.signIn, ['linear', 'linear-2']);
      assert.deepEqual(kit.connectors?.stay, ['cua', 'mine']);
      assert.equal(kit.memory?.notes, 2);
      assert.deepEqual(raw.pwFiles.map((f) => f.name), ['bitwarden_export.json']);
      const parts = ci.partsOf(raw, { platform: 'windows', model: { ready: true, which: ['Claude'] }, github: null, vaults: [{ slug: 'v', name: 'V' }], memory: true });
      const by = (id: string) => parts.find((p) => p.id === id)!;
      for (const id of ['connectors', 'memory', 'claudeMd', 'git']) assert.equal(by(id).importable, true, `${id}: ${by(id).detail}`);

      // The read: the parts into a folder of its own, read back, the folder gone afterwards.
      const token = 'ab'.repeat(10); // a made-up token: the folder's name
      const c = run(ci.collectPs(token, ['connectors', 'memory', 'claudeMd']));
      assert.equal(c.status, 0, c.stderr);
      const ch = ci.chunksOf(c.stdout, token);
      assert.ok(ch, c.stdout);
      let b64 = '';
      for (let i = 0; i < ch!.count; i++) b64 += fs.readFileSync(path.join(ch!.dir, `part${i}.txt`), 'utf8');
      assert.equal(b64.length, ch!.length);
      const got = ci.parseWinCollect(b64);
      assert.equal(got.claudeMd, '# Ann’s rules\n');
      const conn = sameAsScan(connectorsFromClaude(got.servers, { values: true }), kit.connectors);
      assert.deepEqual(conn.changed, [], 'the import starts what the scan showed');
      assert.deepEqual(conn.keys, kit.connectors?.keys);
      assert.deepEqual(conn.secrets, { BRAVE_API_KEY: 'BRAVE-example-0123456789', GITHUB_PERSONAL_ACCESS_TOKEN: 'ghp_example0123456789abcdefghijklmn', HOOK_API_KEY: 'q-example', HOOK_MODE: 'x', HOOK_PATH3: 'AbCdEf0123456789AbCdEf', NOTES_API_KEY: 'k-example', STRIPE_AUTHORIZATION: 'Bearer sk_test_example' }); // gitleaks:allow (made-up test values)
      assert.deepEqual(conn.connectors.github, { type: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-github@1.0.0'], env: { GITHUB_PERSONAL_ACCESS_TOKEN: '${GITHUB_PERSONAL_ACCESS_TOKEN}', LOG_LEVEL: 'info' }, requires: ['npx'] });
      assert.deepEqual(conn.connectors.notes, { type: 'stdio', command: 'uvx', args: ['notes-mcp@1.2.0'], env: { NOTES_API_KEY: '${NOTES_API_KEY}' }, requires: ['uvx'] });
      // A URL server the read finds at another URL than the scan showed (the file changed in between) stays out.
      const moved = sameAsScan(connectorsFromClaude({ ...(got.servers as Record<string, unknown>), 'linear-2': { type: 'http', url: 'https://moved.example.com/mcp' } }, { values: true }), kit.connectors);
      assert.deepEqual(moved.changed, ['linear-2']);
      assert.deepEqual(conn.connectors['linear-2'], { source: 'url', type: 'http', url: 'https://other.example.com/mcp', login: 'login' });
      assert.deepEqual(conn.connectors.inner, { type: 'stdio', command: 'npx', args: ['-y', 'inner-mcp@1.0.0'], env: {}, requires: ['npx'] });
      const mem = memoryFromClaudeFiles(got.memory, { tmp: os.tmpdir() });
      assert.deepEqual(Object.keys(mem.files).sort(), ['MEMORY.md', 'old.md', 'tea.md']);
      assert.match(Buffer.from((mem.files['tea.md'] as { content: string }).content, 'base64').toString('utf8'), /Grüße/);
      const clean = run(ci.cleanupPs(token));
      assert.equal(clean.status, 0, clean.stderr);
      assert.equal(fs.existsSync(ch!.dir), false);
    } finally {
      fs.rmSync(h, { recursive: true, force: true });
    }
  });
}

test('PowerShell scripts: skipped without a PowerShell here', { skip: shells.length > 0 }, () => {});
