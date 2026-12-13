import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Duplex } from 'node:stream';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mac-upgrade-err-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_MOBILE = '0';

const mc = await import('./macchannel.ts');
const { markSocketConn } = await import('./routes/router.ts');

after(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function makeReq(socket: Duplex, forwardedFor = '100.64.0.250'): http.IncomingMessage {
  const req = new http.IncomingMessage(socket as unknown as import('node:net').Socket);
  req.headers['x-forwarded-for'] = forwardedFor;
  markSocketConn(socket as unknown as import('node:net').Socket);
  return req;
}

test('handleMacUpgrade handles EPIPE on socket.end during 403 refusal without uncaught exception', async () => {
  mc.setWhois(async () => null);
  let writeAttempted = false;
  const socket = new Duplex({
    read() {},
    write(_chunk, _enc, cb) {
      writeAttempted = true;
      const err = Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });
      cb(err);
    },
  });
  const req = makeReq(socket);

  await mc.handleMacUpgrade(req, socket, Buffer.alloc(0), { person: null, actor: { kind: 'person', person: 'owner' } });
  // Let any async error emission settle on the stream.
  await new Promise((r) => setImmediate(r));
  assert.equal(writeAttempted, true);
});

test('handleMacUpgrade destroys a socket that closed while identify() was running instead of writing 403', async () => {
  let resolveWhois!: (v: null) => void;
  mc.setWhois(() => new Promise((r) => { resolveWhois = r; }));

  let wrote = false;
  const socket = new Duplex({
    read() {},
    write(_chunk, _enc, cb) {
      wrote = true;
      cb();
    },
  });
  const req = makeReq(socket);

  const pending = mc.handleMacUpgrade(req, socket, Buffer.alloc(0), { person: null, actor: { kind: 'person', person: 'owner' } });
  // Peer closes the connection before whois completes.
  socket.destroy();
  resolveWhois(null);
  await pending;

  assert.equal(wrote, false);
  assert.equal(socket.destroyed, true);
});
