import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PassThrough } from 'node:stream';
import type { Socket } from 'node:net';
import { PipeTransport, SocketTransport } from './cdpmux.ts';

test('the Chrome pipe preserves UTF-8 across arbitrary byte boundaries and multiple frames', () => {
  const input = new PassThrough();
  const transport = new PipeTransport(new PassThrough(), input);
  const messages: string[] = [];
  transport.on('message', (s) => messages.push(s));
  for (const byte of Buffer.from('{"text":"€🦊"}')) input.write(Buffer.from([byte]));
  input.write(Buffer.from('\0\0{}\0'));
  assert.deepEqual(messages, ['{"text":"€🦊"}', '{}']);
});

test('bytes from the host handshake precede socket data even in the same turn', async () => {
  const socket = new PassThrough();
  const transport = new SocketTransport(socket as unknown as Socket, Buffer.from('first\0sec'));
  const messages: string[] = [];
  transport.on('message', (s) => messages.push(s));
  socket.write(Buffer.from('ond\0'));
  await Promise.resolve();
  assert.deepEqual(messages, ['first', 'second']);
});

test('the host socket can split a character across the handshake and the next read', async () => {
  const socket = new PassThrough();
  const data = Buffer.from('東京\0');
  const transport = new SocketTransport(socket as unknown as Socket, data.subarray(0, 1));
  const messages: string[] = [];
  transport.on('message', (s) => messages.push(s));
  await Promise.resolve();
  socket.write(data.subarray(1));
  assert.deepEqual(messages, ['東京']);
});
