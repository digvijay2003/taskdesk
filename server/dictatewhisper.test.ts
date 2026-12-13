// Local speech to text on a slow server (#1238): a whisper-server request that is cancelled or runs out of time really
// stops (the server is ended, nothing queues behind it), a short clip that runs out of time marks whisper.cpp too slow
// so Automatic says so instead of timing out again, and the first run sets up and times the CPU model. A fake
// whisper-server (TASKDESK_WHISPER_BIN) stands in for the real one.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './testuntil.ts';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-whisper-'));
process.env.TASKDESK_MODE = 'server';
process.env.HOME = dir;
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.TASKDESK_SPEECH_MODELS = path.join(dir, 'data', 'speech', 'models');
delete process.env.TASKDESK_SECRET_OPENAI_KEY;
delete process.env.TASKDESK_SECRET_OPENROUTER_KEY;
delete process.env.TASKDESK_DICTATION;
delete process.env.TASKDESK_SPEECH_AUTO;
process.env.TASKDESK_WHISPER_TIMEOUT_MS = '1500';

const port = await new Promise<number>((ok) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => {
    const p = (s.address() as net.AddressInfo).port;
    s.close(() => ok(p));
  });
});
process.env.TASKDESK_WHISPER_PORT = String(port);

// whisper.cpp's model where dictate.ts looks for it, and a fake whisper-server: /health is ok, /inference answers at
// once for language "en" and never for any other (a CPU far too slow for the model). Each start is logged with its pid.
fs.mkdirSync(path.join(dir, '.taskdesk', 'models'), { recursive: true });
fs.writeFileSync(path.join(dir, '.taskdesk', 'models', 'ggml-large-v3-turbo-q5_0.bin'), 'x');
const starts = path.join(dir, 'starts.log');
const fake = path.join(dir, 'fake-whisper.mjs');
fs.writeFileSync(
  fake,
  `import http from 'node:http';
import fs from 'node:fs';
const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
fs.appendFileSync(${JSON.stringify(starts)}, process.pid + '\\n');
http.createServer((req, res) => {
  if (req.url === '/health') return res.end(JSON.stringify({ status: 'ok' }));
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (/name="language"\\r\\n\\r\\nen/.test(body)) res.end(JSON.stringify({ text: 'Hello there.' }));
    // else: never answers, like whisper-server busy for minutes
  });
}).listen(port, '127.0.0.1');
`,
);
const bin = path.join(dir, 'whisper-server');
fs.writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${fake}" "$@"\n`, { mode: 0o755 });
process.env.TASKDESK_WHISPER_BIN = bin;

const { transcribe, speechRoute, dictationStatus, stopDictation, speechFirstRun, whisperLimitMs } = await import('./dictate.ts');
const bench = await import('./speech/bench.ts');
const { SPEECH_MODELS, setupModel } = await import('./speech/catalog.ts');
const store = await import('./speech/store.ts');

after(() => {
  stopDictation();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** A 16 kHz mono 16-bit WAV of `seconds`. */
const wav = (seconds: number) => bench.benchWav(seconds);
const pids = () => (fs.existsSync(starts) ? fs.readFileSync(starts, 'utf8').trim().split('\n').filter(Boolean).map(Number) : []);
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const resetBench = () => {
  fs.rmSync(path.join(process.env.TASKDESK_DATA!, 'speech', 'bench.json'), { force: true });
  bench._resetBench();
};

test('the time limit: 30 s (here 1.5 s), twice the length of a long clip', () => {
  assert.equal(whisperLimitMs(0.5), 1500);
  assert.equal(whisperLimitMs(120), 240_000);
});

test('a fast whisper.cpp is used by Automatic and its first run is kept', async () => {
  resetBench();
  assert.equal(speechRoute(null).engine, 'legacy');
  assert.equal(speechRoute(null).label, 'whisper.cpp large-v3-turbo');
  assert.equal(await transcribe(wav(2), 'en'), 'Hello there.');
  const b = bench.benchOf(bench.WHISPER_CPP);
  assert.ok(b && !b.slow, JSON.stringify(b));
});

test('Cancel stops whisper-server: the next request starts a fresh one instead of queueing', async () => {
  resetBench();
  const ctrl = new AbortController();
  const p = transcribe(wav(2), 'de', { signal: ctrl.signal });
  await until('whisper-server started', () => pids().length > 0, 3000);
  const before = pids();
  const pid = before[before.length - 1];
  setTimeout(() => ctrl.abort(), 200);
  await assert.rejects(p, /Cancelled/);
  await until('whisper-server ended', () => !alive(pid), 3000);
  // A cancel says nothing about speed.
  assert.equal(bench.isSlow(bench.WHISPER_CPP), false);
  assert.equal(await transcribe(wav(2), 'en'), 'Hello there.');
  assert.equal(pids().length, before.length + 1, 'a fresh whisper-server');
});

test('a short clip that runs out of time marks whisper.cpp too slow: a clear message, no more timeouts', async () => {
  resetBench();
  const before = pids();
  await assert.rejects(transcribe(wav(0.7), 'de'), /Local speech to text is too slow on this server/);
  const pid = pids()[pids().length - 1];
  assert.ok(pids().length >= before.length);
  await until('whisper-server ended, so nothing queues behind the dead request', () => !alive(pid), 3000);
  assert.equal(bench.isSlow(bench.WHISPER_CPP), true);
  const r = speechRoute(null);
  assert.equal(r.engine, 'none');
  assert.equal(r.slow, true);
  assert.match(r.label, /too slow on this server. Add a cloud key in Settings › Voice, or pick a faster model/);
  // The mic hides (no speech to text that works) and the next request fails at once with the reason.
  assert.equal(dictationStatus(null).installed, false);
  const n = pids().length;
  const t0 = Date.now();
  await assert.rejects(transcribe(wav(2), 'en'), /too slow on this server/);
  assert.ok(Date.now() - t0 < 1000);
  assert.equal(pids().length, n, 'no whisper-server started for it');
});

test('a mark counts only for the cores it was measured with', () => {
  resetBench();
  bench.recordBench('x', 40_000, 2);
  assert.equal(bench.benchOf('x')?.slow, true);
  assert.equal(bench.benchOf('x', os.availableParallelism() + 4), null);
  // A long clip says nothing about speed; a fast run clears a mark.
  assert.equal(bench.recordBench('y', 40_000, 120), null);
  bench.recordBench('x', 900, 3);
  assert.equal(bench.isSlow('x'), false);
  assert.equal(bench.tooSlow(25_000, 3), true);
  assert.equal(bench.tooSlow(5_000, 3), false);
});

test('first run downloads nothing unless an admin set TASKDESK_SPEECH_AUTO=on', async () => {
  resetBench();
  const got: string[] = [];
  await speechFirstRun({ tier: async () => 'cpu', get: async (m) => void got.push(m.id), time: async () => {} });
  assert.deepEqual(got, []);
});

test('first run on a CPU-only server: the CPU model is set up even with whisper.cpp there, then timed', async (t) => {
  process.env.TASKDESK_SPEECH_AUTO = 'on';
  t.after(() => delete process.env.TASKDESK_SPEECH_AUTO);
  resetBench();
  const fakeGet = async (m: (typeof SPEECH_MODELS)[number]) => {
    fs.mkdirSync(store.MODELS_DIR, { recursive: true });
    const file = path.join(store.MODELS_DIR, path.basename(m.filename));
    fs.writeFileSync(file, '');
    fs.truncateSync(file, m.size);
    fs.writeFileSync(`${file}.ok`, m.sha256);
  };
  const got: string[] = [];
  const timed: string[] = [];
  const want = setupModel(SPEECH_MODELS, ['en', 'de'], 'cpu')!;
  await speechFirstRun({
    tier: async () => 'cpu',
    get: async (m) => {
      got.push(m.id);
      await fakeGet(m);
    },
    time: async (m) => {
      timed.push(m.id);
      bench.recordBench(m.id, 1200, bench.BENCH_SECONDS);
    },
  });
  assert.deepEqual(got, [want.id]);
  assert.deepEqual(timed, [want.id]);
  // Automatic now uses it, and Settings › Voice names it.
  assert.equal(speechRoute(null).engine, 'local');
  assert.equal(speechRoute(null).label, want.name);
  // Measured once: a second start does not time it again.
  await speechFirstRun({ tier: async () => 'cpu', time: async (m) => void timed.push(m.id) });
  assert.equal(timed.length, 1);
});

test('first run: a model too slow here is skipped, and whisper.cpp (heavier) with it', async () => {
  resetBench();
  await speechFirstRun({ tier: async () => 'cpu', time: async (m) => void bench.recordBench(m.id, 45_000, bench.BENCH_SECONDS) });
  assert.equal(bench.isSlow(bench.WHISPER_CPP), true);
  const r = speechRoute(null);
  assert.equal(r.engine, 'none');
  assert.equal(r.slow, true);
});

test('first run on a server with a GPU keeps whisper.cpp and downloads nothing', async () => {
  for (const m of SPEECH_MODELS) store.remove(m);
  resetBench();
  const got: string[] = [];
  await speechFirstRun({ tier: async () => 'accelerated', get: async (m) => void got.push(m.id) });
  assert.deepEqual(got, []);
  assert.equal(speechRoute(null).engine, 'legacy');
});

test('measure: a run past its limit is aborted and counts as timed out', async () => {
  let aborted = false;
  const r = await bench.measure(
    (signal) =>
      new Promise((_, fail) =>
        signal.addEventListener('abort', () => {
          aborted = true;
          fail(signal.reason);
        }),
      ),
    50,
  );
  assert.equal(r.timedOut, true);
  assert.equal(aborted, true);
  assert.equal((await bench.measure(async () => 'ok', 1000)).timedOut, false);
});
