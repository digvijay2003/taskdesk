// Every bash `run: |` block in .github/workflows and .github/actions parses (`bash -n`). A quote that closes too early (an apostrophe in
// a single-quoted text) only showed when the step ran: the stable 0.6.1 desktop downloads stopped on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '../.github/workflows');
const indent = (l) => l.length - l.trimStart().length;

/** The bash `run: |` blocks of a workflow file: their first line number and text (steps with another `shell:` left out). */
export function bashBlocks(text) {
  const lines = text.split('\n');
  const blocks = [];
  lines.forEach((line, i) => {
    const m = /^(\s*)(- )?run: [|>][-+]?\s*$/.exec(line);
    if (!m) return;
    const key = m[1].length + (m[2] ? 2 : 0);
    // The step: back to its `- ` (two columns left of its keys), forward to the next line at that column or less.
    let start = i;
    while (start > 0 && !(indent(lines[start]) === key - 2 && /^\s*- /.test(lines[start]))) start--;
    let end = i + 1;
    while (end < lines.length && (lines[end].trim() === '' || indent(lines[end]) >= key)) end++;
    const step = lines.slice(start, end).filter((l) => indent(l) === key || l === lines[start]);
    const shell = step.map((l) => /^\s*(?:- )?shell:\s*(\S+)/.exec(l)?.[1]).find(Boolean);
    if (shell && shell !== 'bash') return;
    const body = [];
    for (let j = i + 1; j < lines.length && (lines[j].trim() === '' || indent(lines[j]) > key); j++) body.push(lines[j]);
    blocks.push({ line: i + 1, text: body.join('\n') });
  });
  return blocks;
}

test('bashBlocks: finds run blocks and leaves out other shells', () => {
  const wf = ['jobs:', '  a:', '    steps:', '      - name: x', '        run: |', '          echo "$(date)"', '      - shell: pwsh', '        run: |', '          Write-Host ($x', '      - run: |', '          echo ok', '        env:', '          A: b'].join('\n');
  assert.deepEqual(bashBlocks(wf).map((b) => b.text.trim()), ['echo "$(date)"', 'echo ok']);
});

// The workflows and the composite actions they use (.github/actions/<name>/action.yml).
const actions = path.resolve(import.meta.dirname, '../.github/actions');
const files = [
  ...readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).map((f) => path.join(dir, f)),
  ...readdirSync(actions).map((a) => path.join(actions, a, 'action.yml')),
];

for (const file of files) {
  test(`${path.relative(path.dirname(dir), file)}: every bash step parses`, () => {
    const bad = [];
    for (const b of bashBlocks(readFileSync(file, 'utf8'))) {
      const r = spawnSync('bash', ['-n'], { input: b.text, encoding: 'utf8' });
      if (r.status !== 0) bad.push(`line ${b.line}: ${r.stderr.trim()}`);
    }
    assert.deepEqual(bad, []);
  });
}
