// The pure parts of the service the desktop app carries (scripts/desktop-service.mjs).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bareImports, includeFile, SHARED_SHELL, junkFile, KIT_COMMANDS, KIT_WRAPPER, kitWrapper, keepPrebuild, NODE_PIN, nodePtyDrop, nodeTarball, prunable, runtimeClosure, runtimeRoots, stagedPackage, stagedWorkspace } from './desktop-service.mjs';

test('includeFile: the service, the web modules it imports, the kit; never tests, phone apps or the shell', () => {
  for (const f of ['server/index.ts', 'server/routes/tasks.ts', 'web/api.ts', 'web/view.cases.json', 'web/i18n/server.ts', 'web/i18n/de/server.ts', 'kit/bin/taskdesk', 'kit/bin/dreamshift', 'kit/lib/envalias.cjs', 'kit/lib/memstore.mjs', 'scripts/restart-service.sh', 'deploy/taskdesk.service', 'docs/cards.md', 'chrome-extension/manifest.json', 'skills/ui-walkthrough/SKILL.md', 'package.json', 'pnpm-lock.yaml', 'LICENSE', 'ios/Dreamshift/Assets.xcassets/AppIcon.appiconset/icon.png']) {
    assert.equal(includeFile(f), true, f);
  }
  for (const f of ['server/store.test.ts', 'web/view.test.ts', 'web/App.tsx', 'web/public/sw.js', 'kit/test/memstore.test.mjs', 'scripts/desktop-mac.test.mjs', 'electron/main.cjs', 'ios/Dreamshift/API.swift', 'android/app/build.gradle.kts', 'push-relay/worker.mjs', 'mesh/go.mod', 'README.md', 'server/node_modules/x/index.js', 'docs/.DS_Store']) {
    assert.equal(includeFile(f), false, f);
  }
});

test('includeFile: every electron/ file the service loads itself goes in (SHARED_SHELL)', () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const needed = new Set();
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== 'test') walk(rel); continue; }
      if (!/\.(ts|mjs|cjs)$/.test(e.name) || /\.test\./.test(e.name)) continue;
      for (const m of fs.readFileSync(path.join(root, rel), 'utf8').matchAll(/['"`](?:\.\.\/)+electron\/([\w.-]+\.cjs)['"`]/g)) needed.add(`electron/${m[1]}`);
    }
  };
  walk('server');
  walk('kit');
  assert.ok(needed.has('electron/agentsready.cjs'));
  // And what those load next to them (connmint.cjs requires ./tokenretry.cjs).
  for (const f of [...needed]) {
    for (const m of fs.readFileSync(path.join(root, f), 'utf8').matchAll(/require\(['"`]\.\/([\w.-]+\.cjs)['"`]\)/g)) needed.add(`electron/${m[1]}`);
  }
  assert.ok(needed.has('electron/tokenretry.cjs'));
  for (const f of needed) assert.equal(includeFile(f), true, `${f} is loaded by the service: add it to SHARED_SHELL`);
  for (const f of SHARED_SHELL) assert.ok(fs.existsSync(path.join(root, f)), f);
});

test('bareImports: package names only, scoped and subpaths cut, no node: or relative paths', () => {
  const src = `import ws from 'ws';
import { query } from "@anthropic-ai/claude-agent-sdk";
import x from 'qrcode/lib/server.js';
export { y } from '@scope/pkg/sub';
const m = await import('marked');
const r = require('react');
import fs from 'node:fs';
import a from './a.ts';
import b from '../b.ts';
import c from '/abs/c.js';
const d = await import(\`./\${name}.ts\`);
import 'side-effect';`;
  assert.deepEqual(bareImports(src).sort(), ['@anthropic-ai/claude-agent-sdk', '@scope/pkg', 'marked', 'qrcode', 'react', 'side-effect', 'ws'].sort());
});

test('runtimeRoots: every dependency, and only the dev dependencies the service imports', () => {
  const pkg = { dependencies: { ws: '1', tldts: '1' }, devDependencies: { qrcode: '1', vite: '1', typescript: '1' } };
  assert.deepEqual(runtimeRoots(pkg, ['qrcode', 'ws', 'not-installed']), ['qrcode', 'tldts', 'ws']);
  assert.deepEqual(runtimeRoots({}, []), []);
});

test('runtimeClosure: follows dependencies where Node finds them, skips what is not installed', () => {
  // top/a needs b (hoisted) and c (nested under a); b needs a (a cycle) and d (another platform: not there).
  const dirs = { 'top/a': ['b', 'c'], 'top/b': ['a', 'd'], 'top/a/node_modules/c': [], 'top/e': [] };
  const resolve = (from, name) => {
    if (from !== 'top' && dirs[`${from}/node_modules/${name}`]) return `${from}/node_modules/${name}`;
    return dirs[`top/${name}`] ? `top/${name}` : null;
  };
  const seen = runtimeClosure(['a'], { resolve, depsOf: (d) => dirs[d], top: 'top' });
  assert.deepEqual([...seen].sort(), ['top/a', 'top/a/node_modules/c', 'top/b']);
});

test('prunable: the Agent SDK platform binaries and the Codex CLI go, the Codex SDK stays', () => {
  const names = ['@anthropic-ai/claude-agent-sdk', '@anthropic-ai/claude-agent-sdk-darwin-arm64', '@anthropic-ai/claude-agent-sdk-linux-x64', '@openai/codex', '@openai/codex-sdk', '@openai/codex-linux-x64', '@openai/codex-darwin-arm64', 'ws'];
  assert.deepEqual(prunable(names), ['@anthropic-ai/claude-agent-sdk-darwin-arm64', '@anthropic-ai/claude-agent-sdk-linux-x64', '@openai/codex', '@openai/codex-linux-x64', '@openai/codex-darwin-arm64']);
});

test('nodePtyDrop: sources always, build/ only on the Mac (its prebuilds carry both arches)', () => {
  const entries = ['lib', 'package.json', 'build', 'prebuilds', 'deps', 'src', 'third_party', 'scripts', 'binding.gyp', 'typings', 'node-addon-api'];
  assert.deepEqual(nodePtyDrop(entries, 'linux'), ['deps', 'src', 'third_party', 'scripts', 'binding.gyp', 'typings', 'node-addon-api']);
  assert.deepEqual(nodePtyDrop(entries, 'darwin'), ['build', 'deps', 'src', 'third_party', 'scripts', 'binding.gyp', 'typings', 'node-addon-api']);
  assert.equal(keepPrebuild('darwin-arm64', 'darwin'), true);
  assert.equal(keepPrebuild('win32-x64', 'darwin'), false);
  assert.equal(keepPrebuild('linux-x64', 'linux'), true);
  // A Mac app of one architecture keeps only that architecture's prebuild; a list of several keeps each.
  assert.equal(keepPrebuild('darwin-x64', 'darwin', ['arm64']), false);
  assert.equal(keepPrebuild('darwin-arm64', 'darwin', ['arm64']), true);
  assert.equal(keepPrebuild('darwin-x64', 'darwin', ['arm64', 'x64']), true);
});

test('stagedWorkspace: adds the platforms to the repository settings once', () => {
  const ws = stagedWorkspace('minimumReleaseAge: 4320\n', { os: 'darwin', cpus: ['arm64', 'x64'] });
  assert.match(ws, /^minimumReleaseAge: 4320\n/);
  assert.match(ws, /supportedArchitectures:\n {2}os: \[darwin\]\n {2}cpu: \[arm64, x64\]\n/);
  assert.throws(() => stagedWorkspace('supportedArchitectures:\n  os: [linux]\n', { os: 'linux', cpus: ['x64'] }), /already/);
});

test('stagedPackage: no scripts (no git hooks), the dependencies stay for the lockfile check', () => {
  const pkg = { name: 'taskdesk', scripts: { postinstall: 'x' }, dependencies: { ws: '1' }, devDependencies: { vite: '1' } };
  assert.deepEqual(stagedPackage(pkg), { name: 'taskdesk', dependencies: { ws: '1' }, devDependencies: { vite: '1' }, private: true });
});

test('nodeTarball: the pinned Node for each platform the apps ship; refuses one that is not pinned', () => {
  for (const [p, a] of [['darwin', 'arm64'], ['darwin', 'x64'], ['linux', 'x64'], ['linux', 'arm64']]) {
    const t = nodeTarball(NODE_PIN, p, a);
    assert.equal(t.name, `node-v${NODE_PIN.version}-${p}-${a}.tar.gz`);
    assert.equal(t.url, `https://nodejs.org/dist/v${NODE_PIN.version}/${t.name}`);
    assert.match(t.sha256, /^[0-9a-f]{64}$/);
  }
  assert.throws(() => nodeTarball(NODE_PIN, 'win32', 'x64'), /not pinned/);
  assert.match(NODE_PIN.version, /^22\.\d+\.\d+$/);
});

test('KIT_WRAPPER: runs the kit with the bundled Node, through links too', () => {
  assert.match(KIT_WRAPPER, /^#!\/bin\/sh\n/);
  assert.match(KIT_WRAPPER, /runtime\/bin\/node" "\$d\/kit\/bin\/dreamshift" "\$@"/);
  // The old name too, until it goes (kit/lib/cliname.mjs): bin/taskdesk runs the kit's shim of that name.
  assert.deepEqual(KIT_COMMANDS, ['dreamshift', 'taskdesk']);
  assert.match(kitWrapper('taskdesk'), /runtime\/bin\/node" "\$d\/kit\/bin\/taskdesk" "\$@"/);
});

test('junkFile: source maps, TypeScript files and readmes go; code, data and licenses stay', () => {
  for (const f of ['zod/index.js.map', '@anthropic-ai/sdk/src/index.ts', 'hono/dist/types/index.d.ts', 'a/b.d.mts', 'a/b.cts', 'pino/README.md', 'ajv/CHANGELOG.md', 'x/docs/../HISTORY.markdown', 'y/readme.zh-CN.md', 'z/Security.md']) assert.equal(junkFile(f), true, f);
  for (const f of ['zod/index.js', 'a/b.mjs', 'a/b.cjs', 'a/package.json', 'a/LICENSE.md', 'a/LICENSE', 'a/NOTICE.md', 'a/skills/browser.md', 'a/data.json', 'typescript/lib/lib.es2020.d.ts', 'x/node_modules/typescript/lib/lib.d.ts', 'a/tsconfig.json', 'a/file.tsx.txt']) assert.equal(junkFile(f), false, f);
});
