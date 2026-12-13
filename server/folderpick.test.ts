// Folder "auto": reading the model's answer, new folder names, the projects root, the facts for the model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { aboutFolder, facts, freePath, makeRepo, projectsRoot, readChoice, recentFolders, slug, subfolders, within, type Candidate } from './folderpick.ts';

const root = '/home/p/Source';
const cands: Candidate[] = [
  { path: '/home/p/Source/app-private', recent: true, about: 'AI front desk', titles: ['Fix the forwarding test'] },
  { path: '/home/p/Source/taskdesk', recent: false },
];
const none = () => false;

test('an existing folder from the list', () => {
  assert.deepEqual(readChoice('{"folder": "/home/p/Source/taskdesk", "reason": "the task is about Taskdesk."}', cands, root, none), {
    cwd: '/home/p/Source/taskdesk',
    reason: 'the task is about Taskdesk',
  });
});

test('the root folder, also with a trailing slash and text around the JSON', () => {
  assert.equal(readChoice('Sure: {"folder": "/home/p/Source/", "reason": "no project"}', cands, root, none)?.cwd, root);
});

test('a path that is not in the list gives null', () => {
  assert.equal(readChoice('{"folder": "/etc", "reason": "x"}', cands, root, none), null);
  assert.equal(readChoice('no json', cands, root, none), null);
  assert.equal(readChoice('{}', cands, root, none), null);
});

test('a new folder: a clean name in the root, next free number when it exists', () => {
  assert.deepEqual(readChoice('{"new": "Tax Report 2026", "reason": "new project"}', cands, root, none), {
    cwd: '/home/p/Source/tax-report-2026',
    reason: 'new project',
    create: true,
  });
  const taken = new Set(['/home/p/Source/tax-report-2026']);
  assert.equal(readChoice('{"new": "tax-report-2026"}', cands, root, (p) => taken.has(p))?.cwd, '/home/p/Source/tax-report-2026-2');
  assert.equal(readChoice('{"new": "../../etc"}', cands, root, none)?.cwd, '/home/p/Source/etc');
  assert.equal(readChoice('{"new": "!!!"}', cands, root, none), null);
});

test('slug and freePath', () => {
  assert.equal(slug('Größe Über Ärger'), 'grosse-uber-arger');
  assert.equal(slug('Kış Bahçesi'), 'kis-bahcesi');
  assert.equal(slug('Smørrebrød Łódź'), 'smorrebrod-lodz');
  assert.equal(slug('a'.repeat(60)).length, 40);
  assert.equal(freePath('/r', ''), '/r/new-project');
});

test('projects root: ~/Source when it exists, else home', () => {
  assert.equal(projectsRoot('/home/p', (p) => p === '/home/p/Source'), '/home/p/Source');
  assert.equal(projectsRoot('/home/p', none), '/home/p');
});

test('facts list each folder with what is known about it', () => {
  const f = facts(cands, root);
  assert.match(f, /Root folder: \/home\/p\/Source/);
  assert.match(f, /- \/home\/p\/Source\/app-private \(about: AI front desk; recent tasks: "Fix the forwarding test"\)/);
  assert.match(f, /- \/home\/p\/Source\/taskdesk$/m);
});

test('aboutFolder reads package.json, else the README', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-about-'));
  fs.writeFileSync(path.join(dir, 'README.md'), '# Title\n\n![badge](x)\nWelcome to your Lovable project\nforeman start -f Procfile.dev\nA tool that does a useful thing for people.\n');
  assert.equal(aboutFolder(dir), 'A tool that does a useful thing for people.');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ description: 'From package.json' }));
  assert.equal(aboutFolder(dir), 'From package.json');
});

test('aboutFolder never follows a README link out of the folder', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-about-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'td-outside-'));
  fs.writeFileSync(path.join(outside, 'secret'), 'A secret line that must never reach a prompt.\n');
  fs.symlinkSync(path.join(outside, 'secret'), path.join(dir, 'README.md'));
  assert.equal(aboutFolder(dir), undefined);
});

test('makeRepo makes a git repository', async () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'td-new-')), 'proj');
  assert.equal(await makeRepo(dir), true);
  assert.ok(fs.existsSync(path.join(dir, '.git')));
});

test('within: the fallback when the choice hangs, else the choice', async () => {
  assert.equal(await within(new Promise<string>(() => {}), 20, 'fallback'), 'fallback');
  assert.equal(await within(Promise.resolve('picked'), 1000, 'fallback'), 'picked');
});

test('recent folders: newest first, once each, a gone folder of this machine left out, other places kept', () => {
  const here = new Set(['/home/p/Source/a', '/home/p/Source/b']);
  const tasks = [
    { cwd: '/home/p/Source/a', updatedAt: 1 },
    { cwd: '/home/p/Source/gone-worktree', updatedAt: 5 },
    { cwd: '/home/p/Source/b', updatedAt: 3 },
    { cwd: '/Users/p/Source/mac-only', place: 'my-mac', updatedAt: 4 },
    { cwd: '/home/p/Source/a', updatedAt: 2 },
  ];
  assert.deepEqual(recentFolders(tasks, (p) => here.has(p)), ['/Users/p/Source/mac-only', '/home/p/Source/b', '/home/p/Source/a']);
});

test('subfolders: shallow first, relative, no hidden or build folders, capped', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-sub-'));
  for (const d of ['web/components', 'web/node_modules/x', 'server/routes', '.git/objects', 'dist/assets', 'docs']) fs.mkdirSync(path.join(root, d), { recursive: true });
  fs.writeFileSync(path.join(root, 'web/file.ts'), '');
  assert.deepEqual(subfolders(root), ['docs', 'server', 'web', 'server/routes', 'web/components']);
  assert.deepEqual(subfolders(root, 1), ['docs', 'server', 'web']);
  assert.deepEqual(subfolders(root, 4, 2), ['docs', 'server']);
  assert.deepEqual(subfolders(path.join(root, 'missing')), []);
  fs.rmSync(root, { recursive: true, force: true });
});
