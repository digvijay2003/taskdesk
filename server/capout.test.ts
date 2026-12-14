import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { capOutput } from './capout.ts';

/** A child whose stdout keeps streaming until it is killed (a login profile that prints without end). */
function endless() {
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), killed: [] as unknown[] });
  const kill = (sig?: unknown) => {
    child.killed.push(sig);
    return true;
  };
  return Object.assign(child, { kill });
}

test('keeps the output under the cap and stops nothing below it', () => {
  const c = endless();
  const out = capOutput(c, [c.stdout, c.stderr], 10);
  c.stdout.write('hello');
  c.stderr.write('abc');
  assert.equal(out.text, 'helloabc');
  assert.equal(out.over, false);
  assert.deepEqual(c.killed, []);
});

test('a child that streams past the cap is SIGKILLed and nothing more is kept', () => {
  const c = endless();
  const out = capOutput(c, [c.stdout], 64 * 1024);
  const chunk = Buffer.alloc(4096, 'x');
  for (let i = 0; i < 1000; i++) c.stdout.write(chunk); // 4 MB, far past the cap
  assert.equal(out.over, true);
  assert.equal(out.text.length, 64 * 1024);
  assert.deepEqual(c.killed, ['SIGKILL']);
});

test('exactly the cap is not over it', () => {
  const c = endless();
  const out = capOutput(c, [c.stdout], 8);
  c.stdout.write('12345678');
  assert.equal(out.over, false);
  c.stdout.write('9');
  assert.equal(out.over, true);
  assert.equal(out.text, '12345678');
});

test('a letter split between two chunks comes out whole', () => {
  const c = endless();
  const out = capOutput(c, [c.stdout, c.stderr], 1024);
  const text = Buffer.from('Summary — Jürgen 👍');
  c.stdout.write(text.subarray(0, 9)); // ends inside the dash
  c.stderr.write('!'); // the other stream does not get the half letter
  c.stdout.write(text.subarray(9, 21)); // ends inside the emoji
  c.stdout.write(text.subarray(21));
  assert.equal(out.text, 'Summary !— Jürgen 👍');
});

test('a real process that prints without end is ended', async () => {
  const child = spawn('yes', [], { stdio: ['ignore', 'pipe', 'ignore'] });
  const out = capOutput(child, [child.stdout], 1024 * 1024);
  const [code, signal] = (await new Promise((r) => child.once('exit', (...a) => r(a)))) as [number | null, string | null];
  assert.equal(code, null);
  assert.equal(signal, 'SIGKILL');
  assert.equal(out.over, true);
  assert.ok(out.text.length <= 1024 * 1024);
});
