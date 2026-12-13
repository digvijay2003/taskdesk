// The pure rules of server/speech (catalog, prefs, cloud requests, words) and the model store's download (resume,
// checksum) against a fake fetch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-speech-test-'));
process.env.TASKDESK_DATA = tmp;
process.env.TASKDESK_SPEECH_MODELS = path.join(tmp, 'models');
process.env.HF_HOME = path.join(tmp, 'hf');

const { SPEECH_MODELS, effectiveLanguage, recommend, setupModel, speechModel } = await import('./catalog.ts');
const { prefsOf } = await import('./prefs.ts');
const { cloudRequest, customUrl } = await import('./cloud.ts');
const { removeSpeechFillerWords, makeSpeechTextCorrector } = await import('./words.ts');
const store = await import('./store.ts');

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('catalog: every model is pinned (revision, size, sha256) and has languages', () => {
  assert.ok(SPEECH_MODELS.length > 10);
  for (const m of SPEECH_MODELS) {
    assert.match(m.revision, /^[0-9a-f]{40}$/, m.id);
    assert.match(m.sha256, /^[0-9a-f]{64}$/, m.id);
    assert.ok(m.size > 0 && m.languages.length > 0, m.id);
  }
});

test('recommend: one model per role for the languages; none without languages or tier', () => {
  const roles = recommend(SPEECH_MODELS, ['en', 'de'], 'cpu');
  const byRole = [...roles].reduce<Record<string, string>>((o, [id, r]) => ({ ...o, [r]: id }), {});
  assert.ok(byRole.recommended);
  for (const id of roles.keys()) assert.ok(speechModel(id)!.languages.includes('de'));
  assert.equal(new Set(roles.values()).size, roles.size);
  assert.equal(recommend(SPEECH_MODELS, [], 'cpu').size, 0);
  assert.equal(recommend(SPEECH_MODELS, ['en'], undefined).size, 0);
});

test('setupModel: a recommended model that speaks both languages', () => {
  const m = setupModel(SPEECH_MODELS, ['en', 'de'], 'cpu')!;
  assert.ok(m.languages.includes('en') && m.languages.includes('de'));
});

test('effectiveLanguage: the only language, the pick, auto when it detects, else English', () => {
  assert.equal(effectiveLanguage({ languages: ['en'], supportsLanguageDetection: false }, 'de'), 'en');
  assert.equal(effectiveLanguage({ languages: ['en', 'de'], supportsLanguageDetection: false }, 'de'), 'de');
  assert.equal(effectiveLanguage({ languages: ['en', 'de'], supportsLanguageDetection: true }, 'auto'), 'auto');
  assert.equal(effectiveLanguage({ languages: ['de', 'en'], supportsLanguageDetection: false }, 'auto'), 'en');
});

test('prefsOf: defaults, unknown values dropped, a custom address only with http(s)', () => {
  const d = prefsOf(undefined);
  assert.equal(d.engine, 'auto');
  assert.equal(d.filterSilence, true);
  assert.equal(d.removeFillers, true);
  assert.equal(d.cleanup.on, true);
  assert.equal(prefsOf({ engine: 'nope' }).engine, 'auto');
  assert.equal(prefsOf({ cloud: { provider: 'nope' } }).cloud, null);
  assert.equal(prefsOf({ cloud: { provider: 'custom', url: 'file:///etc/passwd' } }).cloud?.url, undefined);
  assert.equal(prefsOf({ cloud: { provider: 'custom', url: 'http://localhost:8000/v1/' } }).cloud?.url, 'http://localhost:8000/v1');
});

test('cloud: each provider gets its own address, key header and fields', () => {
  const wav = Buffer.from('RIFF');
  const oa = cloudRequest({ provider: 'openai' }, 'k', wav, 'de', ['Taskdesk']);
  assert.equal(oa.url, 'https://api.openai.com/v1/audio/transcriptions');
  assert.equal((oa.init.headers as Record<string, string>).authorization, 'Bearer k');
  assert.equal((oa.init.body as FormData).get('model'), 'gpt-transcribe');
  assert.equal((oa.init.body as FormData).get('language'), 'de');
  // xAI: language with format, keyterms, its own filler and silence switches, and the file as the last part.
  const xa = cloudRequest({ provider: 'xai' }, 'k', wav, 'de', ['Taskdesk'], { removeFillers: true, filterSilence: false });
  const xf = xa.init.body as FormData;
  assert.equal(xa.url, 'https://api.x.ai/v1/stt');
  assert.equal((xa.init.headers as Record<string, string>).authorization, 'Bearer k');
  assert.equal(xf.get('model'), 'grok-voice-transcribe-2.0');
  assert.equal(xf.get('language'), 'de');
  assert.equal(xf.get('format'), 'true');
  assert.deepEqual(xf.getAll('keyterm'), ['Taskdesk']);
  assert.equal(xf.get('filler_words'), 'false');
  assert.equal(xf.get('vad_threshold'), '0');
  assert.equal([...xf.keys()].at(-1), 'file');
  const xa2 = cloudRequest({ provider: 'xai' }, 'k', wav, 'auto', [], { removeFillers: false });
  assert.equal((xa2.init.body as FormData).get('format'), null);
  assert.equal((xa2.init.body as FormData).get('filler_words'), 'true');
  assert.equal((xa2.init.body as FormData).get('vad_threshold'), null);
  const el = cloudRequest({ provider: 'elevenlabs' }, 'k', wav, 'auto', ['Taskdesk', 'a very long phrase with far too many words in it']);
  assert.equal((el.init.headers as Record<string, string>)['xi-api-key'], 'k');
  assert.deepEqual((el.init.body as FormData).getAll('keyterms'), ['Taskdesk']);
  assert.equal(customUrl('http://localhost:8000'), 'http://localhost:8000/v1/audio/transcriptions');
  assert.equal(customUrl('http://x/v1/audio/transcriptions'), 'http://x/v1/audio/transcriptions');
});

test('words: filler words out, the dictionary spells names', () => {
  assert.equal(removeSpeechFillerWords('Um, I think, uh, we should go.', 'en'), 'I think, we should go.');
  assert.equal(removeSpeechFillerWords('Hm, ähm, ich wollte öhm kurz fragen, ähem.', 'de'), 'ich wollte kurz fragen,');
  const fix = makeSpeechTextCorrector(['Taskdesk'], [{ term: 'Taskdesk', aliases: ['task desk'] }]);
  assert.equal(fix('Open task desk now'), 'Open Taskdesk now');
});

test('store: downloads with resume, checks the hash, refuses a wrong file', async () => {
  const body = crypto.randomBytes(4096);
  const m = { id: 'test/model', revision: 'r', filename: 'test.gguf', size: body.length, sha256: crypto.createHash('sha256').update(body).digest('hex') };
  // A half download from before: the next try asks only for the rest.
  fs.mkdirSync(store.MODELS_DIR, { recursive: true });
  fs.writeFileSync(path.join(store.MODELS_DIR, 'test.gguf.part'), body.subarray(0, 1000));
  const ranges: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const range = (init.headers as Record<string, string>).range;
    ranges.push(range ?? '');
    const from = range ? Number(/bytes=(\d+)-/.exec(range)![1]) : 0;
    return new Response(body.subarray(from), { status: range ? 206 : 200 });
  }) as typeof fetch;
  try {
    assert.equal(store.stateOf(m.id).state, 'downloadable');
    const file = await store.download(m);
    assert.deepEqual(ranges, ['bytes=1000-']);
    assert.ok(store.isReady(m));
    assert.deepEqual(fs.readFileSync(file), body);
    store.remove(m);
    assert.equal(store.isReady(m), false);
    // A file that does not match its checksum is thrown away.
    const bad = { ...m, id: 'test/bad', filename: 'bad.gguf', sha256: '0'.repeat(64) };
    await assert.rejects(store.download(bad), /checksum/);
    assert.equal(fs.existsSync(path.join(store.MODELS_DIR, 'bad.gguf.part')), false);
    assert.match(store.stateOf('test/bad').error ?? '', /checksum/);
  } finally {
    globalThis.fetch = real;
  }
});

test('clean-up without a pick: a cheap model of the main provider', async () => {
  const { mainCleanupModel } = await import('./llm.ts');
  const prov = (id: string, kind: string, models: string[] = []) => ({ id, name: id, kind, models }) as never;
  assert.deepEqual(mainCleanupModel(null, [prov('claude', 'claude')]), { provider: 'claude', model: 'haiku' });
  assert.deepEqual(mainCleanupModel(null, [prov('or', 'openrouter')], () => 'cheap/model'), { provider: 'or', model: 'cheap/model' });
  assert.deepEqual(mainCleanupModel(null, [prov('ol', 'ollama', ['qwen3'])]), { provider: 'ol', model: 'qwen3' });
  assert.equal(mainCleanupModel(null, [prov('cx', 'codex')]), null);
});

test('Taskdesk is always in the dictionary but never listed', async () => {
  const { prefsOf, allWords } = await import('./prefs.ts');
  const p = prefsOf({ words: [{ term: 'Taskdesk', aliases: [] }, { term: 'Linedesk', aliases: [] }] });
  assert.deepEqual(p.words.map((w) => w.term), ['Linedesk']);
  assert.deepEqual(allWords(p).map((w) => w.term), ['Linedesk', 'Taskdesk']);
  const { finishText } = await import('../dictate.ts');
  assert.equal(finishText('open task desk please', prefsOf({ removeFillers: false }), 'en'), 'open Taskdesk please');
});

// Where the env is not the person's own key store (a single-person server keeps its keys there).
test('a custom speech address never gets the server key', { skip: process.env.TASKDESK_MODE === 'server' }, async () => {
  const { cloudKey } = await import('./cloud.ts');
  const before = process.env.TASKDESK_SECRET_SPEECH_API_KEY;
  process.env.TASKDESK_SECRET_SPEECH_API_KEY = 'server-key';
  try {
    assert.equal(cloudKey('custom', 'td-nobody-here'), null);
  } finally {
    if (before === undefined) delete process.env.TASKDESK_SECRET_SPEECH_API_KEY;
    else process.env.TASKDESK_SECRET_SPEECH_API_KEY = before;
  }
});

test('a custom speech address on a shared server: public only', async () => {
  const { checkCustomHost } = await import('./cloud.ts');
  const at = (address: string) => async () => [{ address, family: 4 }];
  await checkCustomHost('http://127.0.0.1:8000/v1/audio/transcriptions', false, at('127.0.0.1'));
  await checkCustomHost('https://stt.example.com/v1/audio/transcriptions', true, at('203.0.113.7'));
  for (const ip of ['127.0.0.1', '10.0.0.2', '100.64.0.5', '169.254.169.254', '192.168.1.4']) {
    await assert.rejects(checkCustomHost('https://stt.example.com/v1/audio/transcriptions', true, at(ip)), /public address/);
  }
  await assert.rejects(checkCustomHost('https://nowhere.invalid/v1', true, async () => []), /not found/);
});

test('languagesOf / spokenLanguage: none picked = the app language; one = fixed; several = detect', async () => {
  const { languagesOf, spokenLanguage } = await import('./prefs.ts');
  assert.deepEqual(languagesOf({ languages: [] }, 'de'), ['de']);
  assert.equal(spokenLanguage({ language: 'auto', languages: [] }, 'de'), 'de');
  assert.equal(spokenLanguage({ language: 'auto', languages: ['en'] }, 'de'), 'en');
  assert.equal(spokenLanguage({ language: 'auto', languages: ['en', 'de'] }, 'de'), 'auto');
  assert.equal(spokenLanguage({ language: 'fr', languages: ['en', 'de'] }, 'de'), 'fr');
});

test('Apple speech with several languages: the most confident text wins, the first on a tie', async () => {
  const { scoreOf, bestScore } = await import('./apple.ts');
  assert.deepEqual(scoreOf('0.9973\tHallo Welt', 'de-DE'), { confidence: 0.9973, text: 'Hallo Welt', locale: 'de-DE' });
  assert.equal(scoreOf('Hallo', 'de-DE'), null);
  assert.equal(bestScore([scoreOf('0.3531\tHello Velt', 'en-US'), scoreOf('0.9973\tHallo Welt', 'de-DE')])?.locale, 'de-DE');
  assert.equal(bestScore([scoreOf('0.5\ta', 'en-US'), scoreOf('0.5\tb', 'de-DE')])?.locale, 'en-US');
});

test('keyCheckOf: a refused, limited, unpaid or working key from the services\' real answers', async () => {
  const { keyCheckOf } = await import('./cloud.ts');
  assert.equal(keyCheckOf('openai', 200, '{"text":""}').ok, true);
  assert.equal(keyCheckOf('openai', 400, '{"error":"audio too short"}').ok, true);
  assert.deepEqual(keyCheckOf('openrouter', 401, '{"error":{"message":"User not found."}}'), { ok: false, reason: 'refused', message: 'OpenRouter refused this key.' });
  assert.equal((keyCheckOf('elevenlabs', 401, 'The API key you used is missing the permission speech_to_text') as { reason: string }).reason, 'permission');
  assert.equal((keyCheckOf('xai', 400, '{"error":"Incorrect API key provided. You can obtain an API key from https://console.x.ai."}') as { reason: string }).reason, 'refused');
  assert.equal((keyCheckOf('openrouter', 402, 'credits') as { reason: string }).reason, 'credit');
  assert.equal((keyCheckOf('openai', 503, '') as { reason: string }).reason, 'unreachable');
  assert.equal((keyCheckOf('custom', 404, '') as { reason: string }).reason, 'address');
  assert.equal((keyCheckOf('openai', 302, '') as { reason: string }).reason, 'unreachable');
  assert.equal((keyCheckOf('openai', 404, '') as { reason: string }).reason, 'unreachable');
  assert.equal(keyCheckOf('openai', 429, 'rate limited').ok, true);
});

test('checkWav: one second of 16 kHz mono 16-bit audio', async () => {
  const { checkWav } = await import('./cloud.ts');
  const w = checkWav();
  assert.equal(w.toString('ascii', 0, 4), 'RIFF');
  assert.equal(w.readUInt32LE(24), 16000);
  assert.equal(w.length, 44 + 32000);
});

test('fitsMachine: large models are not offered on a computer without a GPU', async () => {
  const { fitsMachine, speechModel } = await import('./catalog.ts');
  const large = speechModel('handy-computer/whisper-large-v3-gguf')!;
  const small = speechModel('handy-computer/parakeet-tdt-0.6b-v3-gguf')!;
  assert.equal(fitsMachine(large, 'cpu'), false);
  assert.equal(fitsMachine(small, 'cpu'), true);
  assert.equal(fitsMachine(small, undefined), false);
});

test('prefsOf: snippets and learned words are normalized and deduplicated', async () => {
  const { prefsOf } = await import('./prefs.ts');
  const p = prefsOf({
    words: [
      { term: 'AcmeCorp', aliases: [], learned: true },
      { term: 'acmecorp', aliases: [] },
      { term: 'Taskdesk', aliases: [], learned: true },
    ],
    snippets: [
      { cue: 'my link', text: 'https://example.com' },
      { cue: 'MY LINK', text: 'https://duplicate.example.com' },
      { cue: 'x', text: 'too short cue' },
      { cue: 'empty text', text: '   ' },
    ],
  });
  assert.deepEqual(p.words, [{ term: 'AcmeCorp', aliases: [], learned: true }]);
  assert.deepEqual(p.snippets, [{ cue: 'my link', text: 'https://example.com' }]);
});

test('learnSpeechWords: adds cleaned words, skips builtins, keeps hand-added casing', async () => {
  const { learnSpeechWords, setSpeechPrefs, speechPrefs } = await import('./prefs.ts');
  setSpeechPrefs(null, { words: [{ term: 'MyBrand', aliases: [] }] });
  const r1 = learnSpeechWords(null, ['AcmeCorp.', 'mybrand', 'Taskdesk', 'a', 'one two three four five']);
  assert.deepEqual(r1.added, ['AcmeCorp']);
  assert.deepEqual(speechPrefs(null).words, [
    { term: 'MyBrand', aliases: [] },
    { term: 'AcmeCorp', aliases: [], learned: true },
  ]);
  const r2 = learnSpeechWords(null, ['acmecorp']);
  assert.deepEqual(r2.added, []);
  assert.equal(speechPrefs(null).words[1]?.term, 'acmecorp');
});
