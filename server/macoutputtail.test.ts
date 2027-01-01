// Command output from the computer is cut to its last part.
// The cut must never leave half an emoji at the start.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resultText } from './macchannel.ts';

const halfEmoji = (s: string) => /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);

test('the tool result never starts the output on half an emoji', () => {
  const output = `${'x'.repeat(10)}🚀${'y'.repeat(7999)}`;
  const text = resultText({ command: 'echo' }, { exitCode: 0, output } as Parameters<typeof resultText>[1], 'approved');
  assert.equal(halfEmoji(text), false);
  assert.match(text, /```\ny{7999}\n```$/);
});

test('a job on the computer that failed says why, and a command stopped at its time limit is not called "did not run"', () => {
  const seen = (r: { exitCode: number | null; output: string; error?: string }) => resultText({ command: 'x' }, { ms: 1, ...r }, 'ran');
  // As a Mac or Linux and a Windows PC send a command that ran past its time limit.
  assert.equal(seen({ exitCode: null, output: 'step 1 done', error: 'stopped (SIGTERM) after the time limit' }), 'Ran on the computer (ran), stopped (SIGTERM) after the time limit.\nOutput:\n```\nstep 1 done\n```');
  assert.match(seen({ exitCode: 1, output: 'step 1 done', error: 'stopped after the time limit' }), /^Ran on the computer \(ran\), exit code 1: stopped after the time limit\.\n/);
  // file.read of a file that is not there.
  assert.match(seen({ exitCode: 1, output: '', error: "ENOENT: no such file or directory, stat '/x'" }), /exit code 1: ENOENT: no such file/);
  assert.equal(seen({ exitCode: null, output: '', error: 'The computer is not connected' }), 'It did not run on the computer: The computer is not connected.');
});
