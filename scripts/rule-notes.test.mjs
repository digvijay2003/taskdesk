// Notes state rules, not history (CLAUDE.md "Feature notes"): no PR or issue number (#1234, dreamshiftdev/dreamshift#1234)
// in a .claude/rules note or in the free text of design/parity-exceptions.json (why, reviewWhen, review). git log keeps the
// history. An exception's `decision` is the reference to the decision itself and may name the card of a pull request.
// Not a number of ours: React's error codes ("error #185"), another project's issue (nodejs/node#64833), an HTML entity
// (&#8212;), a heading anchor ((#123-foo)) and code in backticks (an example input such as `#4512`).
// scans: .claude/rules/** design/parity-exceptions.json
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** `#1234` on its own, or this repo's `owner/repo#1234` (also under its earlier name). */
const NUMBER = /(?<![\w/.&-])(?<!error )#[1-9]\d{2,}(?![\w-])|(?<![\w/.-])(?:dreamshiftdev\/dreamshift|taskdeskdev\/taskdesk)#\d+\b/g;
const FREE_TEXT = ['why', 'reviewWhen', 'review'];

/** `line` with its inline code spans blanked out (same length, so columns stay). */
const withoutCode = (line) => line.replace(/(`+)(?:(?!\1).)+\1/g, (m) => ' '.repeat(m.length));

/** The PR or issue numbers in `text` outside code, as `where:line: #1234`. */
function numbersIn(text, where) {
  const many = text.includes('\n');
  let fenced = false;
  return text.split('\n').flatMap((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (fenced || /^\s*(```|~~~)/.test(line)) return [];
    return [...withoutCode(line).matchAll(NUMBER)].map((m) => `${where}${many ? `:${i + 1}` : ''}: ${m[0]}`);
  });
}

test('finds PR and issue numbers, not error codes, entities, anchors, code or other projects', () => {
  assert.deepEqual(numbersIn('never ends (#1322). PR #650, issue #1127 and dreamshiftdev/dreamshift#8306', 'n'), ['n: #1322', 'n: #650', 'n: #1127', 'n: dreamshiftdev/dreamshift#8306']);
  assert.deepEqual(numbersIn('React error #185, nodejs/node#64833, `#4512`, ``a `#999` b``, #/settings, color #000, a&#8212;b, see (#123-foo)', 'n'), []);
  assert.deepEqual(numbersIn('text\n```\nfixed #4512\n```\nafter #777', 'n'), ['n:5: #777']);
});

test('no PR or issue numbers in rules notes or in the parity register', () => {
  const notes = globSync('.claude/rules/**/*.md', { cwd: ROOT });
  assert.ok(notes.length > 10, 'reads the notes from the repo, whatever the working folder');
  const found = notes.flatMap((f) => numbersIn(readFileSync(path.join(ROOT, f), 'utf8'), f));
  const register = JSON.parse(readFileSync(path.join(ROOT, 'design/parity-exceptions.json'), 'utf8'));
  for (const [id, e] of Object.entries(register)) for (const k of FREE_TEXT) if (typeof e[k] === 'string') found.push(...numbersIn(e[k], `design/parity-exceptions.json ${id}.${k}`));
  assert.deepEqual(found, [], 'Say the rule, not the history: drop the number (git log has it).');
});
