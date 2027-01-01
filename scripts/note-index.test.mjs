// The feature notes stay findable (CLAUDE.md "Feature notes"): Claude Code loads a note only for the files its `paths:`
// names, so an entry that matches no file (the code moved or was deleted) means the note never loads for the code
// that replaced it; and CLAUDE.md's "Notes:" line is the index of every note, sorted.
// scans: .claude/rules/** CLAUDE.md
import assert from 'node:assert/strict';
import { globSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RULES = path.join(ROOT, '.claude/rules');
const notes = readdirSync(RULES).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).sort();

/** The `paths:` entries of a note's front matter ("- a/b.ts", quoted or not). */
export function pathsOf(text) {
  const front = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? '';
  const out = [];
  let inPaths = false;
  for (const line of front.split('\n')) {
    if (/^\S/.test(line)) inPaths = /^paths:\s*$/.test(line);
    else if (inPaths) {
      const m = /^\s+-\s+(["']?)(.+?)\1\s*$/.exec(line);
      if (m) out.push(m[2]);
    }
  }
  return out;
}

/** The note names CLAUDE.md lists on its "Notes" line, in its order. */
export function listed(claudeMd) {
  const line = claudeMd.split('\n').find((l) => /^Notes\b.*:/.test(l)) ?? '';
  return [...line.slice(line.indexOf('): ') + 1).matchAll(/`([a-z0-9-]+)`/g)].map((m) => m[1]);
}

test('pathsOf reads quoted and plain entries, only under paths:', () => {
  assert.deepEqual(pathsOf('---\npaths:\n  - "web/a.ts"\n  - server/b.ts\nother:\n  - no\n---\n# x'), ['web/a.ts', 'server/b.ts']);
  assert.deepEqual(pathsOf('# no front matter'), []);
});

test('every paths: entry of every note matches a file', () => {
  const dead = notes.flatMap((n) => pathsOf(readFileSync(path.join(RULES, `${n}.md`), 'utf8'))
    .filter((p) => !globSync(p, { cwd: ROOT }).length).map((p) => `${n}.md: ${p}`));
  assert.deepEqual(dead, [], 'point the note at the file that does this now (or drop the entry)');
});

test('CLAUDE.md lists every note, sorted, and no note that is gone', () => {
  const names = listed(readFileSync(path.join(ROOT, 'CLAUDE.md'), 'utf8'));
  assert.ok(names.length > 10, 'reads the Notes line');
  assert.deepEqual(notes.filter((n) => !names.includes(n)), [], 'add these to the Notes line in CLAUDE.md');
  assert.deepEqual(names.filter((n) => !notes.includes(n)), [], 'these notes are gone: drop them from the Notes line');
  assert.deepEqual(names, [...names].sort(), 'keep the Notes line sorted');
});
